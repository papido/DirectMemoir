// ScenePreviewModal Component: Plays 10-second scene cut video with optional synchronized audio & prompt script
import React, { useState, useEffect, useRef } from "react";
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
  ShieldCheck,
  Cloud,
} from "lucide-react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { THEME } from "../constants/theme";
import { WatermarkOverlay } from "./WatermarkOverlay";
import { saveVideoToDevice, promptAndSaveVideo } from "../services/sharing";
import { usePaywallStore } from "../stores/paywallStore";
import { useAuthStore } from "../stores/authStore";
import { ActivityIndicator, Alert } from "react-native";

interface ScenePreviewModalProps {
  videoUrl: string;
  watermarkedUrl?: string | null;
  playlistUrls?: string[];
  shot1VideoUrl?: string | null;
  shot2VideoUrl?: string | null;
  audioUrl?: string | null;
  title: string;
  prompt?: string | null;
  watermarked?: boolean;
  canSave?: boolean;
  roomId?: string;
  movieId?: string;
  onClose: () => void;
}

export const ScenePreviewModal: React.FC<ScenePreviewModalProps> = ({
  videoUrl,
  watermarkedUrl,
  playlistUrls,
  shot1VideoUrl,
  shot2VideoUrl,
  audioUrl,
  title,
  prompt,
  watermarked = false,
  canSave = false,
  roomId,
  movieId,
  onClose,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [audioPlayer, setAudioPlayer] = useState<any | null>(null);
  const [currentPlaylistIdx, setCurrentPlaylistIdx] = useState(0);
  const isTransitioningRef = useRef(false);

  const playlist =
    Array.isArray(playlistUrls) && playlistUrls.length > 0 ? playlistUrls : [];
  const hasPlaylist = playlist.length > 1;

  // Always reset playlist index to 0 when modal mounts or playlist changes
  useEffect(() => {
    setCurrentPlaylistIdx(0);
    isTransitioningRef.current = false;
  }, [videoUrl, playlistUrls]);

  useEffect(() => {
    isTransitioningRef.current = false;
  }, [currentPlaylistIdx]);

  const activeVideoUrl = hasPlaylist
    ? playlist[currentPlaylistIdx] || playlist[0] || ""
    : videoUrl || shot1VideoUrl || shot2VideoUrl || "";

  const player = useVideoPlayer(activeVideoUrl, (p) => {
    p.loop = !hasPlaylist;
    p.muted = false;
    p.play();
  });

  // Track playback status to automatically advance through scenes in the playlist
  useEffect(() => {
    if (!player || !hasPlaylist) return;

    let checkInterval: any = setInterval(() => {
      try {
        const duration = (player as any).duration || 0;
        const currentTime = (player as any).currentTime || 0;
        const isPlaying = (player as any).playing;

        // Match exact stitch trim windows: Scene 1 cuts at 9.0s, Scene 2 cuts at 8.0s, Scene 3 cuts at 10.0s
        const maxSceneCut =
          currentPlaylistIdx === 0
            ? 9.0
            : currentPlaylistIdx === 1
              ? 8.0
              : 10.0;
        const cutTime =
          duration > 0 ? Math.min(maxSceneCut, duration - 0.2) : maxSceneCut;
        if (currentTime >= cutTime && !isTransitioningRef.current) {
          isTransitioningRef.current = true;
          setCurrentPlaylistIdx((prev) => (prev + 1) % playlist.length);
        } else if (
          !isPlaying &&
          currentTime > 0 &&
          duration > 0 &&
          currentTime >= duration - 0.5 &&
          !isTransitioningRef.current
        ) {
          isTransitioningRef.current = true;
          setCurrentPlaylistIdx((prev) => (prev + 1) % playlist.length);
        }
      } catch {}
    }, 100);

    return () => clearInterval(checkInterval);
  }, [player, hasPlaylist, playlist.length]);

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
          // Scene 1: 0 - 9.0s, Scene 2: 1.8s - 8.0s, Scene 3: 1.8s - 10s
          const seekStart = currentPlaylistIdx >= 1 ? 1.8 : 0;
          if (seekStart > 0) {
            try {
              (player as any).currentTime = seekStart;
            } catch {}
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

  const handleDownloadVideo = () => {
    const targetUrl = activeVideoUrl;
    if (
      !targetUrl ||
      (!targetUrl.startsWith("http://") &&
        !targetUrl.startsWith("https://") &&
        targetUrl !== "master_stitched_playlist")
    ) {
      Alert.alert(
        "Download Unavailable",
        "No playable video URL is available to download.",
      );
      return;
    }

    const resolvedWatermarkedUrl =
      watermarkedUrl ||
      (watermarked ? targetUrl : null) ||
      (targetUrl.includes("_watermarked") ? targetUrl : null);

    promptAndSaveVideo({
      videoUrl: targetUrl,
      watermarkedUrl: resolvedWatermarkedUrl,
      title: title || "DirectMemoir_MasterCut",
      roomId,
      movieId,
      clipUrls: playlist && playlist.length > 0 ? playlist : [targetUrl],
      audioUrl,
      isWatermarked: watermarked,
      onStartSaving: () => setIsSaving(true),
      onFinishSaving: () => setIsSaving(false),
      onSuccess: () => {
        setSavedSuccess(true);
        setTimeout(() => setSavedSuccess(false), 3000);
      },
    });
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
              <View
                style={[
                  previewStyles.badgePill,
                  hasPlaylist && {
                    backgroundColor: "rgba(16, 185, 129, 0.15)",
                  },
                ]}
              >
                <Play
                  size={12}
                  color={hasPlaylist ? "#10B981" : "#8B5CF6"}
                  fill={hasPlaylist ? "#10B981" : "#8B5CF6"}
                />
                <Text
                  style={[
                    previewStyles.badgeText,
                    hasPlaylist && { color: "#10B981" },
                  ]}
                >
                  {hasPlaylist
                    ? `MASTER CUT • PLAYING SCENE ${currentPlaylistIdx + 1}/${playlist.length}`
                    : "10-SECOND SCENE CUT"}
                </Text>
              </View>

              <View style={previewStyles.headerRightActions}>
                {/* Download Button (Only visible on Master Cut, removed from Scene 1, 2, 3) */}
                {canSave && (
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
                )}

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
              {/* Watermark Overlay for free/unpaid preview renders */}
              <WatermarkOverlay watermarked={watermarked} />
            </View>

            {/* Watermark Option Info Banner (Only when saving is available on Master Cut) */}
            {canSave && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "rgba(255, 255, 255, 0.04)",
                  borderRadius: 10,
                  paddingVertical: 8,
                  paddingHorizontal: 12,
                  marginTop: 10,
                  borderWidth: 1,
                  borderColor: "rgba(255, 255, 255, 0.08)",
                  gap: 6,
                }}
              >
                <ShieldCheck size={14} color="#10B981" />
                <Text style={{ fontSize: 11, color: "#CBD5E1" }}>
                  Save:{" "}
                  <Text style={{ color: "#FFF", fontWeight: "600" }}>Free</Text>{" "}
                  (Watermarked) or{" "}
                  <Text style={{ color: "#F59E0B", fontWeight: "600" }}>
                    1 Credit
                  </Text>{" "}
                  (Clean)
                </Text>
              </View>
            )}

            {/* Interactive Scene Navigation Strip for Multi-Scene Master Cut */}
            {hasPlaylist && (
              <View style={previewStyles.playlistBar}>
                {playlist.map((_, pIdx) => {
                  const isActive = pIdx === currentPlaylistIdx;
                  return (
                    <TouchableOpacity
                      key={pIdx}
                      style={[
                        previewStyles.playlistSceneBtn,
                        isActive && previewStyles.playlistSceneBtnActive,
                      ]}
                      onPress={() => {
                        isTransitioningRef.current = false;
                        setCurrentPlaylistIdx(pIdx);
                      }}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          previewStyles.playlistSceneBtnText,
                          isActive && previewStyles.playlistSceneBtnTextActive,
                        ]}
                      >
                        {`Scene ${pIdx + 1} (${pIdx * 10}s-${(pIdx + 1) * 10}s)`}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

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
    paddingHorizontal: 10,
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
  closeBtn: {
    padding: 4,
  },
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
  playlistBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    marginBottom: 12,
  },
  playlistSceneBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: THEME.radius.sm,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
    alignItems: "center",
  },
  playlistSceneBtnActive: {
    backgroundColor: "rgba(16, 185, 129, 0.2)",
    borderColor: "#10B981",
  },
  playlistSceneBtnText: {
    color: "#9CA3AF",
    fontSize: 10,
    fontWeight: "600",
  },
  playlistSceneBtnTextActive: {
    color: "#10B981",
    fontWeight: "800",
  },
});
