import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import {
  Film,
  Play,
  RefreshCw,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react-native";
import { THEME } from "../constants/theme";
import { shareVideoFromUrl } from "../services/sharing";
import { sceneStorageLabel } from "../utils/videoExpiration";
import type { SoloScene } from "../types/solo";

interface SoloVideoCardProps {
  scene: SoloScene;
  active: boolean;
  expirationNow: number;
  onActivate: () => void;
  onDirectAgain: () => void;
  onDelete: () => Promise<void>;
}

export const SoloVideoCard: React.FC<SoloVideoCardProps> = ({
  scene,
  active,
  expirationNow,
  onActivate,
  onDirectAgain,
  onDelete,
}) => {
  const [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState(0);
  // Only the visible card loads a stream. Leaving Solo or opening the editor
  // removes its source, so hidden tabs and backgrounded apps cannot play audio.
  const player = useVideoPlayer(active ? scene.videoUrl : null, (video) => {
    video.loop = true;
    video.muted = true;
    video.timeUpdateEventInterval = 0.25;
  });

  useEffect(() => {
    setStatus(player.status);
    setProgress(0);
    const statusSubscription = player.addListener("statusChange", (event) =>
      setStatus(event.status),
    );
    const timeSubscription = player.addListener(
      "timeUpdate",
      ({ currentTime }) => {
        setProgress(
          player.duration > 0 ? Math.min(1, currentTime / player.duration) : 0,
        );
      },
    );
    return () => {
      statusSubscription.remove();
      timeSubscription.remove();
    };
  }, [player]);

  useEffect(() => {
    player.muted = muted;
    if (active && !paused) player.play();
    else player.pause();
  }, [active, paused, muted, player]);

  const confirmDelete = () => {
    Alert.alert(
      "Delete completed scene?",
      "This will permanently remove the scene and its video from Solo.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setIsDeleting(true);
            try {
              await onDelete();
            } catch (error) {
              Alert.alert(
                "Could not delete scene",
                error instanceof Error ? error.message : "Please try again.",
              );
            } finally {
              setIsDeleting(false);
            }
          },
        },
      ],
    );
  };

  return (
    <View style={styles.card}>
      <View style={styles.videoContainer}>
        {scene.videoUrl ? (
          <>
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              nativeControls={false}
              surfaceType="textureView"
            />
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => {
                if (!active) {
                  onActivate();
                  setPaused(false);
                  return;
                }
                setPaused((value) => !value);
              }}
              accessibilityRole="button"
              accessibilityLabel={
                !active || paused ? "Play scene video" : "Pause scene video"
              }
            >
              {(!active || paused) && status !== "error" && (
                <View style={styles.centerOverlay}>
                  <View style={styles.playCircle}>
                    <Play size={30} color="#FFF" fill="#FFF" />
                  </View>
                </View>
              )}
            </Pressable>
            {active && (status === "loading" || status === "idle") && (
              <View pointerEvents="none" style={styles.centerOverlay}>
                <ActivityIndicator color="#FFF" size="large" />
              </View>
            )}
            {status === "error" && (
              <View style={[styles.centerOverlay, styles.errorOverlay]}>
                <Text style={styles.errorText}>This video couldn't load.</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  style={styles.retryButton}
                  onPress={() => {
                    setStatus("loading");
                    void player
                      .replaceAsync(scene.videoUrl)
                      .then(() => {
                        if (active && !paused) player.play();
                      })
                      .catch(() => setStatus("error"));
                  }}
                >
                  <RefreshCw size={15} color="#FFF" />
                  <Text style={styles.retryText}>Try again</Text>
                </TouchableOpacity>
              </View>
            )}
            <TouchableOpacity
              style={styles.muteButton}
              onPress={() => setMuted((value) => !value)}
              accessibilityRole="button"
              accessibilityLabel={muted ? "Unmute video" : "Mute video"}
              hitSlop={6}
            >
              {muted ? (
                <VolumeX size={18} color="#FFF" />
              ) : (
                <Volume2 size={18} color="#FFF" />
              )}
            </TouchableOpacity>
            <View style={styles.progressTrack}>
              <View
                style={[styles.progressFill, { width: `${progress * 100}%` }]}
              />
            </View>
          </>
        ) : (
          <View style={[styles.centerOverlay, styles.renderState]}>
            {scene.status === "queued" || scene.status === "generating" ? (
              <>
                <ActivityIndicator
                  color={THEME.colors.primaryLight}
                  size="large"
                />
                <Text style={styles.renderTitle}>
                  {scene.status === "queued"
                    ? "Waiting to render…"
                    : "Directing your scene…"}
                </Text>
                <Text style={styles.renderCopy}>
                  Your video will appear here when it's ready.
                </Text>
              </>
            ) : (
              <>
                <Film size={26} color={THEME.colors.textMuted} />
                <Text style={styles.renderTitle}>
                  {scene.status === "failed"
                    ? "Scene couldn't render"
                    : scene.status === "expired"
                      ? "Video expired"
                      : "Scene not submitted"}
                </Text>
                <Text style={styles.renderCopy} numberOfLines={3}>
                  {scene.error ||
                    (scene.status === "expired"
                      ? "Scene videos are available for seven days."
                      : "Open Direct Scene to finish creating your video.")}
                </Text>
                <TouchableOpacity
                  onPress={onDirectAgain}
                  style={styles.retryButton}
                  accessibilityRole="button"
                >
                  <Text style={styles.retryText}>
                    {scene.status === "draft" ? "Direct scene" : "Direct again"}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}
      </View>

      <View style={styles.body}>
        <View style={styles.bodyCopy}>
          <Text style={styles.title}>{scene.title}</Text>
          {(scene.status === "ready" || scene.status === "expired") && (
            <Text style={styles.expiryText}>
              {sceneStorageLabel({
                videoExpiresAt: scene.videoExpiresAt,
                now: expirationNow,
              })}
            </Text>
          )}
        </View>
        {scene.status === "ready" && scene.videoUrl && (
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.actionButton}
              disabled={isSharing}
              onPress={async () => {
                if (!scene.videoUrl || isSharing) return;
                setIsSharing(true);
                const result = await shareVideoFromUrl(
                  scene.videoUrl,
                  `DirectMemoir_${scene.title}`,
                );
                setIsSharing(false);
                if (!result.success)
                  Alert.alert(
                    "Could not share video",
                    result.error || "Please try again.",
                  );
              }}
              accessibilityRole="button"
              accessibilityLabel={`Share ${scene.title}`}
            >
              {isSharing ? (
                <ActivityIndicator
                  size="small"
                  color={THEME.colors.textMuted}
                />
              ) : (
                <Share2 size={18} color={THEME.colors.textMuted} />
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.actionButton}
              onPress={confirmDelete}
              disabled={isDeleting}
              accessibilityRole="button"
              accessibilityLabel={`Delete ${scene.title}`}
            >
              {isDeleting ? (
                <ActivityIndicator
                  size="small"
                  color={THEME.colors.textMuted}
                />
              ) : (
                <Trash2 size={18} color={THEME.colors.textMuted} />
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.colors.surface,
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 18,
  },
  videoContainer: {
    aspectRatio: 16 / 9,
    backgroundColor: "#05070A",
    overflow: "hidden",
  },
  centerOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  playCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.4)",
  },
  muteButton: {
    position: "absolute",
    bottom: 12,
    right: 12,
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  progressTrack: {
    position: "absolute",
    bottom: 0,
    height: 2,
    backgroundColor: "rgba(255,255,255,0.18)",
    width: "100%",
  },
  progressFill: { height: 2, backgroundColor: THEME.colors.primaryLight },
  errorOverlay: { backgroundColor: "rgba(5,7,10,0.85)", gap: 12 },
  errorText: { color: THEME.colors.textMuted, fontSize: 13 },
  retryButton: {
    flexDirection: "row",
    gap: 7,
    alignItems: "center",
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: THEME.colors.primary,
  },
  retryText: { color: "#FFF", fontWeight: "700" },
  body: {
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  bodyCopy: { flex: 1, gap: 4 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  actionButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
  },
  renderState: { padding: 16, gap: 10 },
  renderTitle: {
    color: THEME.colors.text,
    fontSize: 14,
    fontWeight: "700",
    textAlign: "center",
  },
  renderCopy: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    textAlign: "center",
  },
  title: {
    color: THEME.colors.text,
    fontSize: 16,
    fontWeight: "700",
    flex: 1,
  },
  expiryText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 15,
  },
});
