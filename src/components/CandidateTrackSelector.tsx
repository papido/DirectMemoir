// CandidateTrackSelector: Interactive Audition & Selection for Suno v5.5 Generated Tracks
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Image,
  ActivityIndicator,
} from 'react-native';
import { createAudioPlayer, AudioPlayer } from 'expo-audio';
import { Play, Pause, CheckCircle2, Music, Sparkles, Disc } from 'lucide-react-native';
import { CandidateTrack } from '../types';
import { THEME } from '../constants/theme';

interface CandidateTrackSelectorProps {
  candidates: CandidateTrack[];
  onSelectTrack: (index: number) => void;
  isLoading?: boolean;
}

export const CandidateTrackSelector: React.FC<CandidateTrackSelectorProps> = ({
  candidates,
  onSelectTrack,
  isLoading = false,
}) => {
  const [playingIndex, setPlayingIndex] = useState<number | null>(null);
  const playerRef = useRef<AudioPlayer | null>(null);

  useEffect(() => {
    return () => {
      if (playerRef.current) {
        playerRef.current.pause();
        playerRef.current.remove();
        playerRef.current = null;
      }
    };
  }, []);

  const handleTogglePlay = async (index: number, audioUrl: string) => {
    try {
      if (playingIndex === index) {
        playerRef.current?.pause();
        setPlayingIndex(null);
        return;
      }

      if (playerRef.current) {
        playerRef.current.pause();
        playerRef.current.remove();
        playerRef.current = null;
      }

      const player = createAudioPlayer({ uri: audioUrl });
      (player as any).addListener('playbackStatusUpdate', (status: any) => {
        if (status.isLoaded && status.didJustFinish) {
          setPlayingIndex(null);
        }
      });
      player.play();

      playerRef.current = player;
      setPlayingIndex(index);
    } catch (err) {
      console.warn('Audition playback error:', err);
    }
  };

  const handleSelect = async (index: number) => {
    if (playerRef.current) {
      playerRef.current.pause();
      setPlayingIndex(null);
    }
    onSelectTrack(index);
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Sparkles size={18} color="#F59E0B" />
        <Text style={styles.headerTitle}>Suno v5.5 Generated 2 Tracks</Text>
      </View>
      <Text style={styles.headerSubtitle}>
        Preview both variations and select your favorite track before video generation:
      </Text>

      {candidates.map((item, idx) => {
        const isPlaying = playingIndex === idx;

        return (
          <View key={item.id || idx} style={styles.candidateCard}>
            <Image
              source={{ uri: item.image_url || 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80' }}
              style={styles.coverImage}
            />

            <View style={styles.cardDetails}>
              <View style={styles.cardTop}>
                <View style={styles.tagBadge}>
                  <Text style={styles.tagText}>Track {idx + 1}</Text>
                </View>
                <Text style={styles.durationText}>{item.duration ? `${Math.round(item.duration)}s` : '30s'}</Text>
              </View>

              <Text style={styles.trackTitle} numberOfLines={1}>
                {item.title}
              </Text>

              {item.tags && item.tags.length > 0 && (
                <Text style={styles.trackTags} numberOfLines={1}>
                  {item.tags.join(' • ')}
                </Text>
              )}

              {/* Action Buttons */}
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={[styles.playBtn, isPlaying && styles.playBtnActive]}
                  onPress={() => handleTogglePlay(idx, item.audio_url)}
                  activeOpacity={0.8}
                >
                  {isPlaying ? (
                    <Pause size={14} color="#FFF" fill="#FFF" />
                  ) : (
                    <Play size={14} color="#FFF" fill="#FFF" style={{ marginLeft: 2 }} />
                  )}
                  <Text style={styles.playBtnText}>{isPlaying ? 'Pause' : 'Audition'}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.selectBtn}
                  onPress={() => handleSelect(idx)}
                  disabled={isLoading}
                  activeOpacity={0.8}
                >
                  {isLoading ? (
                    <ActivityIndicator size="small" color="#000" />
                  ) : (
                    <>
                      <CheckCircle2 size={14} color="#000" style={{ marginRight: 4 }} />
                      <Text style={styles.selectBtnText}>Select Track</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  headerTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
    marginLeft: 6,
  },
  headerSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 14,
  },
  candidateCard: {
    flexDirection: 'row',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  coverImage: {
    width: 80,
    height: 80,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.surfaceHighlight,
    marginRight: 12,
  },
  cardDetails: {
    flex: 1,
    justifyContent: 'space-between',
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tagBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
  },
  tagText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '800',
  },
  durationText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontFamily: 'monospace',
  },
  trackTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    marginTop: 2,
  },
  trackTags: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    marginTop: 1,
    marginBottom: 6,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  playBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.full,
    marginRight: 8,
  },
  playBtnActive: {
    backgroundColor: THEME.colors.primary,
  },
  playBtnText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
    marginLeft: 4,
  },
  selectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F59E0B',
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: THEME.radius.full,
  },
  selectBtnText: {
    color: '#000',
    fontSize: 11,
    fontWeight: '800',
  },
});
