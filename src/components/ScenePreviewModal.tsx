// ScenePreviewModal Component: Plays a scene cut video with optional synchronized audio
import React, { useState, useEffect } from "react";
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Pressable,
  StyleSheet,
} from "react-native";
import { Play, X, Download, CheckCircle2, Flag } from "lucide-react-native";
import { ReportContentModal } from "./ReportContentModal";
import { ReportTarget } from "../services/reporting";
import { useVideoPlayer, VideoView } from "expo-video";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { THEME } from "../constants/theme";
import { promptAndSaveVideo } from "../services/sharing";
import { ActivityIndicator, Alert } from "react-native";
import type { ProjectType } from "../types";

interface ScenePreviewModalProps {
  videoUrl: string;
  shot1VideoUrl?: string | null;
  shot2VideoUrl?: string | null;
  audioUrl?: string | null;
  title: string;
  prompt?: string | null;
  watermarked?: boolean;
  canSave?: boolean;
  isFinalStitch?: boolean;
  showSaveButton?: boolean;
  roomId?: string;
  movieId?: string;
  projectType?: ProjectType;
  clipUrls?: string[];
  onClose: () => void;
  reportTarget?: ReportTarget;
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
  isFinalStitch = false,
  showSaveButton = canSave,
  roomId,
  movieId,
  projectType,
  clipUrls,
  onClose,
  reportTarget,
}) => {
  const [isReporting, setIsReporting] = useState(false);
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

  const handleDownloadVideo = (exportAction: "save" | "share") => {
    const targetUrl = activeVideoUrl;
    if (
      !targetUrl ||
      targetUrl === "master_stitched_playlist" ||
      (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))
    ) {
      Alert.alert(
        "Download Unavailable",
        "No playable video URL is available to download.",
      );
      return;
    }

    promptAndSaveVideo({
      videoUrl: targetUrl,
      watermarkedUrl: watermarked ? targetUrl : null,
      title,
      roomId,
      movieId,
      projectType,
      clipUrls: isFinalStitch ? clipUrls : [targetUrl],
      audioUrl,
      isWatermarked: watermarked,
      exportAction,
      isFinalStitch,
      onPaywallRequired: handleClose,
      onStartSaving: () => setIsSaving(true),
      onFinishSaving: () => setIsSaving(false),
      onSuccess: () => {
        if (exportAction === "share") return;
        setSavedSuccess(true);
        setTimeout(() => setSavedSuccess(false), 3000);
      },
    });
  };

  const handleExportVideo = () => {
    Alert.alert("Export Video", "Would you like to share or save this video?", [
      { text: "Cancel", style: "cancel" },
      { text: "Share", onPress: () => handleDownloadVideo("share") },
      { text: "Save", onPress: () => handleDownloadVideo("save") },
    ]);
  };

  if (isReporting && reportTarget) {
    return <ReportContentModal target={reportTarget} onClose={handleClose} />;
  }

  return (
    <Modal
      visible={true}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <View style={previewStyles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
          accessibilityLabel="Close video preview"
        />
        <View style={previewStyles.modalCard}>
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
                    isFinalStitch && {
                      backgroundColor: "rgba(16, 185, 129, 0.15)",
                    },
                  ]}
                >
                  <Play
                    size={12}
                    color={isFinalStitch ? "#10B981" : "#8B5CF6"}
                    fill={isFinalStitch ? "#10B981" : "#8B5CF6"}
                  />
                  <Text
                    style={[
                      previewStyles.badgeText,
                      isFinalStitch && { color: "#10B981" },
                    ]}
                  >
                    {isFinalStitch ? "MASTER CUT" : "5-SECOND SCENE CUT"}
                  </Text>
                </View>
                {canSave && showSaveButton && (
                  <TouchableOpacity
                    onPress={handleExportVideo}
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
                      {isSaving ? "Exporting..." : savedSuccess ? "Saved" : "Export"}
                    </Text>
                  </TouchableOpacity>
                )}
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

            {reportTarget && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Report this video"
              onPress={() => { player.pause(); audioPlayer?.pause(); setIsReporting(true); }}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12 }}>
              <Flag size={16} color="#F87171" /><Text style={{ color: "#F87171", fontWeight: "700" }}>Report video</Text>
            </TouchableOpacity>}

            <View style={previewStyles.videoContainer}>
              <VideoView
                player={player}
                style={previewStyles.video}
                contentFit="contain"
                nativeControls={true}
              />
            </View>

            {prompt?.trim() ? (
              <View style={previewStyles.promptContainer}>
                <Text style={previewStyles.promptLabel}>PROMPT</Text>
                <ScrollView
                  style={[
                    previewStyles.promptScroll,
                    isFinalStitch && previewStyles.masterCutPromptScroll,
                  ]}
                  nestedScrollEnabled
                  showsVerticalScrollIndicator
                  persistentScrollbar
                  bounces={false}
                >
                  <Text style={previewStyles.promptText}>{prompt.trim()}</Text>
                </ScrollView>
              </View>
            ) : null}

          </ScrollView>
        </View>
      </View>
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
  promptContainer: {
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surfaceSubtle,
    padding: 12,
    marginTop: 2,
  },
  promptScroll: { maxHeight: 180, flexGrow: 0 },
  masterCutPromptScroll: { height: 180 },
  promptLabel: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  promptText: {
    color: THEME.colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
});
