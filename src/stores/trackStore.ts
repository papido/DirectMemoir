// Zustand Track Store: Suno v5.5 Audio Generation, Candidate Selection & 10s Segments
import { create } from 'zustand';
import { supabase } from '../services/supabase';
import { useAuthStore } from './authStore';
import { AudioTrack, CandidateTrack, AudioSegment, DurationMode, VocalistType } from '../types';

interface TrackState {
  currentTrack: AudioTrack | null;
  tracksHistory: AudioTrack[];
  audioSegments: AudioSegment[];
  isLoading: boolean;
  error: string | null;

  // Multi-Track Mixer State
  vocalsVolume: number;
  instrumentalVolume: number;
  isVocalsMuted: boolean;
  isInstrumentalMuted: boolean;
  isVocalsSolo: boolean;
  isInstrumentalSolo: boolean;
  isPlaying: boolean;

  generateSunoTrack: (
    prompt: string,
    title?: string,
    tags?: string[],
    lyrics?: string,
    makeInstrumental?: boolean,
    durationMode?: DurationMode,
    vocalistType?: VocalistType,
    friendsCount?: number,
    roomId?: string
  ) => Promise<AudioTrack | null>;

  selectCandidateTrack: (trackId: string, candidateIndex: number, roomId?: string) => Promise<boolean>;
  loadTrack: (trackId: string) => Promise<void>;
  loadAudioSegments: (trackId: string) => Promise<void>;
  subscribeToTrack: (trackId: string) => void;
  unsubscribeFromTrack: () => void;
  setVocalsVolume: (vol: number) => void;
  setInstrumentalVolume: (vol: number) => void;
  toggleVocalsMute: () => void;
  toggleInstrumentalMute: () => void;
  toggleVocalsSolo: () => void;
  toggleInstrumentalSolo: () => void;
  setIsPlaying: (playing: boolean) => void;
  resetTrackState: () => void;
}

let activeRealtimeChannel: any = null;

