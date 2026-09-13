// ScenePreviewModal Component: Plays 10-second scene cut video with optional synchronized audio & prompt script
import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { Play, X, FileText } from 'lucide-react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { THEME } from '../constants/theme';

interface ScenePreviewModalProps {
  videoUrl: string;
  shot1VideoUrl?: string | null;
  shot2VideoUrl?: string | null;
  audioUrl?: string | null;
  title: string;
  prompt?: string | null;
  onClose: () => void;
}

export const ScenePreviewModal: React.FC<ScenePreviewModalProps> = ({
  videoUrl,
  shot1VideoUrl,
  shot2VideoUrl,
  audioUrl,
  title,
  prompt,
  onClose,
}) => {
  const [audioPlayer, setAudioPlayer] = useState<any | null>(null);
  const activeVideoUrl = videoUrl || shot1VideoUrl || shot2VideoUrl || '';

  const player = useVideoPlayer(activeVideoUrl, (p) => {
    p.loop = true;
    p.muted = false;
    p.play();
  });

  useEffect(() => {
    if (player && activeVideoUrl) {
      try {
        if (typeof (player as any).replace === 'function') {
          (player as any).replace(activeVideoUrl);
        }
        player.play();
      } catch (err) {
        console.warn('Video player play error:', err);
      }
    }
  }, [player, activeVideoUrl]);

  useEffect(() => {
    let sPlayer: any = null;

    const playAudioSegment = async () => {
      // Only play secondary audio if a valid URL exists and is not a blocked Pixabay link
      if (!audioUrl || audioUrl.includes('pixabay.com') || audioUrl === videoUrl) return;
      try {
        await setAudioModeAsync({
          playsInSilentMode: true,
        });
        sPlayer = createAudioPlayer({ uri: audioUrl });
        sPlayer.loop = true;
        sPlayer.play();
        setAudioPlayer(sPlayer);
      } catch (err) {
        console.warn('Preview audio segment load error:', err);
      }
    };

    playAudioSegment();

    return () => {
      if (sPlayer) {
        try {
          sPlayer.pause();
          sPlayer.remove();
        } catch {}
      }
    };
  }, [audioUrl, videoUrl]);

  const handleClose = () => {
    if (audioPlayer) {
      audioPlayer.pause();
      audioPlayer.remove();
    }
    onClose();
  };

  const hasPrompt = Boolean(prompt && prompt.trim());

  return (
    <Modal visible={true} transparent animationType="fade" onRequestClose={handleClose}>
      <TouchableOpacity
        style={previewStyles.overlay}
        activeOpacity={1}
        onPress={handleClose}
      >
        <TouchableOpacity
          style={previewStyles.modalCard}
          activeOpacity={1}
          onPress={(e) => e.stopPropagation()}
        >
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={previewStyles.modalScrollContent}
            bounces={false}
          >
            <View style={previewStyles.modalHeader}>
              <View style={previewStyles.badgePill}>
                <Play size={12} color="#8B5CF6" fill="#8B5CF6" />
                <Text style={previewStyles.badgeText}>
                  10-SECOND SCENE CUT
                </Text>
              </View>
              <TouchableOpacity
                onPress={handleClose}
                style={previewStyles.closeBtn}
                activeOpacity={0.8}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <X size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <Text style={previewStyles.modalTitle}>{title}</Text>

            <View style={previewStyles.videoContainer}>
              <VideoView
                player={player}
                style={previewStyles.video}
                contentFit="cover"
                nativeControls={true}
              />
            </View>

            {/* Prompt / Screenplay Section Below Video */}
            {hasPrompt && (
              <View style={previewStyles.promptSection}>
                <View style={previewStyles.promptHeaderRow}>
                  <FileText size={13} color="#F59E0B" />
                  <Text style={previewStyles.promptHeaderTitle}>SCENE PROMPT / SCREENPLAY</Text>
                </View>
                <Text style={previewStyles.promptText} selectable={true}>
                  {prompt?.trim()}
                </Text>
              </View>
            )}
          </ScrollView>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
};

const previewStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '92%',
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  modalScrollContent: {
    paddingBottom: 4,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
  },
  badgeText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  closeBtn: {
    padding: 4,
  },
  modalTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 8,
  },
  videoContainer: {
    width: '100%',
    height: 220,
    borderRadius: THEME.radius.md,
    overflow: 'hidden',
    backgroundColor: '#000',
    marginBottom: 12,
  },
  video: {
    width: '100%',
    height: '100%',
  },
  promptSection: {
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    padding: 12,
  },
  promptHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  promptHeaderTitle: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  promptText: {
    color: THEME.colors.text,
    fontSize: 12.5,
    lineHeight: 18.5,
  },
});

