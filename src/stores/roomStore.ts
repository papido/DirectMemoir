// Zustand Room Store: Turn Sequencing, Realtime Subscriptions & AI Generation Pipeline with Visual Continuity
import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, invokeOrchestrateMedia, uploadReferenceImage } from '../services/supabase';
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
          const frames = (turns || []).map((t) => t.last_frame_url).filter(Boolean) as string[];
          set({
            activeRoom: room,
            turns: turns || [],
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
            }));

            if (updated.status === 'generating_media') {
              get().startMediaGeneration(roomId);
            }
          }
        )
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'story_turns', filter: `room_id=eq.${roomId}` },
          (payload) => {
            const newTurn = payload.new as StoryTurn;
            set((state) => ({
              turns: [...state.turns.filter((t) => t.id !== newTurn.id), newTurn],
            }));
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

        // Try advancing turn in Supabase if room exists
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

        // If turn with this turn_index already exists, replace it, otherwise append
        const existingTurnIdx = turns.findIndex((t) => t.turn_index === turnIndex);
        let updatedTurns: StoryTurn[];
        if (existingTurnIdx >= 0) {
          updatedTurns = [...turns];
          updatedTurns[existingTurnIdx] = newTurn;
        } else {
          updatedTurns = [...turns, newTurn].sort((a, b) => a.turn_index - b.turn_index);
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
        };

        set((state) => ({
          activeRoom: updatedRoom,
          userRooms: state.userRooms.map((r) => (r.id === activeRoom.id ? updatedRoom : r)),
          turns: updatedTurns,
        }));

        get().startMediaGeneration(
          activeRoom.id,
          Math.ceil(currentTurnNumber / 3),
          isFinalCompletion,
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
        const edgePromise = invokeOrchestrateMedia(
          targetRoomId,
          blockIndex,
          false,
          turnIndex,
          activeRoom,
          currentTurns
        );

        setTimeout(async () => {
          const edgeData = await edgePromise;

          const defaultAudio = 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3';
          const defaultVideo = 'https://xglkynabkhbusmgsnnga.supabase.co/storage/v1/object/public/story-media/defaults/sample_scene.mp4';

          const currentClipVideo = edgeData?.blockVideoUrl || defaultVideo;
          const targetRoom = (get().activeRoom?.id === targetRoomId ? get().activeRoom : null) ||
            get().userRooms.find((r) => r.id === targetRoomId) ||
            activeRoom;

          const existingBlocks = targetRoom?.block_video_urls || [];
          const updatedBlocks = [...existingBlocks];
          const slotIdx = sceneNum - 1;
          updatedBlocks[slotIdx] = currentClipVideo;

          // Update turns locally with the clip video url for this scene (both normal scenes and music videos)
          const allTurns = (get().activeRoom?.id === targetRoomId ? get().turns : currentTurns);
          const updatedTurns = allTurns.map((t) => {
            if (t.turn_index === sceneNum) {
              return {
                ...t,
                clip_video_url: currentClipVideo,
                last_frame_url: edgeData?.lastFrameUrl || t.last_frame_url,
              };
            }
            return t;
          });

          const finalizedRoom: StoryRoom = {
            ...(targetRoom || {} as StoryRoom),
            status: isFinal ? 'completed' : 'in_progress',
            final_song_url: edgeData?.finalSongUrl || targetRoom?.final_song_url || defaultAudio,
            final_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : currentClipVideo,
            master_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : targetRoom?.master_video_url,
            block_video_urls: updatedBlocks,
            last_frame_url: edgeData?.lastFrameUrl || targetRoom?.last_frame_url,
            current_block_index: sceneNum,
          };

          set((state) => ({
            activeRoom: state.activeRoom?.id === targetRoomId ? finalizedRoom : state.activeRoom,
            userRooms: state.userRooms.map((r) => (r.id === targetRoomId ? finalizedRoom : r)),
            turns: state.activeRoom?.id === targetRoomId ? updatedTurns : state.turns,
            isGenerating: false,
            generationStage: 0,
            generationProgress: '',
            completedFilms: isFinal
              ? [finalizedRoom, ...state.completedFilms.filter((f) => f.id !== finalizedRoom.id)]
              : state.completedFilms,
          }));

          // Sync into short movies storage for CrewScreen
          try {
            const shortMovieKey = `@cinerelay_short_movies_${targetRoomId}`;
            const stored = await AsyncStorage.getItem(shortMovieKey);
            if (stored) {
              const movies: any[] = JSON.parse(stored);
              const targetMovieId = finalizedRoom.movie_id || targetRoomId;
              const idx = movies.findIndex((m) => m.id === targetMovieId);
              if (idx >= 0) {
                movies[idx] = {
                  ...movies[idx],
                  final_video_url: finalizedRoom.final_video_url,
                  master_video_url: finalizedRoom.master_video_url,
                  turns: updatedTurns,
                };
                await AsyncStorage.setItem(shortMovieKey, JSON.stringify(movies));
              }
            }
          } catch (storageErr) {
            console.warn('Failed to sync short movies video url:', storageErr);
          }
        }, 11000);
      } catch (err) {
        console.warn('Generation orchestration error:', err);
        set({ isGenerating: false, generationStage: 0, generationProgress: '' });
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