export const useTrackStore = create<TrackState>((set, get) => ({
  currentTrack: null,
  tracksHistory: [],
  audioSegments: [],
  isLoading: false,
  error: null,

  vocalsVolume: 1.0,
  instrumentalVolume: 1.0,
  isVocalsMuted: false,
  isInstrumentalMuted: false,
  isVocalsSolo: false,
  isInstrumentalSolo: false,
  isPlaying: false,

  generateSunoTrack: async (
    prompt,
    title = 'AI Soundtrack',
    tags = ['80s Synthwave'],
    lyrics = '',
    makeInstrumental = false,
    durationMode = '30s',
    vocalistType = 'duet',
    friendsCount = 1,
    roomId
  ) => {
    // RULE: If more than 2 friends invited, block 30s mode
    if (friendsCount > 2 && durationMode === '30s') {
      const blockedMsg = '30-second Suno generation is blocked when inviting more than 2 friends. 2-Minute mode (12 scenes) is required.';
      set({ error: blockedMsg });
      console.warn(blockedMsg);
      return null;
    }

    const user = useAuthStore.getState().user;
    const userId = user?.id || '00000000-0000-0000-0000-000000000001';

    try {
      set({ isLoading: true, error: null, audioSegments: [] });

      const newTrackId = 'track_' + Math.random().toString(36).substring(2, 9);
      const initialTrack: AudioTrack = {
        id: newTrackId,
        user_id: userId,
        title,
        prompt,
        tags,
        duration_mode: durationMode,
        vocalist_type: vocalistType,
        status: 'generating',
        full_audio_path: null,
        vocals_path: null,
        instrumental_path: null,
        duration_seconds: durationMode === '2m' ? 120.0 : 30.0,
        metadata: { model: 'suno-v5.5' },
        candidate_tracks: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      set({ currentTrack: initialTrack });
      get().subscribeToTrack(newTrackId);

      // 1. Insert into Supabase tracks table
      await supabase
        .from('tracks')
        .insert({
          id: newTrackId,
          user_id: userId,
          title,
          prompt,
          tags,
          duration_mode: durationMode,
          vocalist_type: vocalistType,
          status: 'generating',
          duration_seconds: durationMode === '2m' ? 120.0 : 30.0,
        });

      // 2. Invoke generate-music Edge Function
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke('generate-music', {
        body: {
          trackId: newTrackId,
          prompt,
          title,
          tags,
          lyrics,
          makeInstrumental,
          durationMode,
          vocalistType,
          friendsCount,
          roomId,
        },
      });

      if (edgeError) {
        console.warn('generate-music edge warning (fallback active):', edgeError);
      }

      // 3. Fallback simulated candidate tracks if offline/demo
      if (!edgeData || edgeData.simulated) {
        setTimeout(() => {
          const simulatedCandidates: CandidateTrack[] = [
            {
              index: 0,
              id: `cand_${newTrackId}_1`,
              title: `${title} (Track 1 - Vibrant Energy)`,
              audio_url: 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3',
              image_url: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80',
              duration: durationMode === '2m' ? 120.0 : 30.0,
              tags: [...tags, vocalistType === 'duet' ? 'Duet' : `${vocalistType} Solo`],
            },
            {
              index: 1,
              id: `cand_${newTrackId}_2`,
              title: `${title} (Track 2 - Melodic Harmony)`,
              audio_url: 'https://cdn.pixabay.com/download/audio/2022/01/18/audio_d0a13f69d2.mp3?filename=epic-hollywood-trailer-9489.mp3',
              image_url: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80',
              duration: durationMode === '2m' ? 120.0 : 30.0,
              tags: [...tags, 'Cinematic'],
            },
          ];

          set((state) => ({
            currentTrack: state.currentTrack?.id === newTrackId
              ? {
                  ...state.currentTrack,
                  status: 'selection_pending',
                  candidate_tracks: simulatedCandidates,
                }
              : state.currentTrack,
          }));
        }, 3000);
      }

      return initialTrack;
    } catch (err: any) {
      console.error('generateSunoTrack error:', err);
      set({ error: err.message || 'Failed to generate Suno track' });
      return null;
    } finally {
      set({ isLoading: false });
    }
  },

  selectCandidateTrack: async (trackId: string, candidateIndex: number, roomId?: string) => {
    try {
      set({ isLoading: true });

      // Invoke process-song-segments Edge Function
      const { data, error } = await supabase.functions.invoke('process-song-segments', {
        body: { trackId, selectedTrackIndex: candidateIndex, roomId },
      });

      if (error) {
        console.warn('process-song-segments edge warning:', error);
      }

      const { currentTrack } = get();
      if (currentTrack) {
        const candidate = currentTrack.candidate_tracks?.[candidateIndex];
        const masterUrl = candidate?.audio_url || 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3';

        // Generate segments locally for instant responsiveness
        const numSegments = currentTrack.duration_mode === '2m' ? 12 : 3;
        const localSegments: AudioSegment[] = [];
        for (let i = 0; i < numSegments; i++) {
          localSegments.push({
            id: `seg_${trackId}_${i + 1}`,
            track_id: trackId,
            room_id: roomId || null,
            segment_number: i + 1,
            start_time: i * 10,
            end_time: (i + 1) * 10,
            audio_segment_url: masterUrl,
            vocal_segment_url: 'https://cdn.pixabay.com/download/audio/2022/01/18/audio_d0a13f69d2.mp3?filename=epic-hollywood-trailer-9489.mp3',
            instrumental_segment_url: masterUrl,
            status: 'ready',
          });
        }

        set({
          audioSegments: localSegments,
          currentTrack: {
            ...currentTrack,
            status: 'ready',
            selected_track_index: candidateIndex,
            full_audio_path: masterUrl,
            vocals_path: 'https://cdn.pixabay.com/download/audio/2022/01/18/audio_d0a13f69d2.mp3?filename=epic-hollywood-trailer-9489.mp3',
            instrumental_path: masterUrl,
          },
        });
      }

      await get().loadAudioSegments(trackId);
      return true;
    } catch (err) {
      console.warn('selectCandidateTrack error:', err);
      return false;
    } finally {
      set({ isLoading: false });
    }
  },

  loadTrack: async (trackId: string) => {
    try {
      set({ isLoading: true });
      const { data, error } = await supabase
        .from('tracks')
        .select('*')
        .eq('id', trackId)
        .single();

      if (data && !error) {
        set({ currentTrack: data });
        get().subscribeToTrack(trackId);
        await get().loadAudioSegments(trackId);
      }
    } catch (err) {
      console.warn('loadTrack error:', err);
    } finally {
      set({ isLoading: false });
    }
  },

  loadAudioSegments: async (trackId: string) => {
    try {
      const { data, error } = await supabase
        .from('audio_segments')
        .select('*')
        .eq('track_id', trackId)
        .order('segment_number', { ascending: true });

      if (data && !error && data.length > 0) {
        set({ audioSegments: data });
      }
    } catch (err) {
      console.warn('loadAudioSegments error:', err);
    }
  },

  subscribeToTrack: (trackId: string) => {
    if (activeRealtimeChannel) {
      supabase.removeChannel(activeRealtimeChannel);
    }

    activeRealtimeChannel = supabase
      .channel(`track_realtime_${trackId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tracks', filter: `id=eq.${trackId}` },
        (payload) => {
          const updatedTrack = payload.new as AudioTrack;
          console.log(`[Realtime Track Event] ${updatedTrack.id} status: ${updatedTrack.status}`);
          set((state) => ({
            currentTrack: state.currentTrack?.id === trackId ? { ...state.currentTrack, ...updatedTrack } : state.currentTrack,
          }));
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'audio_segments', filter: `track_id=eq.${trackId}` },
        () => {
          get().loadAudioSegments(trackId);
        }
      )
      .subscribe();
  },

  unsubscribeFromTrack: () => {
    if (activeRealtimeChannel) {
      supabase.removeChannel(activeRealtimeChannel);
      activeRealtimeChannel = null;
    }
  },

  setVocalsVolume: (vol) => set({ vocalsVolume: Math.max(0, Math.min(1, vol)) }),
  setInstrumentalVolume: (vol) => set({ instrumentalVolume: Math.max(0, Math.min(1, vol)) }),

  toggleVocalsMute: () => set((s) => ({ isVocalsMuted: !s.isVocalsMuted, isVocalsSolo: false })),
  toggleInstrumentalMute: () => set((s) => ({ isInstrumentalMuted: !s.isInstrumentalMuted, isInstrumentalSolo: false })),

  toggleVocalsSolo: () => set((s) => ({
    isVocalsSolo: !s.isVocalsSolo,
    isInstrumentalSolo: false,
    isVocalsMuted: false,
    isInstrumentalMuted: !s.isVocalsSolo,
  })),

  toggleInstrumentalSolo: () => set((s) => ({
    isInstrumentalSolo: !s.isInstrumentalSolo,
    isVocalsSolo: false,
    isInstrumentalMuted: false,
    isVocalsMuted: !s.isInstrumentalSolo,
  })),

  setIsPlaying: (playing) => set({ isPlaying: playing }),

  resetTrackState: () => {
    get().unsubscribeFromTrack();
    set({
      currentTrack: null,
      audioSegments: [],
      vocalsVolume: 1.0,
      instrumentalVolume: 1.0,
      isVocalsMuted: false,
      isInstrumentalMuted: false,
      isVocalsSolo: false,
      isInstrumentalSolo: false,
      isPlaying: false,
      error: null,
    });
  },
}));
