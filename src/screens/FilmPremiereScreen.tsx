// FilmPremiereScreen: Screening Room for Completed 30-second Short Film with Continuity Frames & Credits
import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  Alert,
  ActivityIndicator,
} from "react-native";
import {
  ArrowLeft,
  Share2,
  Sparkles,
  Film,
  MessageCircle,
  MessageSquare,
  Plus,
  Layers,
  Image as ImageIcon,
  Download,
  CheckCircle2,
  Clock,
  Cloud,
  ShieldCheck,
} from "lucide-react-native";
import { useFocusEffect } from "@react-navigation/native";
import { MediaSyncPlayer } from "../components/MediaSyncPlayer";
import { CreditBadge } from "../components/CreditBadge";
import { ReportButton } from "../components/ReportButton";
import { useCrewAvailability } from "../hooks/useCrewAvailability";
import {
  shareCompletedFilm,
  inviteViaWhatsApp,
  inviteViaIMessage,
  saveVideoToDevice,
  promptAndSaveVideo,
} from "../services/sharing";
import { useRoomStore } from "../stores/roomStore";
import { useAuthStore } from "../stores/authStore";
import { usePersonalBlockStore } from "../stores/personalBlockStore";
import { useReportedMemberStore } from "../stores/reportedMemberStore";
import { StoryRoom } from "../types";
import { THEME } from "../constants/theme";
import { usePaywallStore } from "../stores/paywallStore";
import { masterStorageLabel, masterVideoExpirationTime } from "../utils/videoExpiration";

interface FilmPremiereScreenProps {
  room: StoryRoom;
  onBack: () => void;
  onNewFilm: () => void;
}

