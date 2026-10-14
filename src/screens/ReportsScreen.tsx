import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Flag, Trash2, X } from "lucide-react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { THEME } from "../constants/theme";
import { supabase } from "../services/supabase";
import {
  ContentReport,
  REPORT_REASONS,
  ReviewAction,
  reportErrorMessage,
} from "../services/reporting";
import { useAuthStore } from "../stores/authStore";
import { useReportAdminStore } from "../stores/reportAdminStore";

const PAGE_SIZE = 25;
type HistoryItem = {
  id: string;
  action: string;
  notes: string;
  created_at: string;
};
const actions: {
  action: ReviewAction;
  label: string;
  destructive?: boolean;
}[] = [
  {
    action: "remove_media",
    label: "Permanently remove reported user media",
    destructive: true,
  },
  {
    action: "suspend_user",
    label: "Permanently suspend & remove media",
    destructive: true,
  },
];
const reasonLabel = (reason: string) =>
  REPORT_REASONS.find((item) => item.value === reason)?.label ?? reason;
const dateLabel = (date: string) => new Date(date).toLocaleString();
const legacyActionLabels: Record<string, string> = {
  review: "Mark reviewing",
  dismiss: "Dismiss report",
  resolve: "Resolve with notes",
  restrict_room: "Restrict crew",
  restore_room: "Restore crew",
};
const actionLabel = (action: string | null) =>
  actions.find((item) => item.action === action)?.label ??
  (action ? legacyActionLabels[action] : undefined) ??
  action?.replace(/_/g, " ") ??
  "No action recorded";

function ReviewVideo({ url }: { url: string }) {
  const player = useVideoPlayer(url, (video) => {
    video.loop = false;
  });
  return (
    <VideoView
      player={player}
      style={styles.video}
      nativeControls
      contentFit="contain"
    />
  );
}

