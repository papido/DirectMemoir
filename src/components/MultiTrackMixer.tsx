// MultiTrackMixer: Interactive Realtime Multi-Track Stem Player & Mixer (Vocals vs Instrumental)
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from 'expo-audio';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Mic,
  Disc,
  Sliders,
  RotateCcw,
  Sparkles,
  Zap,
  CheckCircle2,
} from 'lucide-react-native';
import { useTrackStore } from '../stores/trackStore';
import { AudioTrack } from '../types';
import { THEME } from '../constants/theme';

interface MultiTrackMixerProps {
  track: AudioTrack;
  onProceedToVideo?: () => void;
}

export const MultiTrackMixer: React.FC<MultiTrackMixerProps> = ({ track, onProceedToVideo }) => {
  const {
    vocalsVolume,
    instrumentalVolume,
    isVocalsMuted,
    isInstrumentalMuted,
    isVocalsSolo,
    isInstrumentalSolo,
    isPlaying,
    setVocalsVolume,
    setInstrumentalVolume,
    toggleVocalsMute,
    toggleInstrumentalMute,
    toggleVocalsSolo,
    toggleInstrumentalSolo,
    setIsPlaying,
  } = useTrackStore();

  const vocalsPlayerRef = useRef<AudioPlayer | null>(null);
  const instrumentalPlayerRef = useRef<AudioPlayer | null>(null);

  const [playbackPosition, setPlaybackPosition] = useState(0);
  const [playbackDuration, setPlaybackDuration] = useState(30000);
  const [audioLoaded, setAudioLoaded] = useState(false);

  // Initialize and load stems when track becomes ready
  useEffect(() => {
    let isMounted = true;

    async function loadAudioStems() {
      if (track.status !== 'ready' && !track.full_audio_path) return;

      try {
        await setAudioModeAsync({
          playsInSilentMode: true,
          shouldPlayInBackground: false,
        });

        // Unload any previous players
        if (vocalsPlayerRef.current) {
          vocalsPlayerRef.current.pause();
          vocalsPlayerRef.current.remove();
          vocalsPlayerRef.current = null;
        }
        if (instrumentalPlayerRef.current) {
          instrumentalPlayerRef.current.pause();
          instrumentalPlayerRef.current.remove();
          instrumentalPlayerRef.current = null;
        }

        const vocalsUri = track.vocals_path || track.full_audio_path;
        const instrumentalUri = track.instrumental_path || track.full_audio_path;

        if (!vocalsUri || !instrumentalUri) return;

        // Load Vocals Player
        const vPlayer = createAudioPlayer({ uri: vocalsUri }, { updateInterval: 250 });
        vPlayer.loop = true;
        vPlayer.volume = isVocalsMuted ? 0 : vocalsVolume;
        (vPlayer as any).addListener('playbackStatusUpdate', (status: any) => {
          if (status.isLoaded && isMounted) {
            setPlaybackPosition((status.currentTime || 0) * 1000);
            if (status.duration) setPlaybackDuration(status.duration * 1000);
          }
        });
        vocalsPlayerRef.current = vPlayer;

        // Load Instrumental Player
        const iPlayer = createAudioPlayer({ uri: instrumentalUri }, { updateInterval: 250 });
        iPlayer.loop = true;
        iPlayer.volume = isInstrumentalMuted ? 0 : instrumentalVolume;
        instrumentalPlayerRef.current = iPlayer;

        if (isMounted) setAudioLoaded(true);
      } catch (err) {
        console.warn('Audio stem loading error:', err);
      }
    }

    loadAudioStems();

    return () => {
      isMounted = false;
      if (vocalsPlayerRef.current) {
        vocalsPlayerRef.current.pause();
        vocalsPlayerRef.current.remove();
        vocalsPlayerRef.current = null;
      }
      if (instrumentalPlayerRef.current) {
        instrumentalPlayerRef.current.pause();
        instrumentalPlayerRef.current.remove();
        instrumentalPlayerRef.current = null;
      }
    };
  }, [track.status, track.vocals_path, track.instrumental_path, track.full_audio_path]);

  // Update volumes dynamically
  useEffect(() => {
    const effectiveVocalsVol = isVocalsMuted ? 0 : isVocalsSolo ? 1.0 : vocalsVolume;
    const effectiveInstVol = isInstrumentalMuted ? 0 : isInstrumentalSolo ? 1.0 : instrumentalVolume;

    if (vocalsPlayerRef.current) vocalsPlayerRef.current.volume = effectiveVocalsVol;
    if (instrumentalPlayerRef.current) instrumentalPlayerRef.current.volume = effectiveInstVol;
  }, [vocalsVolume, instrumentalVolume, isVocalsMuted, isInstrumentalMuted, isVocalsSolo, isInstrumentalSolo]);

  const toggleMasterPlayback = async () => {
    if (!audioLoaded || !vocalsPlayerRef.current || !instrumentalPlayerRef.current) return;

    if (isPlaying) {
      vocalsPlayerRef.current.pause();
      instrumentalPlayerRef.current.pause();
      setIsPlaying(false);
    } else {
      vocalsPlayerRef.current.play();
      instrumentalPlayerRef.current.play();
      setIsPlaying(true);
    }
  };

  const restartPlayback = async () => {
    if (!vocalsPlayerRef.current || !instrumentalPlayerRef.current) return;
    await Promise.all([
      vocalsPlayerRef.current.seekTo(0),
      instrumentalPlayerRef.current.seekTo(0),
    ]);
    if (isPlaying) {
      vocalsPlayerRef.current.play();
      instrumentalPlayerRef.current.play();
    }
  };

  const currentSeconds = Math.floor(playbackPosition / 1000);
  const totalSeconds = Math.floor(playbackDuration / 1000) || 30;
  const progressPercent = playbackDuration > 0 ? (playbackPosition / playbackDuration) * 100 : 0;

  return (
    <View style={styles.container}>
      {/* Realtime Production Status Banner */}
      <View
        style={[
          styles.statusBanner,
          track.status === 'ready' && styles.statusBannerReady,
          track.status === 'separating' && styles.statusBannerSeparating,
          track.status === 'generating' && styles.statusBannerGenerating,
        ]}
      >
        {track.status === 'generating' && (
          <>
            <ActivityIndicator size="small" color="#F59E0B" style={{ marginRight: 8 }} />
            <Text style={styles.statusBannerText}>Generating Suno v5.5 Soundtrack...</Text>
          </>
        )}
        {track.status === 'separating' && (
          <>
            <Zap size={16} color="#06B6D4" style={{ marginRight: 8 }} />
            <Text style={[styles.statusBannerText, { color: '#06B6D4' }]}>
              Demucs GPU Stem Separation (htdemucs active)...
            </Text>
          </>
        )}
        {track.status === 'ready' && (
          <>
            <CheckCircle2 size={16} color="#10B981" style={{ marginRight: 8 }} />
            <Text style={[styles.statusBannerText, { color: '#10B981' }]}>
              Multi-Track Stems Ready (Demucs 320kbps)
            </Text>
          </>
        )}
      </View>

      {/* Track Title & Tags */}
      <View style={styles.trackInfo}>
        <Text style={styles.trackTitle}>{track.title || 'Suno v5.5 Track'}</Text>
        <Text style={styles.trackPrompt} numberOfLines={2}>
          "{track.prompt}"
        </Text>
      </View>

      {/* Waveform Scrubber Bar */}
      <View style={styles.waveformContainer}>
        <View style={styles.progressBarBg}>
          <View style={[styles.progressBarFill, { width: `${progressPercent}%` }]} />
        </View>
        <View style={styles.timeRow}>
          <Text style={styles.timeText}>
            0:{currentSeconds < 10 ? `0${currentSeconds}` : currentSeconds}
          </Text>
          <Text style={styles.timeText}>
            0:{totalSeconds < 10 ? `0${totalSeconds}` : totalSeconds}
          </Text>
        </View>
      </View>

      {/* Channel Strip 1: Vocals Stem */}
      <View style={[styles.channelStrip, isVocalsMuted && styles.channelMuted]}>
        <View style={styles.channelHeader}>
          <View style={styles.channelBadge}>
            <Mic size={14} color="#EC4899" />
            <Text style={styles.channelName}>Vocals Stem (Acapella)</Text>
          </View>
          <View style={styles.channelControls}>
            <TouchableOpacity
              style={[styles.miniBtn, isVocalsSolo && styles.soloActive]}
              onPress={toggleVocalsSolo}
            >
              <Text style={[styles.miniBtnText, isVocalsSolo && styles.miniBtnTextActive]}>S</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.miniBtn, isVocalsMuted && styles.muteActive]}
              onPress={toggleVocalsMute}
            >
              <Text style={[styles.miniBtnText, isVocalsMuted && styles.miniBtnTextActive]}>M</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Volume Fader */}
        <View style={styles.faderRow}>
          <VolumeX size={14} color={THEME.colors.textDim} />
          <View style={styles.faderTrack}>
            <View
              style={[
                styles.faderFill,
                { width: `${(isVocalsMuted ? 0 : vocalsVolume) * 100}%`, backgroundColor: '#EC4899' },
              ]}
            />
          </View>
          <Volume2 size={14} color="#EC4899" />
          <Text style={styles.volumePercentText}>
            {isVocalsMuted ? 'Muted' : `${Math.round(vocalsVolume * 100)}%`}
          </Text>
        </View>
      </View>

      {/* Channel Strip 2: Instrumental Stem */}
      <View style={[styles.channelStrip, isInstrumentalMuted && styles.channelMuted]}>
        <View style={styles.channelHeader}>
          <View style={styles.channelBadge}>
            <Disc size={14} color="#8B5CF6" />
            <Text style={styles.channelName}>Instrumental Stem (Beat)</Text>
          </View>
          <View style={styles.channelControls}>
            <TouchableOpacity
              style={[styles.miniBtn, isInstrumentalSolo && styles.soloActive]}
              onPress={toggleInstrumentalSolo}
            >
              <Text style={[styles.miniBtnText, isInstrumentalSolo && styles.miniBtnTextActive]}>S</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.miniBtn, isInstrumentalMuted && styles.muteActive]}
              onPress={toggleInstrumentalMute}
            >
              <Text style={[styles.miniBtnText, isInstrumentalMuted && styles.miniBtnTextActive]}>M</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Volume Fader */}
        <View style={styles.faderRow}>
          <VolumeX size={14} color={THEME.colors.textDim} />
          <View style={styles.faderTrack}>
            <View
              style={[
                styles.faderFill,
                { width: `${(isInstrumentalMuted ? 0 : instrumentalVolume) * 100}%`, backgroundColor: '#8B5CF6' },
              ]}
            />
          </View>
          <Volume2 size={14} color="#8B5CF6" />
          <Text style={styles.volumePercentText}>
            {isInstrumentalMuted ? 'Muted' : `${Math.round(instrumentalVolume * 100)}%`}
          </Text>
        </View>
      </View>

      {/* Master Controls */}
      <View style={styles.masterControlRow}>
        <TouchableOpacity style={styles.restartBtn} onPress={restartPlayback} activeOpacity={0.8}>
          <RotateCcw size={16} color={THEME.colors.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.playBtn}
          onPress={toggleMasterPlayback}
          activeOpacity={0.8}
          disabled={!audioLoaded}
        >
          {isPlaying ? (
            <Pause size={20} color="#FFF" fill="#FFF" />
          ) : (
            <Play size={20} color="#FFF" fill="#FFF" style={{ marginLeft: 2 }} />
          )}
        </TouchableOpacity>

        <View style={styles.stemBadge}>
          <Sliders size={14} color="#F59E0B" />
          <Text style={styles.stemBadgeText}>2-Stem Mix</Text>
        </View>
      </View>

      {/* Proceed Action CTA */}
      {onProceedToVideo && (
        <TouchableOpacity
          style={styles.proceedBtn}
          onPress={onProceedToVideo}
          activeOpacity={0.8}
          disabled={track.status !== 'ready' && !track.full_audio_path}
        >
          <Sparkles size={16} color="#FFF" style={{ marginRight: 8 }} />
          <Text style={styles.proceedBtnText}>Use Audio Stems for 30s Video</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 16,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.md,
    marginBottom: 14,
    borderWidth: 1,
  },
  statusBannerGenerating: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  statusBannerSeparating: {
    backgroundColor: 'rgba(6, 182, 212, 0.12)',
    borderColor: 'rgba(6, 182, 212, 0.3)',
  },
  statusBannerReady: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  statusBannerText: {
    color: '#F59E0B',
    fontSize: 12,
    fontWeight: '700',
  },
  trackInfo: {
    marginBottom: 14,
  },
  trackTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 4,
  },
  trackPrompt: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },
  waveformContainer: {
    marginBottom: 16,
  },
  progressBarBg: {
    height: 6,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 4,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: THEME.colors.primary,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  timeText: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontFamily: 'monospace',
  },
  channelStrip: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  channelMuted: {
    opacity: 0.5,
  },
  channelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  channelBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  channelName: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
    marginLeft: 6,
  },
  channelControls: {
    flexDirection: 'row',
  },
  miniBtn: {
    width: 24,
    height: 24,
    borderRadius: 4,
    backgroundColor: THEME.colors.surfaceHighlight,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  soloActive: {
    backgroundColor: '#F59E0B',
    borderColor: '#F59E0B',
  },
  muteActive: {
    backgroundColor: '#EF4444',
    borderColor: '#EF4444',
  },
  miniBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '800',
  },
  miniBtnTextActive: {
    color: '#000',
  },
  faderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  faderTrack: {
    flex: 1,
    height: 8,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderRadius: 4,
    marginHorizontal: 8,
    overflow: 'hidden',
  },
  faderFill: {
    height: '100%',
  },
  volumePercentText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
    width: 44,
    textAlign: 'right',
  },
  masterControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    marginBottom: 12,
  },
  restartBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: THEME.colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: THEME.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  stemBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: THEME.radius.full,
  },
  stemBadgeText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '700',
    marginLeft: 4,
  },
  proceedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#10B981',
    borderRadius: THEME.radius.md,
    paddingVertical: 14,
    marginTop: 4,
  },
  proceedBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
