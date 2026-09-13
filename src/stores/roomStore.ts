// Zustand Room Store: Turn Sequencing, Realtime Subscriptions & AI Generation Pipeline with Visual Continuity
import { create } from 'zustand';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, invokeOrchestrateMedia, uploadReferenceImage } from '../services/supabase';
import { extractLastFrameFromVideo } from '../services/videoFrame';
import { useAuthStore } from './authStore';
import { StoryRoom, StoryTurn, RoomMember, ProjectType, DurationMode } from '../types';

const getUserRoomsStorageKey = (userId: string) => `@cinerelay_user_rooms_${userId}`;

interface RoomState {
  activeRoom: StoryRoom | null;
  turns: StoryTurn[];
  members: RoomMember[];
  userRooms: StoryRoom[];
  completedFilms: StoryRoom[];
  
  isLoading: boolean;
  isGenerating: boolean;
  generationStage: number; // 0: idle, 1: screenplay/lyrics, 2: music, 3: video, 4: mastering
  generationProgress: string;
  extractedFrames: string[];
  error: string | null;

  fetchUserRooms: () => Promise<void>;
  createRoom: (
    title: string,
    genre: string,
    bpm: number,
    musicalKey: string,
    referenceImages?: string[],
    characterADesc?: string,
    characterBDesc?: string,
    projectType?: ProjectType,
    audioTrackId?: string | null
  ) => Promise<StoryRoom | null>;
  joinRoomById: (roomId: string) => Promise<boolean>;
  loadRoomDetails: (roomId: string) => Promise<void>;
  subscribeToRoom: (roomId: string) => void;
  unsubscribeFromRoom: () => void;
  submitTurn: (sceneText: string, shotData?: Partial<StoryTurn>, targetRoom?: StoryRoom) => Promise<boolean>;
  startMediaGeneration: (roomId?: string, blockIndex?: number, isFinal?: boolean, turnIndex?: number, roomData?: StoryRoom, turnsData?: StoryTurn[]) => Promise<void>;
  updateRoom: (roomId: string, updates: Partial<StoryRoom>) => Promise<void>;
  deleteRoom: (roomId: string) => Promise<boolean>;
  resetActiveRoom: () => void;
}