export const FilmPremiereScreen: React.FC<FilmPremiereScreenProps> = ({
  room,
  onBack,
  onNewFilm,
}) => {
  const turns = useRoomStore((s) => s.turns);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const personalBlocks = usePersonalBlockStore();
  const reportedMembers = useReportedMemberStore();
  const [blockCheckComplete, setBlockCheckComplete] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const crewAvailable = useCrewAvailability(room.id);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setBlockCheckComplete(false);
      void Promise.allSettled([
        usePersonalBlockStore.getState().refresh(),
        useReportedMemberStore.getState().refresh(room.id),
      ])
        .finally(() => {
          if (active) setBlockCheckComplete(true);
        });
      const interval = setInterval(() => {
        void useReportedMemberStore.getState().refresh(room.id);
      }, 15000);
      return () => {
        active = false;
        clearInterval(interval);
      };
    }, [room.id, userId]),
  );

  const blockedIds = personalBlocks.ownerId === userId
    ? personalBlocks.blockedIds
    : [];
  const reportedIds = reportedMembers.roomId === room.id
    ? reportedMembers.memberIds
    : [];
  const reportedContentReady = reportedMembers.roomId === room.id && reportedMembers.loaded;
  const visibleTurns = turns.filter((turn) => turn.room_id === room.id);
  const sceneClipAuthors = Object.values(room.story?.scene_clips || {})
    .map((turn) => turn?.user_id)
    .filter((authorId): authorId is string => typeof authorId === "string");
  const filmHasBlockedMember = blockCheckComplete && blockedIds.some(
    (blockedId) =>
      blockedId === room.created_by ||
      blockedId === room.story?.created_by ||
      room.turn_order?.includes(blockedId) ||
      visibleTurns.some((turn) => turn.user_id === blockedId) ||
      sceneClipAuthors.includes(blockedId),
  );
  const filmHasReportedMember = blockCheckComplete && reportedContentReady && reportedIds.some(
    (reportedId) =>
      reportedId === room.created_by ||
      reportedId === room.story?.created_by ||
      room.turn_order?.includes(reportedId) ||
      visibleTurns.some((turn) => turn.user_id === reportedId) ||
      sceneClipAuthors.includes(reportedId),
  );

  const masterExpired =
    room.final_stitch_at != null &&
    (masterVideoExpirationTime(room.final_stitch_at) ?? Infinity) <= Date.now();
  const videoSource = !blockCheckComplete || !reportedContentReady || filmHasBlockedMember || filmHasReportedMember || room.video_expired || masterExpired
    ? null
    : room.master_video_url || room.final_video_url || null;
  const audioSource =
    room.final_song_url ||
    "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3";

  const referenceImages = room.reference_images || [];

  const handleSaveToDevice = () => {
    const urlToSave = videoSource;
    if (!urlToSave) {
      Alert.alert(
        "Video Unavailable",
        filmHasReportedMember
          ? "This film includes content hidden for this crew."
          : filmHasBlockedMember
          ? "This film includes content from a member you blocked. Unblock them to watch or save it."
          : room.video_expired || masterExpired
            ? "This video's storage period has ended."
            : "The video is still rendering. Please try again in a moment.",
      );
      return;
    }

    promptAndSaveVideo({
      videoUrl: urlToSave,
      watermarkedUrl:
        room.master_watermarked_url || (room.is_watermarked ? urlToSave : null),
      title: room.title || "DirectMemoir_Film",
      roomId: room.id,
      projectType: room.project_type,
      clipUrls: room.block_video_urls || [],
      audioUrl: room.final_song_url,
      isWatermarked: Boolean(room.is_watermarked),
      isFinalStitch: true,
      onStartSaving: () => setIsSaving(true),
      onFinishSaving: () => setIsSaving(false),
      onSuccess: () => {
        setSavedSuccess(true);
        setTimeout(() => setSavedSuccess(false), 3000);
      },
    });
  };

  if (!crewAvailable) return <View style={[styles.container, { justifyContent: "center", padding: 24 }]}>
    <Text style={{ color: THEME.colors.text, textAlign: "center", marginBottom: 20 }}>This crew is no longer available to your account.</Text>
    <TouchableOpacity onPress={onBack}><Text style={{ color: THEME.colors.primaryLight, textAlign: "center" }}>Go back</Text></TouchableOpacity>
  </View>;

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={20} color="#FFF" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {room.title}
          </Text>
          <Text style={styles.headerSub}>Premiere Screening Room</Text>
        </View>
        <ReportButton iconOnly target={{ roomId: room.id, movieId: room.movie_id || room.id, type: "video", label: room.title }} />
        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Media Synchronized Player */}
        {filmHasReportedMember ? (
          <View style={styles.storageNoticeCard}>
            <Text style={styles.storageNoticeText}>
              This film includes content hidden for this crew.
            </Text>
          </View>
        ) : filmHasBlockedMember ? (
          <View style={styles.storageNoticeCard}>
            <Text style={styles.storageNoticeText}>
              This film includes content from a member you blocked. Unblock them to watch or save it.
            </Text>
          </View>
        ) : !blockCheckComplete || !reportedContentReady ? (
          <View style={styles.storageNoticeCard}>
            <ActivityIndicator color={THEME.colors.primaryLight} />
            <Text style={styles.storageNoticeText}>Checking crew content visibility…</Text>
          </View>
        ) : videoSource ? (
          <MediaSyncPlayer
            videoUrl={videoSource}
            songUrl={audioSource}
            turns={turns}
            title={room.title}
            genre={room.genre}
          />
        ) : (
          <View style={styles.storageNoticeCard}>
            <Text style={styles.storageNoticeText}>
              {room.video_expired
                ? "This video's storage period has ended."
                : "The final video is not available yet."}
            </Text>
          </View>
        )}

        {/* Film Title & Metadata */}
        <View style={styles.metaCard}>
          <Text style={styles.filmTitle}>"{room.title}"</Text>
          <View style={styles.genreRow}>
            {room.project_type === "friends_highlights" ? (
              <View
                style={[
                  styles.tag,
                  { backgroundColor: "rgba(245, 158, 11, 0.15)" },
                ]}
              >
                <Sparkles size={12} color="#F59E0B" />
                <Text style={[styles.tagText, { color: "#F59E0B" }]}>
                  Friends Highlights
                </Text>
              </View>
            ) : (
              <View
                style={[
                  styles.tag,
                  { backgroundColor: "rgba(16, 185, 129, 0.15)" },
                ]}
              >
                <Text style={[styles.tagText, { color: "#10B981" }]}>
                  {room.project_type === "friend_scene"
                    ? "25s Friend-Scene"
                    : room.scene_count === 4 ? "25s Micro-Scene" : "19s Micro-Scene"}
                </Text>
              </View>
            )}
            <View
              style={[
                styles.tag,
                { backgroundColor: "rgba(6, 182, 212, 0.15)" },
              ]}
            >
              <Film size={12} color="#06B6D4" />
              <Text style={[styles.tagText, { color: "#06B6D4" }]}>
                FFmpeg Stitched MP4
              </Text>
            </View>
          </View>
        </View>

        {/* Storyboard & Visual Continuity Strip */}
        {reportedContentReady && blockCheckComplete && !filmHasBlockedMember && !filmHasReportedMember && <View style={styles.continuityCard}>
          <View style={styles.continuityHeader}>
            <Layers size={14} color="#EC4899" />
            <Text style={styles.continuityTitle}>
              STORYBOARD & CHAINED FRAMES
            </Text>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.framesRow}
          >
            {/* Uploaded Reference Art */}
            {referenceImages.filter(() => !reportedIds.includes(room.created_by) && !blockedIds.includes(room.created_by)).map((uri, idx) => (
              <View key={`ref_${idx}`} style={styles.frameCard}>
                <Image source={{ uri }} style={styles.frameImage} />
                <View
                  style={[styles.frameLabel, { backgroundColor: "#8B5CF6" }]}
                >
                  <Text style={styles.frameLabelText}>Seed Art {idx + 1}</Text>
                </View>
              </View>
            ))}

            {/* Extracted Last Frames for Each Scene */}
            {blockCheckComplete && visibleTurns.filter((turn) => !blockedIds.includes(turn.user_id) && !reportedIds.includes(turn.user_id)).map((turn, idx) => {
              const frameUrl =
                turn.last_frame_url ||
                "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&auto=format&fit=crop&q=80";
              return (
                <View key={`turn_frame_${idx}`} style={styles.frameCard}>
                  <Image source={{ uri: frameUrl }} style={styles.frameImage} />
                  <View
                    style={[styles.frameLabel, { backgroundColor: "#10B981" }]}
                  >
                    <Text style={styles.frameLabelText}>
                      Scene {idx + 1} Last Frame
                    </Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </View>}

        {/* Social Share Bar */}
        {reportedContentReady && blockCheckComplete && !filmHasBlockedMember && !filmHasReportedMember && <View style={styles.shareSection}>
          <Text style={styles.sectionHeading}>SHARE PREMIERE CUT</Text>
          <View style={styles.shareButtonsRow}>
            <TouchableOpacity
              style={styles.whatsAppShareBtn}
              activeOpacity={0.8}
              onPress={() => inviteViaWhatsApp(room)}
            >
              <MessageCircle size={16} color="#FFF" />
              <Text style={styles.shareBtnText}>WhatsApp</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.iMessageShareBtn}
              activeOpacity={0.8}
              onPress={() => inviteViaIMessage(room)}
            >
              <MessageSquare size={16} color="#FFF" />
              <Text style={styles.shareBtnText}>iMessage</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.generalShareBtn}
              activeOpacity={0.8}
              onPress={() => shareCompletedFilm(room)}
            >
              <Share2 size={16} color="#FFF" />
              <Text style={styles.shareBtnText}>Share</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.generalShareBtn,
                { backgroundColor: savedSuccess ? "#059669" : "#10B981" },
              ]}
              activeOpacity={0.8}
              onPress={handleSaveToDevice}
              disabled={isSaving}
            >
              {isSaving ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : savedSuccess ? (
                <CheckCircle2 size={16} color="#FFF" />
              ) : (
                <Download size={16} color="#FFF" />
              )}
              <Text style={styles.shareBtnText}>
                {isSaving
                  ? "Saving..."
                  : savedSuccess
                    ? "Saved to Photos"
                    : "Save to Photos"}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Watermark & Credits Saving Option Tag */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              marginTop: 8,
              marginBottom: 10,
              paddingVertical: 5,
              paddingHorizontal: 12,
              backgroundColor: "rgba(255, 255, 255, 0.04)",
              borderRadius: 20,
              borderWidth: 1,
              borderColor: "rgba(255, 255, 255, 0.08)",
            }}
          >
            <ShieldCheck size={13} color="#10B981" />
            <Text style={{ fontSize: 11, color: "#9CA3AF" }}>
              Save Free (Watermarked) or 1 Credit (Clean Cut) •
            </Text>
            <Text style={{ fontSize: 11, color: "#F59E0B", fontWeight: "700" }}>
              🪙 {useAuthStore.getState().user?.credits_balance ?? 0} Credits
            </Text>
          </View>

          {/* Cloud Storage Lifecycle Banner */}
          {(() => {
            if (!videoSource) return null;
            const storageLabel = masterStorageLabel(room.final_stitch_at);

            return (
              <View
                style={[
                  styles.storageNoticeCard,
                  {
                    borderColor: "rgba(16, 185, 129, 0.3)",
                    backgroundColor: "rgba(16, 185, 129, 0.08)",
                  },
                ]}
              >
                <Cloud size={16} color="#10B981" />
                <Text style={styles.storageNoticeText}>
                  <Text style={{ fontWeight: "700", color: "#10B981" }}>
                    Master Cut • {storageLabel}: {" "}
                  </Text>
                  Save this film to your camera roll before storage time ends.
                </Text>
              </View>
            );
          })()}
        </View>}

        {/* Film Credits Roll */}
        <View style={styles.creditsSection}>
          <View style={styles.creditsHeader}>
            <Film size={16} color="#F59E0B" />
            <Text style={styles.creditsHeading}>FILM CREDITS ROLL</Text>
          </View>

          {turns.length > 0 ? (
            turns.map((turn, index) => (
              <View key={turn.id} style={styles.creditItem}>
                <View style={styles.creditIndex}>
                  <Text style={styles.creditIndexText}>{index + 1}</Text>
                </View>
                <View style={styles.creditContent}>
                  <Text style={styles.creditRole}>
                    DIRECTOR • SCENE {index + 1}
                  </Text>
                  <Text style={styles.creditName}>
                    @{turn.author_profile?.username || "Crew Member"}
                  </Text>
                  <Text style={styles.creditExcerpt} numberOfLines={2}>
                    "{turn.scene_text}"
                  </Text>
                </View>
              </View>
            ))
          ) : (
            <View style={styles.creditItem}>
              <View style={styles.creditIndex}>
                <Text style={styles.creditIndexText}>★</Text>
              </View>
              <View style={styles.creditContent}>
                <Text style={styles.creditRole}>DIRECTED COLLABORATIVELY</Text>
                <Text style={styles.creditName}>DirectMemoir Filmmakers</Text>
              </View>
            </View>
          )}

          {/* AI Engines Attributions */}
          <View style={styles.aiAttributionBox}>
            <Sparkles size={14} color="#8B5CF6" />
            <Text style={styles.aiAttributionText}>
              Chained Image-to-Video generation via Fal.ai MiniMax Video API.
              Soundtrack by Suno / MiniMax Music API.
            </Text>
          </View>
        </View>

        {/* Create Next Film CTA */}
        <TouchableOpacity
          style={styles.newFilmBtn}
          onPress={onNewFilm}
          activeOpacity={0.8}
        >
          <Plus size={18} color="#FFF" style={{ marginRight: 8 }} />
          <Text style={styles.newFilmBtnText}>Direct Another Short Film</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
  },
  backBtn: {
    padding: 6,
  },
  headerCenter: {
    flex: 1,
    marginHorizontal: 12,
  },
  headerTitle: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "800",
  },
  headerSub: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: "600",
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  metaCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 16,
    marginTop: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  filmTitle: {
    color: "#FFF",
    fontSize: 22,
    fontWeight: "900",
    marginBottom: 10,
  },
  genreRow: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
    marginRight: 6,
    marginBottom: 6,
  },
  tagText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "600",
    marginLeft: 4,
  },
  continuityCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    marginTop: 16,
    borderWidth: 1,
    borderColor: "rgba(236, 72, 153, 0.3)",
  },
  continuityHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
  },
  continuityTitle: {
    color: "#EC4899",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.5,
    marginLeft: 6,
  },
  framesRow: {
    flexDirection: "row",
  },
  frameCard: {
    width: 110,
    height: 75,
    borderRadius: 6,
    overflow: "hidden",
    position: "relative",
    marginRight: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  frameImage: {
    width: "100%",
    height: "100%",
  },
  frameLabel: {
    position: "absolute",
    bottom: 3,
    left: 3,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  frameLabelText: {
    color: "#FFF",
    fontSize: 8,
    fontWeight: "800",
  },
  shareSection: {
    marginTop: 20,
  },
  sectionHeading: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.5,
    marginBottom: 10,
  },
  shareButtonsRow: {
    flexDirection: "row",
  },
  whatsAppShareBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#25D366",
    borderRadius: THEME.radius.md,
    paddingVertical: 12,
    marginRight: 8,
  },
  iMessageShareBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#007AFF",
    borderRadius: THEME.radius.md,
    paddingVertical: 12,
    marginRight: 8,
  },
  generalShareBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.surfaceHighlight,
    borderRadius: THEME.radius.md,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: THEME.colors.primary,
  },
  shareBtnText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
    marginLeft: 6,
  },
  storageNoticeCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.1)",
    borderRadius: THEME.radius.md,
    padding: 10,
    marginTop: 10,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.25)",
  },
  storageNoticeText: {
    color: THEME.colors.textMuted,
    fontSize: 12.5,
    lineHeight: 17,
    marginLeft: 8,
    flex: 1,
  },
  creditsSection: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.xl,
    padding: 18,
    marginTop: 20,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  creditsHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 14,
  },
  creditsHeading: {
    color: "#F59E0B",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.5,
    marginLeft: 6,
  },
  creditItem: {
    flexDirection: "row",
    marginBottom: 14,
  },
  creditIndex: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceHighlight,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
    marginTop: 2,
  },
  creditIndexText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  creditContent: {
    flex: 1,
  },
  creditRole: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1,
  },
  creditName: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
    marginTop: 1,
  },
  creditExcerpt: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginTop: 3,
    fontStyle: "italic",
  },
  aiAttributionBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(139, 92, 246, 0.1)",
    padding: 10,
    borderRadius: 8,
    marginTop: 4,
  },
  aiAttributionText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    marginLeft: 8,
    flex: 1,
  },
  newFilmBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    paddingVertical: 16,
    marginTop: 20,
  },
  newFilmBtnText: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
  },
});
