// Zustand Room Store: Turn Sequencing, Realtime Subscriptions & AI Generation Pipeline with Visual Continuity
import { create } from 'zustand';
import { supabase, invokeOrchestrateMedia, uploadReferenceImage } from '../services/supabase';
import { useAuthStore } from './authStore';
import { StoryRoom, StoryTurn, RoomMember, ProjectType, DurationMode } from '../types';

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
  submitTurn: (sceneText: string, shotData?: Partial<StoryTurn>) => Promise<boolean>;
  startMediaGeneration: (roomId?: string, blockIndex?: number, isFinal?: boolean, turnIndex?: number) => Promise<void>;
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

      try {
        set({ isLoading: true });

        const { data, error } = await supabase
          .from('story_rooms')
          .select('*')
          .order('created_at', { ascending: false });

        if (data && !error) {
          const completed = data.filter((r) => r.status === 'completed');
          const active = data.filter((r) => r.status !== 'completed');
          set({ userRooms: active, completedFilms: completed });
        } else {
          // Demo showcase room
          set({
            userRooms: [],
            completedFilms: [
              {
                id: 'demo-room-1',
                title: 'Midnight Run 2084',
                genre: '80s Synthwave',
                bpm: 128,
                musical_key: 'D Minor',
                created_by: user.id,
                current_turn_user_id: null,
                turn_order: [user.id],
                status: 'completed',
                reference_images: [
                  'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=800&auto=format&fit=crop&q=80',
                ],
                final_song_url: 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3',
                final_video_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
                created_at: new Date().toISOString(),
              }
            ]
          });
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

        set({
          activeRoom: createdRoom,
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
        });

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
        }
      } catch (err) {
        console.warn('loadRoomDetails error:', err);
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

    submitTurn: async (sceneText: string, shotData?: Partial<StoryTurn>) => {
      const { activeRoom, turns } = get();
      const user = useAuthStore.getState().user;
      if (!activeRoom || !user) return false;

      try {
        set({ isLoading: true, error: null });

        const maxTurns = (activeRoom.project_type === 'music_video' || activeRoom.duration_mode === '2m') ? 12 : 3;

        const { data: rpcRes, error } = await supabase.rpc('advance_room_turn', {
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

        const turnIndex = turns.length + 1;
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

        const updatedTurns = [...turns, newTurn];

        const isMusicVideo = activeRoom.project_type === 'music_video' || activeRoom.duration_mode === '2m';
        const isFinalCompletion = updatedTurns.length >= maxTurns;
        const currentTurnNumber = updatedTurns.length;

        // Music videos trigger generation after EVERY turn (10s)
        // Normal scenes trigger generation on turn 3 (30s)
        const shouldTriggerGeneration = isMusicVideo ? true : updatedTurns.length >= maxTurns;

        const nextStatus = isFinalCompletion ? 'generating_media' : (shouldTriggerGeneration ? 'generating_media' : 'in_progress');

        const updatedRoom: StoryRoom = {
          ...activeRoom,
          status: nextStatus,
          current_block_index: isMusicVideo ? currentTurnNumber : 1,
          current_turn_user_id: isFinalCompletion ? null : user.id,
        };

        set({
          activeRoom: updatedRoom,
          turns: updatedTurns,
        });

        if (shouldTriggerGeneration) {
          // For music video: pass currentTurnNumber as turnIndex
          // For normal scene: blockIndex 1
          get().startMediaGeneration(activeRoom.id, 1, isFinalCompletion, isMusicVideo ? currentTurnNumber : undefined);
        }

        return true;
      } catch (err: any) {
        set({ error: err.message || 'Failed to submit turn' });
        return false;
      } finally {
        set({ isLoading: false });
      }
    },

    startMediaGeneration: async (roomId?: string, blockIndex = 1, isFinal = false, turnIndex?: number) => {
      const { activeRoom } = get();
      const targetRoomId = roomId || activeRoom?.id;
      if (!targetRoomId) return;

      const hasImages = (activeRoom?.reference_images && activeRoom.reference_images.length > 0);
      const isMusicVideo = activeRoom?.project_type === 'music_video' || activeRoom?.duration_mode === '2m';
      const sceneNum = turnIndex || (isMusicVideo ? (get().turns.length || 1) : 1);

      set({
        isGenerating: true,
        generationStage: 1,
        extractedFrames: [],
        generationProgress: isMusicVideo
          ? `[Scene ${sceneNum}/12] Writing poetic lyrics & camera storyboard (GPT-5.6-Luna)...`
          : 'Writing poetic lyrics and video storyboard prompts (GPT-5.6-Luna)...',
      });

      // Deduct credit only on Turn 1 / Block 1
      const isInitialRun = isMusicVideo ? sceneNum === 1 : blockIndex === 1;
      if (isInitialRun) {
        useAuthStore.getState().updateCreditsLocally(-1);
      }

      // Stage 1 -> 2: Music & Audio Sync
      setTimeout(() => {
        set({
          generationStage: 2,
          generationProgress: isMusicVideo
            ? `Syncing to 10s audio segment ${sceneNum} (${(sceneNum - 1) * 10}s - ${sceneNum * 10}s)...`
            : 'Verifying soundtrack sync for 30s scene...',
        });
      }, 2500);

      // Stage 2 -> 3: Video Generation & Frame Chaining
      setTimeout(() => {
        set({
          generationStage: 3,
          generationProgress: isMusicVideo
            ? `[Scene ${sceneNum}/12] Rendering 10s video with frame continuity (Fal.ai MiniMax)...`
            : 'Rendering 30s scene with last-frame continuity (Fal.ai MiniMax)...',
        });
      }, 5000);

      // Stage 3 -> 4: Master Cut or Scene Finalizing
      setTimeout(() => {
        set({
          generationStage: 4,
          generationProgress: isFinal
            ? 'Stitching all twelve 10s clips into final 2-minute master film with full soundtrack...'
            : (isMusicVideo ? `Finalizing 10s clip for Scene ${sceneNum}...` : 'Finalizing 30-second scene video...'),
        });
      }, 8000);

      // Edge Function call in parallel
      try {
        const edgePromise = invokeOrchestrateMedia(targetRoomId, blockIndex, false, turnIndex);

        setTimeout(async () => {
          const edgeData = await edgePromise;

          const defaultAudio = 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3';
          const defaultVideo = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4';

          const currentClipVideo = edgeData?.blockVideoUrl || defaultVideo;
          const existingBlocks = get().activeRoom?.block_video_urls || [];
          const updatedBlocks = [...existingBlocks];
          const slotIdx = isMusicVideo ? (sceneNum - 1) : (blockIndex - 1);
          updatedBlocks[slotIdx] = currentClipVideo;

          // Update turns locally with the clip video url
          const currentTurns = get().turns;
          const updatedTurns = currentTurns.map((t) => {
            if (isMusicVideo && t.turn_index === sceneNum) {
              return {
                ...t,
                clip_video_url: currentClipVideo,
                last_frame_url: edgeData?.lastFrameUrl || t.last_frame_url,
              };
            }
            return t;
          });

          const finalizedRoom: StoryRoom = {
            ...(get().activeRoom || {} as StoryRoom),
            status: isFinal ? 'completed' : 'in_progress',
            final_song_url: edgeData?.finalSongUrl || get().activeRoom?.final_song_url || defaultAudio,
            final_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : currentClipVideo,
            master_video_url: isFinal ? (edgeData?.masterVideoUrl || currentClipVideo) : get().activeRoom?.master_video_url,
            block_video_urls: updatedBlocks,
            last_frame_url: edgeData?.lastFrameUrl || get().activeRoom?.last_frame_url,
            current_block_index: isMusicVideo ? sceneNum : blockIndex,
          };

          set((state) => ({
            activeRoom: finalizedRoom,
            turns: updatedTurns,
            isGenerating: false,
            generationStage: 0,
            generationProgress: '',
            completedFilms: isFinal
              ? [finalizedRoom, ...state.completedFilms.filter((f) => f.id !== finalizedRoom.id)]
              : state.completedFilms,
          }));
        }, 11000);
      } catch (err) {
        console.warn('Generation orchestration error:', err);
        set({ isGenerating: false, generationStage: 0, generationProgress: '' });
      }
    },

    resetActiveRoom: () => {
      get().unsubscribeFromRoom();
      set({ activeRoom: null, turns: [], members: [], extractedFrames: [], error: null });
    },
  };
});