export const useRoomStore = create<RoomState>((set, get) => {
  let activeChannel: any = null;

  return {
    activeRoom: null,
    turns: [],
    members: [],
    userRooms: [],
    completedFilms: [],
    isLoading: false,
    isGenerating: false,
    generationStage: 0,
    generationProgress: '',
    extractedFrames: [],
    error: null,

    fetchUserRooms: async () => {
      const user = useAuthStore.getState().user;
      if (!user) return;

      const storageKey = getUserRoomsStorageKey(user.id);

      // Step 1: Immediately restore from AsyncStorage so rooms show instantly without waiting for network or on offline/restart
      let cachedRooms: StoryRoom[] = [];
      try {
        const stored = await AsyncStorage.getItem(storageKey);
        if (stored) {
          cachedRooms = JSON.parse(stored);
          if (Array.isArray(cachedRooms) && cachedRooms.length > 0) {
            const active = cachedRooms.filter((r) => r.status !== 'completed');
            const completed = cachedRooms.filter((r) => r.status === 'completed');
            set({ userRooms: active, completedFilms: completed });
          }
        }
      } catch (cacheErr) {
        console.warn('Failed to read cached user rooms:', cacheErr);
      }

      // Step 2: If guest or offline, the local storage is authoritative
      const isGuest = user.id.startsWith('guest_');

      try {
        set({ isLoading: true });

        // Query rooms created by the user or where the user is a member (if not guest)
        let remoteRooms: StoryRoom[] = [];
        if (!isGuest) {
          const { data: memberRoomData } = await supabase
            .from('room_members')
            .select('room_id')
            .eq('user_id', user.id);

          const memberRoomIds = (memberRoomData || []).map((m: any) => m.room_id);

          // Fetch story rooms
          let query = supabase
            .from('story_rooms')
            .select('*')
            .order('created_at', { ascending: false });

          if (memberRoomIds.length > 0) {
            query = query.or(`created_by.eq.${user.id},id.in.(${memberRoomIds.join(',')})`);
          } else {
            query = query.eq('created_by', user.id);
          }

          const { data, error } = await query;
          if (data && !error) {
            remoteRooms = data;
          } else if (error) {
            console.warn('fetchUserRooms remote query notice:', error.message);
          }
        }

        // Merge remote rooms with any local cached rooms (giving precedence to remote updates while preserving locally created rooms)
        const combinedMap = new Map<string, StoryRoom>();
        // Add remote rooms first
        remoteRooms.forEach((r) => combinedMap.set(r.id, r));
        // Add local cached rooms if not already updated
        cachedRooms.forEach((r) => {
          if (!combinedMap.has(r.id)) {
            combinedMap.set(r.id, r);
          }
        });

        const mergedRooms = Array.from(combinedMap.values()).sort((a, b) => {
          const dateA = new Date(a.created_at || 0).getTime();
          const dateB = new Date(b.created_at || 0).getTime();
          return dateB - dateA;
        });

        if (mergedRooms.length > 0) {
          const completed = mergedRooms.filter((r) => r.status === 'completed');
          const active = mergedRooms.filter((r) => r.status !== 'completed');
          set({ userRooms: active, completedFilms: completed });

          // Persist merged rooms back to AsyncStorage
          await AsyncStorage.setItem(storageKey, JSON.stringify(mergedRooms));
        } else if (cachedRooms.length === 0) {
          set({ userRooms: [], completedFilms: [] });
        }
      } catch (err) {
        console.warn('fetchUserRooms error:', err);
      } finally {
        set({ isLoading: false });
      }
    },

    createRoom: async (
      title,
      genre,
      bpm,
      musicalKey,
      referenceImages = [],
      characterADesc,
      characterBDesc,
      projectType = 'normal_scene',
      audioTrackId = null
    ) => {
      const user = useAuthStore.getState().user;
      if (!user) return null;

      try {
        set({ isLoading: true, error: null });

        const tempRoomId = 'room_' + Math.random().toString(36).substring(2, 9);
        const uploadedImageUrls: string[] = [];

        // Upload reference images to Supabase Storage if any provided
        for (let i = 0; i < referenceImages.length; i++) {
          const publicUrl = await uploadReferenceImage(tempRoomId, referenceImages[i], i);
          uploadedImageUrls.push(publicUrl);
        }

        const isMusicVideo = projectType === 'music_video';
        const durationMode: DurationMode = isMusicVideo ? '2m' : '30s';

        const newRoomData = {
          title,
          genre,
          bpm,
          musical_key: musicalKey,
          created_by: user.id,
          current_turn_user_id: user.id,
          turn_order: [user.id],
          status: 'lobby' as const,
          reference_images: uploadedImageUrls,
          character_a_url: uploadedImageUrls[0] || null,
          character_b_url: uploadedImageUrls[1] || null,
          character_a_desc: characterADesc?.trim() || null,
          character_b_desc: characterBDesc?.trim() || null,
          project_type: projectType,
          duration_mode: durationMode,
          audio_track_id: audioTrackId,
        };

        const { data, error } = await supabase
          .from('story_rooms')
          .insert(newRoomData)
          .select()
          .single();

        let createdRoom: StoryRoom;

        if (data && !error) {
          createdRoom = data;
          await supabase.from('room_members').insert({
            room_id: createdRoom.id,
            user_id: user.id,
          });
        } else {
          // Local fallback creation
          createdRoom = {
            id: tempRoomId,
            ...newRoomData,
            final_song_url: null,
            final_video_url: null,
            created_at: new Date().toISOString(),
          };
        }

        set((state) => ({
          activeRoom: createdRoom,
          userRooms: [createdRoom, ...state.userRooms.filter((r) => r.id !== createdRoom.id)],
          turns: [],
          extractedFrames: [],
          members: [
            {
              room_id: createdRoom.id,
              user_id: user.id,
              joined_at: new Date().toISOString(),
              profile: user,
            },
          ],
        }));

        // Persist immediately to AsyncStorage so rooms survive app restarts/Expo Go reloads
        try {
          const currentRooms = get().userRooms;
          const storageKey = getUserRoomsStorageKey(user.id);
          await AsyncStorage.setItem(storageKey, JSON.stringify(currentRooms));
        } catch (saveErr) {
          console.warn('Failed to persist created room to local storage:', saveErr);
        }

        get().subscribeToRoom(createdRoom.id);
        return createdRoom;
      } catch (err: any) {
        set({ error: err.message || 'Failed to create room' });
        return null;
      } finally {
        set({ isLoading: false });
      }
    },

    joinRoomById: async (roomId: string) => {
      const user = useAuthStore.getState().user;
      if (!user) return false;

      try {
        set({ isLoading: true, error: null });

        const { error } = await supabase.rpc('join_room', { p_room_id: roomId });
        if (error) {
          await supabase.from('room_members').insert({
            room_id: roomId,
            user_id: user.id,
          });
        }

        await get().loadRoomDetails(roomId);
        get().subscribeToRoom(roomId);
        return true;
      } catch (err: any) {
        console.warn('joinRoomById fallback:', err);
        await get().loadRoomDetails(roomId);
        get().subscribeToRoom(roomId);
        return true;
      } finally {
        set({ isLoading: false });
      }
    },

    loadRoomDetails: async (roomId: string) => {
      const currentUser = useAuthStore.getState().user;
      try {
        set({ isLoading: true });

        const { data: room } = await supabase
          .from('story_rooms')
          .select('*')
          .eq('id', roomId)
          .single();

        const { data: turns } = await supabase
          .from('story_turns')
          .select('*, author_profile:profiles(*)')
          .eq('room_id', roomId)
          .order('turn_index', { ascending: true });

        const { data: members } = await supabase
          .from('room_members')
          .select('*, profile:profiles(*)')
          .eq('room_id', roomId);

        if (room) {
          const currentActiveRoom = get().activeRoom;
          const isViewingIndependentMovie = Boolean(
            currentActiveRoom?.movie_id && currentActiveRoom.movie_id !== roomId
          );

          if (isViewingIndependentMovie) {
            set({
              activeRoom: { ...room, movie_id: currentActiveRoom?.movie_id },
              members: members || [],
            });
            return;
          }

          const roomBlocks = Array.isArray(room.block_video_urls) ? room.block_video_urls : [];
          const currentStoreTurns = get().turns;
          const mergedTurns = (turns || []).map((dbTurn) => {
            const memTurn = currentStoreTurns.find(
              (mt) => mt.id === dbTurn.id || (dbTurn.turn_index && mt.turn_index === dbTurn.turn_index)
            );
            const blockClip = roomBlocks[dbTurn.turn_index - 1] || null;
            // CRITICAL: Prioritize in-memory clip URLs since orchestrateMedia writes them to
            // Zustand synchronously but may not have written them to DB yet
            return {
              ...dbTurn,
              clip_video_url: memTurn?.clip_video_url || dbTurn.clip_video_url || blockClip || null,
              last_frame_url: memTurn?.last_frame_url || dbTurn.last_frame_url || null,
            };
          });

          // Also add any turns from store that are missing in DB (e.g. just submitted but DB hasn't processed yet)
          for (const memTurn of currentStoreTurns) {
            if (memTurn?.turn_index && !mergedTurns.find((mt) => mt.turn_index === memTurn.turn_index)) {
              mergedTurns.push(memTurn);
            }
          }
          mergedTurns.sort((a, b) => (a.turn_index || 0) - (b.turn_index || 0));

          const frames = mergedTurns.map((t) => t.last_frame_url).filter(Boolean) as string[];
          set({
            activeRoom: { ...room, movie_id: currentActiveRoom?.movie_id },
            turns: mergedTurns,
            members: members || [],
            extractedFrames: frames,
          });
        } else {
          // Check if the room exists in local userRooms (e.g. for guest rooms or before sync)
          const localRoom = get().userRooms.find((r) => r.id === roomId);
          if (localRoom) {
            set({
              activeRoom: localRoom,
              turns: [],
              members: currentUser
                ? [
                    {
                      room_id: localRoom.id,
                      user_id: currentUser.id,
                      joined_at: localRoom.created_at || new Date().toISOString(),
                      profile: currentUser,
                    },
                  ]
                : [],
              extractedFrames: [],
            });
          }
        }
      } catch (err) {
        console.warn('loadRoomDetails error:', err);
        const localRoom = get().userRooms.find((r) => r.id === roomId);
        if (localRoom) {
          set({ activeRoom: localRoom });
        }
      } finally {
        set({ isLoading: false });
      }
    },

    subscribeToRoom: (roomId: string) => {
      if (activeChannel) {
        supabase.removeChannel(activeChannel);
      }

      activeChannel = supabase
        .channel(`room_${roomId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'story_rooms', filter: `id=eq.${roomId}` },
          (payload) => {
            const updated = payload.new as StoryRoom;
            set((state) => ({
              activeRoom: state.activeRoom?.id === roomId ? { ...state.activeRoom, ...updated } : state.activeRoom,
              userRooms: state.userRooms.map((r) => (r.id === roomId ? { ...r, ...updated } : r)),
            }));

            if (updated.status === 'generating_media' && !get().isGenerating) {
              get().startMediaGeneration(roomId);
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'story_turns', filter: `room_id=eq.${roomId}` },
          (payload) => {
            if (payload.eventType === 'DELETE') {
              const oldId = (payload.old as any)?.id;
              set((state) => ({
                turns: state.turns.filter((t) => t.id !== oldId),
              }));
            } else {
              const updatedTurn = payload.new as StoryTurn;
              set((state) => {
                // If currently viewing an independent movie, do not overwrite with room-level turn events
                if (state.activeRoom?.movie_id && state.activeRoom.movie_id !== roomId) {
                  return state;
                }

                const existingIdx = state.turns.findIndex(
                  (t) => t.id === updatedTurn.id || (updatedTurn.turn_index && t.turn_index === updatedTurn.turn_index)
                );
                let newTurns: StoryTurn[];
                if (existingIdx >= 0) {
                  const existing = state.turns[existingIdx];
                  newTurns = [...state.turns];
                  newTurns[existingIdx] = {
                    ...existing,
                    ...updatedTurn,
                    clip_video_url: updatedTurn.clip_video_url || existing.clip_video_url || null,
                    shot_1_video_url: updatedTurn.shot_1_video_url || existing.shot_1_video_url || null,
                    shot_2_video_url: updatedTurn.shot_2_video_url || existing.shot_2_video_url || null,
                    last_frame_url: updatedTurn.last_frame_url || existing.last_frame_url || null,
                    author_profile: updatedTurn.author_profile || existing.author_profile,
                  };
                } else {
                  newTurns = [...state.turns, updatedTurn];
                }
                newTurns.sort((a, b) => (a.turn_index || 0) - (b.turn_index || 0));
                return { turns: newTurns };
              });
            }
          }
        )
        .subscribe();
    },

    unsubscribeFromRoom: () => {
      if (activeChannel) {
        supabase.removeChannel(activeChannel);
        activeChannel = null;
      }
    },

    submitTurn: async (sceneText: string, shotData?: Partial<StoryTurn>, targetRoom?: StoryRoom) => {
      const activeRoom = targetRoom || get().activeRoom;
      const { turns } = get();
      const user = useAuthStore.getState().user;
      if (!activeRoom || !user) return false;

      try {
        set({ isLoading: true, error: null });

        const maxTurns = (activeRoom.project_type === 'music_video' || activeRoom.duration_mode === '2m') ? 12 : 3;

        const isPrimaryRoomMovie = !activeRoom.movie_id || activeRoom.movie_id === activeRoom.id;

        // Try advancing turn in Supabase if room exists and this is the primary room movie
        if (isPrimaryRoomMovie) {
          try {
            await supabase.rpc('advance_room_turn', {
              p_room_id: activeRoom.id,
              p_scene_text: sceneText,
              p_shot_1_subject: shotData?.shot_1_subject || null,
              p_shot_1_camera: shotData?.shot_1_camera || null,
              p_shot_1_action: shotData?.shot_1_action || null,
              p_shot_1_dialogue: shotData?.shot_1_dialogue || null,
              p_shot_1_sound: shotData?.shot_1_sound || null,
              p_shot_1_audio_url: shotData?.shot_1_audio_url || null,
              p_shot_2_subject: shotData?.shot_2_subject || null,
              p_shot_2_camera: shotData?.shot_2_camera || null,
              p_shot_2_action: shotData?.shot_2_action || null,
              p_shot_2_dialogue: shotData?.shot_2_dialogue || null,
              p_shot_2_sound: shotData?.shot_2_sound || null,
              p_shot_2_audio_url: shotData?.shot_2_audio_url || null,
            });
          } catch (rpcErr) {
            console.warn('advance_room_turn RPC warning (continuing with local orchestration):', rpcErr);
          }
        }

        const explicitSceneIndex = targetRoom?.target_scene_index;
        const turnIndex = (explicitSceneIndex && explicitSceneIndex >= 1) ? explicitSceneIndex : (turns.length + 1);
        const newTurn: StoryTurn = {
          id: 'turn_' + Math.random().toString(36).substring(2, 9),
          room_id: activeRoom.id,
          user_id: user.id,
          turn_index: turnIndex,
          scene_text: sceneText,
          created_at: new Date().toISOString(),
          author_profile: user,
          ...shotData,
        };

        // Recover prior turns from storage or targetRoom if turns array is missing Scene 1
        const priorTurns = [...turns];
        if (turnIndex > 1 && !priorTurns.some((t) => t.turn_index === 1)) {
          try {
            const shortMovieKey = `@cinerelay_short_movies_${activeRoom.id}`;
            const stored = await AsyncStorage.getItem(shortMovieKey);
            if (stored) {
              const movies: any[] = JSON.parse(stored);
              const targetMovieId = activeRoom.movie_id || activeRoom.id;
              const movie = movies.find((m) => m.id === targetMovieId);
              if (movie && Array.isArray(movie.turns)) {
                for (const mt of movie.turns) {
                  if (mt?.turn_index && !priorTurns.some((pt) => pt.turn_index === mt.turn_index)) {
                    priorTurns.push(mt);
                  }
                }
              }
            }
          } catch (_e) {}
        }

        // If turn with this turn_index already exists, replace it, otherwise append
        const existingTurnIdx = priorTurns.findIndex((t) => t.turn_index === turnIndex);
        let updatedTurns: StoryTurn[];
        if (existingTurnIdx >= 0) {
          updatedTurns = [...priorTurns];
          updatedTurns[existingTurnIdx] = newTurn;
        } else {
          updatedTurns = [...priorTurns, newTurn].sort((a, b) => a.turn_index - b.turn_index);
        }

        const isMusicVideo = activeRoom.project_type === 'music_video' || activeRoom.duration_mode === '2m';
        const isFinalCompletion = updatedTurns.length >= maxTurns;
        const currentTurnNumber = turnIndex;

        const nextStatus = isFinalCompletion ? 'generating_media' : 'in_progress';

        const updatedRoom: StoryRoom = {
          ...activeRoom,
          status: nextStatus,
          current_block_index: currentTurnNumber,
          current_turn_user_id: isFinalCompletion ? null : user.id,
          character_a_url: targetRoom?.character_a_url || activeRoom.character_a_url || null,
          character_b_url: targetRoom?.character_b_url || activeRoom.character_b_url || null,
          character_a_desc: targetRoom?.character_a_desc || activeRoom.character_a_desc || '',
          character_b_desc: targetRoom?.character_b_desc || activeRoom.character_b_desc || '',
          reference_images: (targetRoom?.reference_images && targetRoom.reference_images.length > 0)
            ? targetRoom.reference_images
            : (activeRoom.reference_images || []),
        };

        set((state) => ({
          activeRoom: updatedRoom,
          userRooms: state.userRooms.map((r) => (r.id === activeRoom.id ? updatedRoom : r)),
          turns: updatedTurns,
        }));

        // Sync character info and status to story_rooms in Supabase for cross-member/device consistency
        if (activeRoom.id && !activeRoom.id.startsWith('room_')) {
          try {
            const charUpdate: Record<string, any> = {
              status: nextStatus,
              current_block_index: currentTurnNumber,
            };
            if (updatedRoom.character_a_url !== undefined) charUpdate.character_a_url = updatedRoom.character_a_url;
            if (updatedRoom.character_b_url !== undefined) charUpdate.character_b_url = updatedRoom.character_b_url;
            if (updatedRoom.character_a_desc !== undefined) charUpdate.character_a_desc = updatedRoom.character_a_desc;
            if (updatedRoom.character_b_desc !== undefined) charUpdate.character_b_desc = updatedRoom.character_b_desc;
            if (updatedRoom.reference_images !== undefined) charUpdate.reference_images = updatedRoom.reference_images;
            await supabase.from('story_rooms').update(charUpdate).eq('id', activeRoom.id);
          } catch (charSyncErr) {
            console.warn('Failed to sync character info to story_rooms:', charSyncErr);
          }
        }

        // Immediately sync updated turns and character details to short movie item in AsyncStorage
        try {
          const shortMovieKey = `@cinerelay_short_movies_${activeRoom.id}`;
          const stored = await AsyncStorage.getItem(shortMovieKey);
          if (stored) {
            const movies: any[] = JSON.parse(stored);
            const targetMovieId = activeRoom.movie_id || activeRoom.id;
            const idx = movies.findIndex((m) => m.id === targetMovieId);
            if (idx >= 0) {
              movies[idx] = {
                ...movies[idx],
                turns: updatedTurns,
                character_a_url: updatedRoom.character_a_url !== undefined ? updatedRoom.character_a_url : movies[idx].character_a_url,
                character_b_url: updatedRoom.character_b_url !== undefined ? updatedRoom.character_b_url : movies[idx].character_b_url,
                character_a_desc: updatedRoom.character_a_desc !== undefined ? updatedRoom.character_a_desc : movies[idx].character_a_desc,
                character_b_desc: updatedRoom.character_b_desc !== undefined ? updatedRoom.character_b_desc : movies[idx].character_b_desc,
                reference_images: updatedRoom.reference_images !== undefined ? updatedRoom.reference_images : movies[idx].reference_images,
              };
              await AsyncStorage.setItem(shortMovieKey, JSON.stringify(movies));
            }
          }
        } catch (storageErr) {
          console.warn('Failed to sync short movies turns:', storageErr);
        }

        // Only user manually pressing "Stitch Final Cut" in CrewScreen triggers the final master stitch
        get().startMediaGeneration(
          activeRoom.id,
          Math.ceil(currentTurnNumber / 3),
          false,
          currentTurnNumber,
          updatedRoom,
          updatedTurns
        );

        return true;
      } catch (err: any) {
        set({ error: err.message || 'Failed to submit turn' });
        return false;
      } finally {
        set({ isLoading: false });
      }
    },

    startMediaGeneration: async (
      roomId?: string,
      blockIndex = 1,
      isFinal = false,
      turnIndex?: number,
      roomData?: StoryRoom,
      turnsData?: StoryTurn[]
    ) => {
      const activeRoom = roomData || (roomId ? get().userRooms.find((r) => r.id === roomId) : null) || get().activeRoom;
      const targetRoomId = roomId || activeRoom?.id;
      if (!targetRoomId) return;

      const targetMovieId = roomData?.movie_id || activeRoom?.movie_id || targetRoomId;
      const isPrimaryRoomMovie = targetMovieId === targetRoomId;

      const currentTurns = turnsData || get().turns;
      const hasImages = (activeRoom?.reference_images && activeRoom.reference_images.length > 0);
      const isMusicVideo = activeRoom?.project_type === 'music_video' || activeRoom?.duration_mode === '2m';
      const sceneNum = turnIndex || (currentTurns.length || 1);
      const totalScenes = isMusicVideo ? 12 : 3;

      set({
        isGenerating: true,
        generationStage: 1,
        extractedFrames: [],
        generationProgress: isMusicVideo
          ? `[Scene ${sceneNum}/${totalScenes}] Writing poetic lyrics & camera storyboard (GPT-5.6-Luna)...`
          : `[Scene ${sceneNum}/${totalScenes}] Directing 10s scene with 2-shot voice lip-sync (GPT-5.6-Luna)...`,
      });

      // Deduct credit only on Scene 1
      const isInitialRun = sceneNum === 1;
      if (isInitialRun) {
        useAuthStore.getState().updateCreditsLocally(-1);
      }

      // Stage 1 -> 2: Music & Audio Sync
      setTimeout(() => {
        set({
          generationStage: 2,
          generationProgress: isMusicVideo
            ? `Syncing to 10s audio segment ${sceneNum} (${(sceneNum - 1) * 10}s - ${sceneNum * 10}s)...`
            : `Syncing dialogue & sound effects for 10s Scene ${sceneNum}...`,
        });
      }, 2500);

      // Stage 2 -> 3: Video Generation & Frame Chaining
      setTimeout(() => {
        if (get().isGenerating) {
          set({
            generationStage: 3,
            generationProgress: isMusicVideo
              ? `[Scene ${sceneNum}/${totalScenes}] Rendering 10s video with frame continuity (Fal.ai)...`
              : `[Scene ${sceneNum}/${totalScenes}] Rendering 10s scene with frame continuity (Fal.ai)...`,
          });
        }
      }, 5000);

      // Stage 3 -> 4: Motion & Detail Synthesis
      setTimeout(() => {
        if (get().isGenerating) {
          set({
            generationStage: 4,
            generationProgress: isFinal
              ? (isMusicVideo
                  ? 'Stitching all twelve 10s clips into final 2-minute master film with full soundtrack...'
                  : 'Stitching all three 10s scene clips into 30-second master film with dialogue & audio...')
              : `[Scene ${sceneNum}/${totalScenes}] Synthesizing cinematic motion & lighting...`,
          });
        }
      }, 15000);

      setTimeout(() => {
        if (get().isGenerating) {
          set({
            generationProgress: `[Scene ${sceneNum}/${totalScenes}] Finalizing 10s video stream & saving to storage...`,
          });
        }
      }, 30000);

      // Edge Function call in parallel
      try {
        const edgeData = await invokeOrchestrateMedia(
          targetRoomId,
          blockIndex,
          false,
          turnIndex,
          activeRoom,
          currentTurns
        );

        const defaultAudio = 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3';

        if (!edgeData?.blockVideoUrl) {
          throw new Error(
            edgeData?.error || 'fal-ai/minimax-h3-turbo/max-turbo did not return a video clip. Generation canceled.'
          );
        }

        const currentClipVideo = edgeData.blockVideoUrl;
        const shot1Video = edgeData?.shot1VideoUrl || currentClipVideo;
        const shot2Video = edgeData?.shot2VideoUrl || null;

        // Extract screenshot of the last second (~9.5s) of this generated scene video
        // This will be chained as the starting reference photo for the subsequent scene!
        let extractedLastFrame: string | null = null;
        try {
          console.log(`📸 [roomStore] Extracting last-second screenshot of Scene ${sceneNum} video:`, currentClipVideo);
          extractedLastFrame = await extractLastFrameFromVideo(currentClipVideo, targetRoomId, sceneNum);
          console.log(`📸 [roomStore] Scene ${sceneNum} last frame captured:`, extractedLastFrame);
        } catch (frameErr) {
          console.warn(`[roomStore] Failed to extract last frame for Scene ${sceneNum}:`, frameErr);
        }

        const targetRoom = (get().activeRoom?.id === targetRoomId ? get().activeRoom : null) ||
          get().userRooms.find((r) => r.id === targetRoomId) ||
          activeRoom;

        // Assemble updatedBlocks with 1-to-1 index matching, sanitizing any corrupted slot 0 duplicates
        const rawTargetBlocks = Array.isArray(targetRoom?.block_video_urls) ? targetRoom.block_video_urls : [];
        const rawActiveBlocks = Array.isArray(activeRoom?.block_video_urls) ? activeRoom.block_video_urls : [];
        const rawEdgeBlocks = Array.isArray(edgeData?.allBlockUrls) ? edgeData.allBlockUrls : [];

        const slotIdx = sceneNum - 1;
        const maxLen = Math.max(rawTargetBlocks.length, rawActiveBlocks.length, rawEdgeBlocks.length, 3);
        const existingBlocks: string[] = [];

        for (let i = 0; i < maxLen; i++) {
          const tBlock = rawTargetBlocks[i];
          const aBlock = rawActiveBlocks[i];
          const eBlock = rawEdgeBlocks[i];

          // Discard corrupted duplicate entries where slot > 0 copies slot 0
          const isTargetDup = i > 0 && tBlock && tBlock === rawTargetBlocks[0];
          const isActiveDup = i > 0 && aBlock && aBlock === rawActiveBlocks[0];
          const isEdgeDup = i > 0 && eBlock && eBlock === rawEdgeBlocks[0];

          existingBlocks[i] =
            (!isTargetDup && tBlock) ||
            (!isActiveDup && aBlock) ||
            (i !== slotIdx && !isEdgeDup && eBlock) ||
            '';
        }

        // Preserve previous turns' individual clip URLs
        currentTurns.forEach((t) => {
          if (t?.turn_index && t.clip_video_url && t.turn_index !== sceneNum) {
            existingBlocks[t.turn_index - 1] = t.clip_video_url;
          }
        });

        existingBlocks[slotIdx] = currentClipVideo;
        const updatedBlocks: string[] = [...existingBlocks].map((b) => b || '');

        // Update turns locally with the clip video url, individual shot video urls, and extracted last-frame screenshot
        const allTurns = (turnsData && turnsData.length > 0) ? turnsData : currentTurns;
        const updatedTurns = allTurns.map((t) => {
          if (t.turn_index === sceneNum) {
            return {
              ...t,
              clip_video_url: currentClipVideo,
              shot_1_video_url: shot1Video,
              shot_2_video_url: shot2Video,
              last_frame_url: extractedLastFrame || t.last_frame_url || null,
            };
          }
          return t;
        });

        // Persist to story_rooms and story_turns in Supabase if valid UUID room
        if (targetRoomId && !targetRoomId.startsWith('room_')) {
          try {
            if (isPrimaryRoomMovie) {
              await supabase
                .from('story_rooms')
                .update({
                  block_video_urls: updatedBlocks,
                  final_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : (targetRoom?.final_video_url || null),
                  master_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : (targetRoom?.master_video_url || null),
                  ...(extractedLastFrame ? { last_frame_url: extractedLastFrame } : {}),
                })
                .eq('id', targetRoomId);
            }

            // Always update story_turns directly for the scene
            const updatePayload: Record<string, any> = {
              clip_video_url: currentClipVideo,
              shot_1_video_url: shot1Video,
              shot_2_video_url: shot2Video,
              ...(extractedLastFrame ? { last_frame_url: extractedLastFrame } : {}),
            };
            await supabase
              .from('story_turns')
              .update(updatePayload)
              .eq('room_id', targetRoomId)
              .eq('turn_index', sceneNum);
          } catch (syncErr) {
            console.warn('Supabase turn clip sync warning:', syncErr);
          }
        }

        const finalizedRoom: StoryRoom = {
          ...(targetRoom || {} as StoryRoom),
          status: isFinal ? 'completed' : 'in_progress',
          final_song_url: edgeData?.finalSongUrl || targetRoom?.final_song_url || defaultAudio,
          final_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : (targetRoom?.final_video_url || null),
          master_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : (targetRoom?.master_video_url || null),
          block_video_urls: updatedBlocks,
          current_block_index: sceneNum,
          last_frame_url: extractedLastFrame || targetRoom?.last_frame_url || null,
        };

        set((state) => ({
          activeRoom: {
            ...((state.activeRoom?.id === targetRoomId ? state.activeRoom : finalizedRoom) || finalizedRoom),
            ...finalizedRoom,
            movie_id: targetMovieId,
          },
          userRooms: state.userRooms.map((r) => (r.id === targetRoomId ? finalizedRoom : r)),
          turns: updatedTurns,
          isGenerating: false,
          generationStage: 0,
          generationProgress: '',
          completedFilms: isFinal
            ? [finalizedRoom, ...state.completedFilms.filter((f) => f.id !== finalizedRoom.id)]
            : state.completedFilms,
        }));

        // Sync into short movies storage strictly for this targetMovieId
        try {
          const shortMovieKey = `@cinerelay_short_movies_${targetRoomId}`;
          const stored = await AsyncStorage.getItem(shortMovieKey);
          let movies: any[] = [];
          if (stored) {
            try {
              movies = JSON.parse(stored);
            } catch (_pe) {
              movies = [];
            }
          }
          let idx = movies.findIndex((m) => m.id === targetMovieId);
          if (idx < 0 && movies.length === 1 && targetMovieId === targetRoomId) {
            idx = 0;
          }
          if (idx >= 0) {
            const newBlocks = [...updatedBlocks];
            newBlocks[slotIdx] = currentClipVideo;

            // Merge turns without dropping any prior turn clips
            const prevTurns = Array.isArray(movies[idx].turns) ? movies[idx].turns : [];
            const turnMap = new Map<number, StoryTurn>();
            for (const pt of prevTurns) {
              if (pt?.turn_index) turnMap.set(pt.turn_index, pt);
            }
            for (const ut of updatedTurns) {
              if (ut?.turn_index) {
                const existing = turnMap.get(ut.turn_index);
                turnMap.set(ut.turn_index, {
                  ...(existing || {}),
                  ...ut,
                  clip_video_url: ut.clip_video_url || existing?.clip_video_url || newBlocks[ut.turn_index - 1] || null,
                  last_frame_url: ut.last_frame_url || existing?.last_frame_url || (ut.turn_index === sceneNum ? extractedLastFrame : null) || null,
                });
              }
            }
            const fullyMergedTurns = Array.from(turnMap.values()).sort((a, b) => a.turn_index - b.turn_index);

            movies[idx] = {
              ...movies[idx],
              block_video_urls: newBlocks,
              final_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : (movies[idx].final_video_url || null),
              master_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : (movies[idx].master_video_url || null),
              turns: fullyMergedTurns,
              last_frame_url: extractedLastFrame || movies[idx].last_frame_url || null,
            };
            await AsyncStorage.setItem(shortMovieKey, JSON.stringify(movies));
          }
        } catch (storageErr) {
          console.warn('Failed to sync short movies video url:', storageErr);
        }
      } catch (err: any) {
        console.warn('Generation orchestration error:', err);
        set({ isGenerating: false, generationStage: 0, generationProgress: '' });
        Alert.alert(
          'Video Generation Canceled',
          err?.message || 'fal-ai/minimax-h3-turbo/max-turbo video generation failed. Generation canceled.'
        );
      }
    },

    updateRoom: async (roomId: string, updates: Partial<StoryRoom>) => {
      const user = useAuthStore.getState().user;
      set((state) => {
        const updatedUserRooms = state.userRooms.map((r) =>
          r.id === roomId ? { ...r, ...updates } : r
        );
        const updatedActiveRoom =
          state.activeRoom && state.activeRoom.id === roomId
            ? { ...state.activeRoom, ...updates }
            : state.activeRoom;

        return {
          userRooms: updatedUserRooms,
          activeRoom: updatedActiveRoom,
        };
      });

      // Persist to local storage
      if (user) {
        try {
          const currentRooms = get().userRooms;
          const storageKey = getUserRoomsStorageKey(user.id);
          await AsyncStorage.setItem(storageKey, JSON.stringify(currentRooms));
        } catch (saveErr) {
          console.warn('Failed to persist updated room to local storage:', saveErr);
        }
      }

      // Sync to Supabase if not purely local guest room
      if (user && !user.id.startsWith('guest_') && !roomId.startsWith('room_')) {
        try {
          await supabase.from('story_rooms').update(updates).eq('id', roomId);
        } catch (dbErr) {
          console.warn('Failed to update room in Supabase:', dbErr);
        }
      }
    },

    deleteRoom: async (roomId: string) => {
      const user = useAuthStore.getState().user;
      set((state) => {
        const remainingUserRooms = state.userRooms.filter((r) => r.id !== roomId);
        const remainingCompleted = state.completedFilms.filter((r) => r.id !== roomId);
        const newActiveRoom = state.activeRoom?.id === roomId ? null : state.activeRoom;

        return {
          userRooms: remainingUserRooms,
          completedFilms: remainingCompleted,
          activeRoom: newActiveRoom,
        };
      });

      // Persist remaining rooms to local storage
      if (user) {
        try {
          const currentRooms = get().userRooms;
          const storageKey = getUserRoomsStorageKey(user.id);
          await AsyncStorage.setItem(storageKey, JSON.stringify(currentRooms));
        } catch (saveErr) {
          console.warn('Failed to persist remaining rooms to local storage:', saveErr);
        }
      }

      // If remote room in Supabase, delete it from the table
      if (user && !user.id.startsWith('guest_') && !roomId.startsWith('room_')) {
        try {
          // Delete turns and members cascading, then story_room
          await supabase.from('story_turns').delete().eq('room_id', roomId);
          await supabase.from('room_members').delete().eq('room_id', roomId);
          await supabase.from('story_rooms').delete().eq('id', roomId);
        } catch (dbErr) {
          console.warn('Failed to delete room from Supabase:', dbErr);
        }
      }

      return true;
    },

    resetActiveRoom: () => {
      get().unsubscribeFromRoom();
      set({ activeRoom: null, turns: [], members: [], extractedFrames: [], error: null });
    },
  };
});
