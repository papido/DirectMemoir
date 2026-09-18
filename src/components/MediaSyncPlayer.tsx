// MediaSyncPlayer: Synchronized 30-second Video, Audio Soundtrack, and Lyric Subtitles
import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Play, Pause, Volume2, VolumeX, RotateCcw } from 'lucide-react-native';
import { StoryTurn } from '../types';
import { THEME } from '../constants/theme';
import { WatermarkOverlay } from './WatermarkOverlay';

interface MediaSyncPlayerProps {
  videoUrl: string;
  songUrl?: string | null;
  turns: StoryTurn[];
  title: string;
  genre: string;
  watermarked?: boolean;
}

export const MediaSyncPlayer: React.FC<MediaSyncPlayerProps> = ({
  videoUrl,
  turns,
  genre,
  watermarked = false,
}) => {
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTimeSeconds, setCurrentTimeSeconds] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState(30);
  const [isLoading, setIsLoading] = useState(true);

  // Initialize modern expo-video player
  const player = useVideoPlayer(videoUrl, (p) => {
    p.loop = true;
    p.muted = false;
    p.play();
  });

  useEffect(() => {
    if (!player) return;

    // Check initial status if already ready
    if (player.status === 'readyToPlay') {
      setIsLoading(false);
      if (player.duration) {
        setDurationSeconds(player.duration);
      }
    }

    const statusSubscription = player.addListener('statusChange', (payload) => {
      setIsPlaying(player.playing);
      setIsMuted(player.muted);
      if (payload.status === 'readyToPlay') {
        setIsLoading(false);
        if (player.duration) {
          setDurationSeconds(player.duration);
        }
      } else if (payload.status === 'loading') {
        setIsLoading(true);
      } else if (payload.status === 'error' || payload.status === 'idle') {
        setIsLoading(false);
      }
    });

    const playingSubscription = player.addListener('playingChange', (payload) => {
      setIsPlaying(payload.isPlaying);
      if (payload.isPlaying) {
        setIsLoading(false);
      }
    });

    // Fallback timer so spinner never gets permanently stuck on web or slow networks
    const safetyTimeout = setTimeout(() => {
      setIsLoading(false);
    }, 2500);

    const timeInterval = setInterval(() => {
      if (player) {
        if (player.currentTime > 0) {
          setIsLoading(false);
        }
        setCurrentTimeSeconds(Math.floor(player.currentTime));
      }
    }, 250);

    return () => {
      statusSubscription.remove();
      playingSubscription.remove();
      clearTimeout(safetyTimeout);
      clearInterval(timeInterval);
    };
  }, [player]);

  const togglePlay = () => {
    if (!player) return;
    if (player.playing) {
      player.pause();
      setIsPlaying(false);
    } else {
      player.play();
      setIsPlaying(true);
    }
  };

  const toggleMute = () => {
    if (!player) return;
    player.muted = !player.muted;
    setIsMuted(player.muted);
  };

  const restartPlayback = () => {
    if (!player) return;
    player.currentTime = 0;
    player.play();
    setIsPlaying(true);
  };

  // Determine active lyric based on timestamp (10s intervals per scene)
  const maxSceneIdx = Math.max(0, turns.length - 1);
  const currentSceneIndex = Math.min(maxSceneIdx, Math.floor(currentTimeSeconds / 10));
  const activeLyric = turns[currentSceneIndex]?.generated_lyrics || turns[currentSceneIndex]?.scene_text || '';

  const progressPercent = durationSeconds > 0 ? (currentTimeSeconds / durationSeconds) * 100 : 0;

  return (
    <View style={styles.container}>
      {/* Video Viewport */}
      <View style={styles.videoContainer}>
        <VideoView
          player={player}
          style={styles.video}
          contentFit="cover"
          nativeControls={false}
        />

        {/* Watermark Overlay for free/unpaid preview renders */}
        <WatermarkOverlay watermarked={watermarked} />

        {isLoading && (
          <View style={styles.loaderOverlay}>
            <ActivityIndicator size="large" color={THEME.colors.primary} />
            <Text style={styles.loaderText}>Loading Cinema Cut...</Text>
          </View>
        )}

        {/* Scene Indicator Badge */}
        <View style={styles.sceneBadge}>
          <Text style={styles.sceneBadgeText}>
            Scene {currentSceneIndex + 1}/3 • {genre}
          </Text>
        </View>

        {/* Dynamic Lyric Subtitle Overlay */}
        {activeLyric ? (
          <View style={styles.subtitleBox}>
            <Text style={styles.subtitleText}>"{activeLyric}"</Text>
          </View>
        ) : null}

        {/* Floating Controls Overlay */}
        <TouchableOpacity
          activeOpacity={1}
          onPress={togglePlay}
          style={styles.touchableOverlay}
        >
          {!isPlaying && (
            <View style={styles.centerPlayBtn}>
              <Play size={32} color="#FFF" fill="#FFF" />
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* Progress Bar */}
      <View style={styles.progressBarBg}>
        <View style={[styles.progressBarFill, { width: `${progressPercent}%` }]} />
      </View>

      {/* Control Bar */}
      <View style={styles.controlsRow}>
        <View style={styles.controlsLeft}>
          <TouchableOpacity onPress={togglePlay} style={styles.iconBtn}>
            {isPlaying ? <Pause size={18} color="#FFF" /> : <Play size={18} color="#FFF" fill="#FFF" />}
          </TouchableOpacity>
          <TouchableOpacity onPress={restartPlayback} style={styles.iconBtn}>
            <RotateCcw size={16} color={THEME.colors.textMuted} />
          </TouchableOpacity>
          <TouchableOpacity onPress={toggleMute} style={styles.iconBtn}>
            {isMuted ? <VolumeX size={18} color="#EF4444" /> : <Volume2 size={18} color="#FFF" />}
          </TouchableOpacity>
        </View>

        <View style={styles.timeWrap}>
          <Text style={styles.timeText}>
            0:{currentTimeSeconds < 10 ? `0${currentTimeSeconds}` : currentTimeSeconds} / 0:30
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#000',
    borderRadius: THEME.radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  videoContainer: {
    width: '100%',
    height: 240,
    backgroundColor: '#05070A',
    position: 'relative',
  },
  video: {
    width: '100%',
    height: '100%',
  },
  loaderOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(5, 7, 10, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loaderText: {
    color: '#FFF',
    fontSize: 12,
    marginTop: 8,
  },
  sceneBadge: {
    position: 'absolute',
    top: 12,
    left: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: THEME.radius.sm,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  sceneBadgeText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  subtitleBox: {
    position: 'absolute',
    bottom: 12,
    left: 16,
    right: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.4)',
  },
  subtitleText: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  touchableOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  centerPlayBtn: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(139, 92, 246, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  progressBarBg: {
    height: 4,
    backgroundColor: THEME.colors.surfaceHighlight,
    width: '100%',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: THEME.colors.primary,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: THEME.colors.surface,
  },
  controlsLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBtn: {
    padding: 6,
    marginRight: 8,
  },
  timeWrap: {
    paddingHorizontal: 8,
  },
  timeText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontFamily: 'monospace',
  },
});