export function ReportsScreen() {
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((state) => state.session?.user?.id ?? null);
  const { isAdmin, userId: checkedUserId } = useReportAdminStore();
  const allowed = isAdmin && checkedUserId === userId && !!userId;
  const [filter, setFilter] = useState<"open" | "closed">("open");
  const [reports, setReports] = useState<ContentReport[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState<ContentReport | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [playVideo, setPlayVideo] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(
    async (offset = 0) => {
      if (!allowed) return;
      const request = ++requestRef.current;
      setLoading(true);
      setError(null);
      try {
        const { data, error: loadError } = await supabase
          .from("content_reports")
          .select("*")
          .in(
            "status",
            filter === "open"
              ? ["new", "reviewing"]
              : ["actioned", "dismissed"],
          )
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1);
        if (loadError) throw loadError;
        if (request !== requestRef.current) return;
        setReports((current) =>
          offset ? [...current, ...(data ?? [])] : (data ?? []),
        );
        setMore(data?.length === PAGE_SIZE);
      } catch (loadError) {
        if (request === requestRef.current)
          setError(reportErrorMessage(loadError));
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [allowed, filter],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        ++requestRef.current;
      };
    }, [load]),
  );
  useEffect(() => {
    if (!allowed) {
      ++requestRef.current;
      setReports([]);
      setSelected(null);
      setHistory([]);
    }
  }, [allowed]);
  useEffect(() => {
    let cancelled = false;
    setHistory([]);
    setNotes("");
    setPlayVideo(false);
    if (selected && allowed) {
      void (async () => {
        const { data, error: historyError } = await supabase
          .from("report_review_actions")
          .select("id, action, notes, created_at")
          .eq("report_id", selected.id)
          .order("created_at", { ascending: false });
        if (!cancelled) {
          if (historyError)
            Alert.alert(
              "Review history unavailable",
              reportErrorMessage(historyError),
            );
          else setHistory(data ?? []);
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [selected?.id, allowed]);

  const performAction = async (action: ReviewAction) => {
    if (!selected || saving || !allowed) return;
    setSaving(true);
    let suspensionSaved = false;
    try {
      let result: any;
      if (action === "remove_media") {
        result = await supabase.functions.invoke("remove-reported-media", {
          body: { reportId: selected.id, notes: notes.trim() },
        });
      } else {
        result = await supabase.rpc("review_content_report", {
          p_report_id: selected.id,
          p_action: action,
          p_notes: notes.trim(),
        });
        if (result.error) throw result.error;

        if (action === "suspend_user") {
          suspensionSaved = true;
          result = await supabase.functions.invoke("remove-reported-media", {
            body: { reportId: selected.id, notes: notes.trim() },
          });
          if (result.error) {
            const detail = await (result.error as any)?.context
              ?.json?.()
              .catch(() => null);
            throw new Error(
              `The account is permanently suspended, but media removal did not finish. ${detail?.error ?? "Retry using Permanently remove reported user media on this report."}`,
            );
          }
        }
      }
      if (result.error && action === "remove_media") {
        const detail = await (result.error as any)?.context
          ?.json?.()
          .catch(() => null);
        throw new Error(
          detail?.error ??
            "Removal failed. Retry removal from this report.",
        );
      }
      if (result.error) throw result.error;
      if (
        ["remove_media", "suspend_user"].includes(action) &&
        result.data?.success !== true
      )
        throw new Error("Media removal was not confirmed. Retry removal.");
      setSelected(null);
      await load();
      Alert.alert(
        "Review saved",
        action === "suspend_user"
          ? "The account is permanently suspended and cannot be restored. Its attributable stored media has been removed, including shared stitched files containing its scenes. Previously downloaded copies cannot be recalled."
          : action === "remove_media"
            ? "The reported user's attributable stored media has been removed permanently. Shared stitched videos and audio containing their scenes were also removed. Copies already downloaded by users cannot be recalled."
            : "Your action and review notes have been recorded.",
      );
    } catch (reviewError) {
      Alert.alert(
        suspensionSaved ? "Account permanently suspended" : "Review not saved",
        reportErrorMessage(reviewError),
      );
    } finally {
      setSaving(false);
    }
  };

  const confirmAction = (action: ReviewAction) => {
    if (action === "remove_media" && !selected?.target_user_id) {
      Alert.alert(
        "User unavailable",
        "This report does not identify a user whose media can be removed.",
      );
      return;
    }
    if (notes.trim().length < 3) {
      Alert.alert(
        "Add a review note",
        "Explain the decision before saving an action.",
      );
      return;
    }
    const description =
      action === "remove_media"
        ? "Permanently delete media linked to the reported user: their profile photo, personal pictures, saved music, voice and authored scene media. Shared stitched videos and audio containing their scenes will also be removed as complete files. Older unlinked room files may remain because they don't record who uploaded them. Other members' individual media and the crews remain. Downloaded copies cannot be recalled. This cannot be undone."
        : action === "suspend_user"
          ? "This permanently suspends the account and removes its attributable stored media, including personal pictures, saved music, voice and authored scene media. Shared stitched files containing its scenes will also be removed. Older unlinked room files and copies already downloaded by users may remain. The account cannot be restored. This cannot be undone."
          : "Save this decision and your review notes?";
    Alert.alert(
      actions.find((item) => item.action === action)?.label ?? "Save review",
      description,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm",
          style: ["suspend_user", "remove_media"].includes(action)
            ? "destructive"
            : "default",
          onPress: () => void performAction(action),
        },
      ],
    );
  };

  const confirmDeleteReport = () => {
    if (!selected || saving || !allowed) return;
    Alert.alert(
      "Delete report?",
      "This permanently deletes the report and its review history. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete report",
          style: "destructive",
          onPress: () => void deleteReport(false),
        },
      ],
    );
  };

  const confirmDismissReport = () => {
    if (!selected || saving || !allowed) return;
    Alert.alert(
      "Dismiss report?",
      "This permanently deletes the report and its review history. If this member report is hiding content, that content will become visible to everyone in the crew again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Dismiss report",
          style: "destructive",
          onPress: () => void deleteReport(true),
        },
      ],
    );
  };

  const deleteReport = async (dismissal: boolean) => {
    if (!selected || saving || !allowed) return;
    setSaving(true);
    try {
      const { error: deleteError } = await supabase.rpc(
        "delete_content_report",
        {
          p_report_id: selected.id,
        },
      );
      if (deleteError) throw deleteError;
      setSelected(null);
      setReports((current) =>
        current.filter((report) => report.id !== selected.id),
      );
      await load();
      Alert.alert(
        dismissal ? "Report dismissed" : "Report deleted",
        dismissal
          ? "The report was deleted. Any content hidden because of this member report is visible to all crew members again."
          : "The report and its review history were permanently deleted.",
      );
    } catch (deleteError) {
      Alert.alert(
        dismissal ? "Report not dismissed" : "Report not deleted",
        reportErrorMessage(deleteError),
      );
    } finally {
      setSaving(false);
    }
  };

  const media = selected?.evidence.media;
  const imageUrls =
    selected?.target_type === "photo"
      ? Array.isArray(media)
        ? media
        : typeof media === "string"
          ? [media]
          : []
      : selected?.target_type === "member" &&
          selected.evidence.profile?.avatar_url
        ? [selected.evidence.profile.avatar_url]
        : [];
  const videoUrl =
    selected && ["scene", "video"].includes(selected.target_type)
      ? (selected.evidence.scene?.clip_video_url ??
        (typeof media === "string" ? media : null))
      : null;
  const savedSceneClips =
    selected && !selected.evidence.scene && selected.evidence.movie?.scene_clips
      ? Object.values(
          selected.evidence.movie.scene_clips as Record<
            string,
            Record<string, any>
          >,
        )
          .map((scene) => scene?.clip_video_url)
          .filter((url): url is string => typeof url === "string")
      : [];

  if (!allowed)
    return (
      <View style={styles.center}>
        <Text style={styles.text}>Admin access required.</Text>
      </View>
    );

  return (
    <View style={[styles.container, { paddingTop: insets.top + 12 }]}>
      <View style={styles.header}>
        <Flag size={24} color={THEME.colors.primaryLight} />
        <Text style={styles.title}>Reports</Text>
      </View>
      <Text style={styles.subtitle}>
        Review reports promptly. Newest reports are listed first.
      </Text>
      <View style={styles.filters}>
        {(["open", "closed"] as const).map((value) => (
          <TouchableOpacity
            key={value}
            style={[styles.filter, filter === value && styles.activeFilter]}
            onPress={() => setFilter(value)}
          >
            <Text style={styles.text}>
              {value === "open" ? "Open reports" : "Review history"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => void load()}
            tintColor={THEME.colors.primaryLight}
          />
        }
      >
        {error && (
          <View style={styles.card}>
            <Text style={styles.error}>{error}</Text>
            <TouchableOpacity onPress={() => void load()}>
              <Text style={styles.link}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}
        {!loading && !error && reports.length === 0 && (
          <Text style={styles.empty}>No {filter} reports.</Text>
        )}
        {reports.map((report) => (
          <TouchableOpacity
            key={report.id}
            style={styles.card}
            onPress={() => setSelected(report)}
          >
            <View style={styles.row}>
              <Text style={styles.cardTitle}>{reasonLabel(report.reason)}</Text>
              <Text style={styles.badge}>
                {report.status === "actioned"
                  ? `${actionLabel(report.last_action)}`
                  : report.status}
              </Text>
            </View>
            <Text style={styles.text}>
              {report.evidence.room_title} · {report.target_type}
              {report.scene_index ? ` ${report.scene_index}` : ""}
            </Text>
            {report.evidence.profile?.username && (
              <Text style={styles.muted}>
                Reported member: {report.evidence.profile.username}
              </Text>
            )}
            {!!report.details && (
              <Text style={styles.muted} numberOfLines={2}>
                {report.details}
              </Text>
            )}
            <Text style={styles.muted}>{dateLabel(report.created_at)}</Text>
            {["new", "reviewing"].includes(report.status) &&
              Date.now() - Date.parse(report.created_at) >
                24 * 60 * 60 * 1000 && (
                <Text style={styles.error}>
                  Awaiting review for more than 24 hours
                </Text>
              )}
          </TouchableOpacity>
        ))}
        {more && (
          <TouchableOpacity
            style={styles.button}
            disabled={loading}
            onPress={() => void load(reports.length)}
          >
            <Text style={styles.text}>Load more</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
      <Modal
        visible={!!selected}
        animationType="slide"
        onRequestClose={() => !saving && setSelected(null)}
      >
        <View
          style={[
            styles.container,
            { paddingTop: insets.top + 12, paddingBottom: insets.bottom },
          ]}
        >
          <View style={styles.header}>
            <Text style={styles.title}>Review report</Text>
            <TouchableOpacity
              style={styles.deleteButton}
              disabled={saving}
              onPress={confirmDeleteReport}
              accessibilityRole="button"
              accessibilityLabel="Delete report"
            >
              <Trash2 size={18} color="#F87171" />
              <Text style={styles.deleteText}>Delete</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.close}
              disabled={saving}
              onPress={() => setSelected(null)}
              accessibilityLabel="Close review"
            >
              <X size={24} color={THEME.colors.text} />
            </TouchableOpacity>
          </View>
          {selected && (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              automaticallyAdjustKeyboardInsets
            >
              <Text style={styles.cardTitle}>
                {reasonLabel(selected.reason)}
              </Text>
              <Text style={styles.text}>
                {selected.evidence.room_title} · {selected.target_type}
                {selected.scene_index ? ` ${selected.scene_index}` : ""}
              </Text>
              <Text style={styles.muted}>
                Submitted {dateLabel(selected.created_at)}
              </Text>
              <Text style={styles.muted}>Report {selected.id}</Text>
              <Text style={styles.muted}>Reporter {selected.reporter_id}</Text>
              {selected.target_user_id && (
                <Text style={styles.muted}>
                  Reported account:{" "}
                  {selected.evidence.profile?.username ??
                    selected.target_user_id}
                </Text>
              )}
              <Text style={styles.detail}>
                {selected.details || "No additional details."}
              </Text>
              {selected.evidence.scene?.scene_text && (
                <Text style={styles.detail}>
                  {selected.evidence.scene.scene_text}
                </Text>
              )}
              {selected.evidence.movie?.seed_text && (
                <Text style={styles.detail}>
                  Movie plot: {selected.evidence.movie.seed_text}
                </Text>
              )}
              {imageUrls.map((url, index) => (
                <Image
                  key={`${url}:${index}`}
                  source={{ uri: url }}
                  style={styles.video}
                  resizeMode="contain"
                />
              ))}
              {videoUrl &&
                (playVideo ? (
                  <ReviewVideo url={videoUrl} />
                ) : (
                  <TouchableOpacity
                    style={styles.button}
                    onPress={() => setPlayVideo(true)}
                  >
                    <Text style={styles.text}>Preview reported video</Text>
                  </TouchableOpacity>
                ))}
              {!videoUrl && savedSceneClips.length > 0 && (
                <>
                  <Text style={styles.muted}>
                    Saved scene clips from this movie
                  </Text>
                  {playVideo ? (
                    savedSceneClips.map((url) => (
                      <ReviewVideo key={url} url={url} />
                    ))
                  ) : (
                    <TouchableOpacity
                      style={styles.button}
                      onPress={() => setPlayVideo(true)}
                    >
                      <Text style={styles.text}>Preview saved scenes</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
              <Text style={styles.muted}>
                Saved evidence reflects the content at submission. Media may
                expire before review.
              </Text>
              <TextInput
                style={styles.input}
                multiline
                maxLength={2000}
                placeholder="Review notes (required)"
                placeholderTextColor={THEME.colors.textDim}
                value={notes}
                onChangeText={setNotes}
                editable={!saving}
                textAlignVertical="top"
                accessibilityLabel="Review notes"
              />
              {saving && (
                <ActivityIndicator color={THEME.colors.primaryLight} />
              )}
              <TouchableOpacity
                disabled={saving}
                style={[
                  styles.button,
                  styles.destructive,
                  saving && { opacity: 0.5 },
                ]}
                onPress={confirmDismissReport}
                accessibilityRole="button"
                accessibilityLabel="Dismiss report"
              >
                <Text style={styles.text}>Dismiss Report</Text>
              </TouchableOpacity>
              {([
                ...(selected.target_user_id ? [["remove_media"]] : []),
                ...(selected.target_user_id ? [["suspend_user"]] : []),
              ] as ReviewAction[][]).map((row) => (
                <View
                  key={row.join("_")}
                  style={row.length > 1 ? styles.actionRow : undefined}
                >
                  {row.map((action) => {
                    const item = actions.find(
                      (candidate) => candidate.action === action,
                    );
                    if (!item) return null;
                    return (
                      <TouchableOpacity
                        key={item.action}
                        disabled={saving}
                        style={[
                          styles.button,
                          row.length > 1 && styles.pairedActionButton,
                          item.destructive && styles.destructive,
                          saving && { opacity: 0.5 },
                        ]}
                        onPress={() => confirmAction(item.action)}
                      >
                        <Text style={styles.text}>{item.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ))}
              <Text style={styles.cardTitle}>Latest action history</Text>
              {history.length === 0 && (
                <Text style={styles.muted}>No recorded actions.</Text>
              )}
              {history.map((item) => (
                <View key={item.id} style={styles.card}>
                  <Text style={styles.text}>{actionLabel(item.action)}</Text>
                  <Text style={styles.detail}>{item.notes}</Text>
                  <Text style={styles.muted}>{dateLabel(item.created_at)}</Text>
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
    paddingHorizontal: 20,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: THEME.colors.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 10,
  },
  title: { color: THEME.colors.text, fontSize: 25, fontWeight: "800", flex: 1 },
  subtitle: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 16,
  },
  filters: { flexDirection: "row", gap: 10, marginBottom: 14 },
  filter: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  activeFilter: {
    borderColor: THEME.colors.primaryLight,
    backgroundColor: "rgba(139,92,246,0.15)",
  },
  card: {
    padding: 16,
    borderRadius: 14,
    backgroundColor: THEME.colors.surface,
    marginBottom: 12,
    gap: 7,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: {
    color: THEME.colors.text,
    fontSize: 16,
    fontWeight: "700",
    flexShrink: 1,
    marginVertical: 8,
  },
  text: { color: THEME.colors.text, fontSize: 14 },
  muted: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginVertical: 3,
  },
  detail: {
    color: THEME.colors.text,
    fontSize: 14,
    lineHeight: 21,
    marginVertical: 12,
  },
  badge: { color: THEME.colors.primaryLight, fontSize: 11, marginLeft: "auto" },
  error: { color: "#F87171", fontSize: 13 },
  link: { color: THEME.colors.primaryLight, paddingVertical: 10 },
  empty: {
    color: THEME.colors.textMuted,
    paddingVertical: 40,
    textAlign: "center",
  },
  button: {
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
    borderRadius: 12,
    padding: 15,
    alignItems: "center",
    marginBottom: 10,
  },
  actionRow: {
    flexDirection: "row",
    gap: 8,
  },
  pairedActionButton: {
    flex: 1,
  },
  destructive: { borderColor: "#EF4444" },
  close: { padding: 12 },
  deleteButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    padding: 10,
  },
  deleteText: { color: "#F87171", fontSize: 13, fontWeight: "700" },
  video: {
    width: "100%",
    height: 220,
    backgroundColor: "#000",
    borderRadius: 12,
    marginBottom: 14,
  },
  input: {
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: 12,
    color: THEME.colors.text,
    minHeight: 100,
    padding: 12,
    marginVertical: 16,
  },
});
