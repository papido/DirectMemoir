// ScenePreviewModal Component: Plays 10-second scene cut video with optional synchronized audio & prompt script
import React, { useState, useEffect } from "react";
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from "react-native";
import {
  Play,
  X,
  FileText,
  Download,
  CheckCircle2,
} from "lucide-react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { THEME } from "../constants/theme";
import { requestStitchedVideo, saveVideoToDevice } from "../services/sharing";
import { ActivityIndicator, Alert } from "react-native";

interface ScenePreviewModalProps {
  videoUrl: string;
  shot1VideoUrl?: string | null;
  shot2VideoUrl?: string | null;
  audioUrl?: string | null;
  title: string;
  prompt?: string | null;
  watermarked?: boolean;
  canSave?: boolean;
  roomId?: string;
  movieId?: string;
  clipUrls?: string[];
  onClose: () => void;
}

export const ScenePreviewModal: React.FC<ScenePreviewModalProps> = ({
  videoUrl,
  shot1VideoUrl,
  shot2VideoUrl,
  audioUrl,
  title,
  prompt,
  watermarked = false,
  canSave = false,
  roomId,
  movieId,
  clipUrls,
  onClose,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [audioPlayer, setAudioPlayer] = useState<any | null>(null);
  const activeVideoUrl = videoUrl || shot1VideoUrl || shot2VideoUrl || "";

  const player = useVideoPlayer(activeVideoUrl, (p) => {
    p.loop = true;
    p.muted = false;
    p.play();
  });

  useEffect(() => {
    let isCancelled = false;
    if (player && activeVideoUrl) {
      const updateSource = async () => {
        try {
          if (typeof (player as any).replaceAsync === "function") {
            await (player as any).replaceAsync(activeVideoUrl);
          } else if (typeof (player as any).replace === "function") {
            (player as any).replace(activeVideoUrl);
          }
          if (!isCancelled) {
            player.play();
          }
        } catch (err) {
          console.warn("Video player replaceAsync error:", err);
        }
      };
      updateSource();
    }
    return () => {
      isCancelled = true;
    };
  }, [player, activeVideoUrl]);

  useEffect(() => {
    let sPlayer: any = null;

    const playAudioSegment = async () => {
      // Only play secondary audio if a valid URL exists and is not a blocked Pixabay link
      if (
        !audioUrl ||
        audioUrl.includes("pixabay.com") ||
        audioUrl === videoUrl
      )
        return;
      try {
        await setAudioModeAsync({
          playsInSilentMode: true,
        });
        sPlayer = createAudioPlayer({ uri: audioUrl });
        sPlayer.loop = true;
        sPlayer.play();
        setAudioPlayer(sPlayer);
      } catch (err) {
        console.warn("Preview audio segment load error:", err);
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

  const handleDownloadVideo = async () => {
    const targetUrl = activeVideoUrl;
    if (
      !targetUrl ||
      targetUrl === "master_stitched_playlist" ||
      (!targetUrl.startsWith("http://") &&
        !targetUrl.startsWith("https://"))
    ) {
      Alert.alert(
        "Download Unavailable",
        "No playable video URL is available to download.",
      );
      return;
    }

    setIsSaving(true);
    try {
      let saveUrl = targetUrl;
      const needsCleanMaster =
        canSave &&
        (watermarked ||
          targetUrl.includes("_watermarked") ||
          targetUrl === "master_stitched_playlist");

      if (needsCleanMaster) {
        const sourceClips = (clipUrls || []).filter(Boolean);
        if (sourceClips.length === 0) {
          Alert.alert(
            "Clean Video Unavailable",
            "The clean master video could not be prepared because its scene clips are unavailable.",
          );
          return;
        }

        const cleanMasterUrl = await requestStitchedVideo({
          clipUrls: sourceClips,
          audioUrl,
          roomId,
          movieId,
          isWatermarked: false,
        });
        if (!cleanMasterUrl) {
          Alert.alert(
            "Save Failed",
            "Could not prepare a clean copy of this master video. Please try again.",
          );
          return;
        }
        saveUrl = cleanMasterUrl;
      }

      const result = await saveVideoToDevice(
        saveUrl,
        title || "DirectMemoir_Video",
      );
      if (!result.success) {
        Alert.alert("Save Failed", result.error || "Could not save the video.");
        return;
      }

      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
      Alert.alert("Video Saved", "Saved to your photo library without the app watermark.");
    } catch (err: any) {
      Alert.alert("Save Failed", err?.message || "Could not save the video.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      visible={true}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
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
              <View style={previewStyles.headerBrandGroup}>
                <View
                  style={[
                    previewStyles.badgePill,
                    canSave && {
                      backgroundColor: "rgba(16, 185, 129, 0.15)",
                    },
                  ]}
                >
                  <Play
                    size={12}
                    color={canSave ? "#10B981" : "#8B5CF6"}
                    fill={canSave ? "#10B981" : "#8B5CF6"}
                  />
                  <Text
                    style={[
                      previewStyles.badgeText,
                      canSave && { color: "#10B981" },
                    ]}
                  >
                    {canSave ? "MASTER CUT" : "10-SECOND SCENE CUT"}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={handleDownloadVideo}
                  style={[
                    previewStyles.downloadBtn,
                    savedSuccess && previewStyles.downloadBtnSuccess,
                  ]}
                  activeOpacity={0.8}
                  disabled={isSaving}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  {isSaving ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : savedSuccess ? (
                    <CheckCircle2 size={15} color="#10B981" />
                  ) : (
                    <Download size={15} color="#FFF" />
                  )}
                  <Text
                    style={[
                      previewStyles.downloadBtnText,
                      savedSuccess && { color: "#10B981" },
                    ]}
                  >
                    {isSaving ? "Saving..." : savedSuccess ? "Saved" : "Save"}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={previewStyles.headerRightActions}>
                <TouchableOpacity
                  onPress={handleClose}
                  style={previewStyles.closeBtn}
                  activeOpacity={0.8}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <X size={20} color="#FFF" />
                </TouchableOpacity>
              </View>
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
                  <Text style={previewStyles.promptHeaderTitle}>
                    SCENE PROMPT / SCREENPLAY
                  </Text>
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
    backgroundColor: "rgba(0, 0, 0, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  modalCard: {
    width: "100%",
    maxWidth: 420,
    maxHeight: "92%",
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
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  headerBrandGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  badgePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
  },
  badgeText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  headerRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  downloadBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(16, 185, 129, 0.2)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.4)",
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderRadius: 6,
  },
  downloadBtnSuccess: {
    backgroundColor: "rgba(16, 185, 129, 0.35)",
    borderColor: "#10B981",
  },
  downloadBtnText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  closeBtn: {},
  modalTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 8,
  },
  videoContainer: {
    width: "100%",
    height: 220,
    borderRadius: THEME.radius.md,
    overflow: "hidden",
    backgroundColor: "#000",
    marginBottom: 12,
  },
  video: {
    width: "100%",
    height: "100%",
  },
  promptSection: {
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    padding: 12,
  },
  promptHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 8,
  },
  promptHeaderTitle: {
    color: "#F59E0B",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  promptText: {
    color: THEME.colors.text,
    fontSize: 12.5,
    lineHeight: 18.5,
  },
});
