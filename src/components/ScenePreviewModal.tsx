// ScenePreviewModal Component: Plays 10-second scene cut video with optional synchronized audio
import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { Play, X } from 'lucide-react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { THEME } from '../constants/theme';

interface ScenePreviewModalProps {
  videoUrl: string;
  audioUrl?: string | null;
  title: string;
  onClose: () => void;
}

export const ScenePreviewModal: React.FC<ScenePreviewModalProps> = ({
  videoUrl,
  audioUrl,
  title,
  onClose,
}) => {
  const [audioPlayer, setAudioPlayer] = useState<any | null>(null);

  const player = useVideoPlayer(videoUrl, (p) => {
    p.loop = true;
    p.muted = false;
    p.play();
  });

  useEffect(() => {
    let sPlayer: any = null;

    const playAudioSegment = async () => {
      if (!audioUrl) return;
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
        sPlayer.pause();
        sPlayer.remove();
      }
    };
  }, [audioUrl]);

  const handleClose = () => {
    if (audioPlayer) {
      audioPlayer.pause();
      audioPlayer.remove();
    }
    onClose();
  };

  return (
    <Modal visible={true} transparent animationType="fade" onRequestClose={handleClose}>
      <View style={previewStyles.overlay}>
        <View style={previewStyles.modalCard}>
          <View style={previewStyles.modalHeader}>
            <View style={previewStyles.badgePill}>
              <Play size={12} color="#8B5CF6" fill="#8B5CF6" />
              <Text style={previewStyles.badgeText}>10-SECOND SCENE CUT</Text>
            </View>
            <TouchableOpacity
              onPress={handleClose}
              style={previewStyles.closeBtn}
              activeOpacity={0.8}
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

          <TouchableOpacity
            style={previewStyles.dismissBtn}
            onPress={handleClose}
            activeOpacity={0.8}
          >
            <Text style={previewStyles.dismissBtnText}>Close Preview</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const previewStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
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
    marginBottom: 12,
  },
  videoContainer: {
    width: '100%',
    height: 220,
    borderRadius: THEME.radius.md,
    overflow: 'hidden',
    backgroundColor: '#000',
    marginBottom: 14,
  },
  video: {
    width: '100%',
    height: '100%',
  },
  dismissBtn: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingVertical: 10,
    borderRadius: THEME.radius.md,
    alignItems: 'center',
  },
  dismissBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
});
