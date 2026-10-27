import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AppState,
  ActivityIndicator,
  FlatList,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ViewToken,
} from "react-native";
import { useFocusEffect, useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Clapperboard, Plus } from "lucide-react-native";
import { CreditBadge } from "../components/CreditBadge";
import { SoloVideoCard } from "../components/SoloVideoCard";
import { defaultDirectorAvatarUrl } from "../constants/avatar";
import { THEME } from "../constants/theme";
import { useAuthStore } from "../stores/authStore";
import { useSoloStore } from "../stores/soloStore";
import type { SoloScene, SoloSceneDraft } from "../types/solo";

interface SoloScreenProps {
  onOpenProfile?: () => void;
  onOpenDirectScene: (draft?: SoloSceneDraft) => void;
}

export const SoloScreen: React.FC<SoloScreenProps> = ({
  onOpenProfile,
  onOpenDirectScene,
}) => {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((state) => state.user);
  const savedScenes = useSoloStore((state) => state.scenes);
  const ownerId = useSoloStore((state) => state.ownerId);
  const hasLoaded = useSoloStore((state) => state.hasLoaded);
  const isLoading = useSoloStore((state) => state.isLoading);
  const error = useSoloStore((state) => state.error);
  const refresh = useSoloStore((state) => state.refresh);
  const deleteScene = useSoloStore((state) => state.deleteScene);
  const scenes = useMemo(
    () => (ownerId === user?.id ? savedScenes : []),
    [savedScenes, ownerId, user?.id],
  );
  const hasCompletedVideo = scenes.some(
    (scene) => scene.status === "ready" && Boolean(scene.videoUrl),
  );
  const [activeId, setActiveId] = useState<string | null>(
    scenes[0]?.id ?? null,
  );
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [expirationNow, setExpirationNow] = useState(() => Date.now());
  const [appActive, setAppActive] = useState(
    AppState.currentState == null || AppState.currentState === "active",
  );
  const focused = useIsFocused();
  const list = useRef<FlatList<SoloScene>>(null);
  const pollInFlight = useRef(false);
  const newestId = scenes[0]?.id;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken<SoloScene>[] }) => {
      setActiveId(
        viewableItems.find((item) => item.isViewable)?.item.id ?? null,
      );
    },
  ).current;
  const handleRefresh = useCallback(() => {
    if (!user?.id) return;
    setIsPullRefreshing(true);
    void refresh(user.id).finally(() => setIsPullRefreshing(false));
  }, [refresh, user?.id]);

  useEffect(() => {
    if (!focused || !appActive || !user?.id) return;
    const userId = user.id;
    void refresh(userId);
    const interval = setInterval(() => {
      const state = useSoloStore.getState();
      if (
        !state.isLoading &&
        !pollInFlight.current &&
        state.scenes.some(
          (scene) => scene.status === "queued" || scene.status === "generating",
        )
      ) {
        pollInFlight.current = true;
        void refresh(userId, true).finally(() => {
          pollInFlight.current = false;
        });
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [focused, appActive, user?.id, refresh]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setAppActive(state === "active"),
    );
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setExpirationNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!newestId) {
        setActiveId(null);
        return;
      }
      list.current?.scrollToOffset({ offset: 0, animated: false });
      setActiveId(newestId);
    }, [newestId]),
  );

  return (
    <View style={styles.container}>
      <View
        style={[styles.topBar, { paddingTop: Math.max(insets.top + 8, 54) }]}
      >
        <TouchableOpacity
          style={styles.headerTitleRow}
          onPress={onOpenProfile}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Open director profile"
        >
          <Image
            source={{
              uri: user?.avatar_url || defaultDirectorAvatarUrl(user?.id),
            }}
            style={styles.avatar}
          />
          <View style={styles.headerCopy}>
            <Text style={styles.headerTitle}>Solo</Text>
            <Text style={styles.headerSubtitle}>Direct on your own</Text>
          </View>
        </TouchableOpacity>
        <CreditBadge />
      </View>

      <FlatList
        ref={list}
        data={scenes}
        keyExtractor={(scene) => scene.id}
        contentContainerStyle={styles.feedContent}
        showsVerticalScrollIndicator={false}
        initialNumToRender={2}
        maxToRenderPerBatch={3}
        windowSize={3}
        viewabilityConfig={viewabilityConfig}
        onViewableItemsChanged={onViewableItemsChanged}
        extraData={`${activeId}:${focused}:${appActive}`}
        refreshing={isPullRefreshing}
        onRefresh={handleRefresh}
        ListHeaderComponent={
          error && ownerId === user?.id ? (
            <Text style={styles.errorText} accessibilityRole="alert">
              {error}
            </Text>
          ) : null
        }
        ListEmptyComponent={
          ownerId !== user?.id ? null : isLoading && !hasLoaded ? (
            <View style={styles.firstLoad}>
              <ActivityIndicator
                size="large"
                color={THEME.colors.primaryLight}
              />
              <Text style={styles.firstLoadText}>Loading your scenes…</Text>
            </View>
          ) : (
            <View style={styles.emptyState}>
              <View style={styles.emptyIcon}>
                <Clapperboard size={34} color={THEME.colors.primaryLight} />
              </View>
              <Text style={styles.emptyTitle}>
                Your director's chair is ready
              </Text>
              <Text style={styles.emptyCopy}>
                Start with a moment, a character, or a wild idea. Your scenes
                will appear here.
              </Text>
              <TouchableOpacity
                style={styles.emptyButton}
                onPress={() => onOpenDirectScene()}
                accessibilityRole="button"
              >
                <Plus size={18} color="#FFF" />
                <Text style={styles.emptyButtonText}>
                  Direct your first scene
                </Text>
              </TouchableOpacity>
            </View>
          )
        }
        renderItem={({ item }) => (
          <SoloVideoCard
            scene={item}
            expirationNow={expirationNow}
            active={
              focused &&
              appActive &&
              item.id === activeId &&
              item.status === "ready"
            }
            onActivate={() => setActiveId(item.id)}
            onDirectAgain={() =>
              onOpenDirectScene({
                title: item.title,
                prompt: item.prompt,
                style: item.style,
                dialogueLanguage: item.dialogueLanguage,
              })
            }
            onDelete={() => {
              if (!user?.id)
                throw new Error("Sign in again to delete this scene.");
              return deleteScene(user.id, item.id);
            }}
          />
        )}
      />
      {hasCompletedVideo && (
        <TouchableOpacity
          style={[styles.fab, { bottom: 32 }]}
          onPress={() => onOpenDirectScene()}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Direct a new scene"
        >
          <Plus size={25} color="#FFF" strokeWidth={2.5} />
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 12,
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexShrink: 1,
    marginRight: 10,
  },
  avatar: { width: 38, height: 38, borderRadius: 12 },
  headerCopy: { flexShrink: 1 },
  headerTitle: { color: "#FFF", fontSize: 18, fontWeight: "800" },
  headerSubtitle: { color: THEME.colors.textMuted, fontSize: 12 },
  feedContent: {
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 24,
    flexGrow: 1,
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
  },
  errorText: {
    color: "#F87171",
    fontSize: 12,
    lineHeight: 18,
    paddingBottom: 14,
  },
  firstLoad: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 72,
    gap: 12,
  },
  firstLoadText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
  },
  emptyState: {
    alignItems: "center",
    paddingVertical: 52,
    paddingHorizontal: 18,
  },
  emptyIcon: {
    width: 80,
    height: 80,
    backgroundColor: "rgba(139,92,246,0.12)",
    borderWidth: 1,
    borderColor: "rgba(139,92,246,0.25)",
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 24,
  },
  emptyTitle: {
    color: THEME.colors.text,
    fontSize: 21,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 10,
  },
  emptyCopy: {
    color: THEME.colors.textMuted,
    fontSize: 14,
    lineHeight: 22,
    textAlign: "center",
    maxWidth: 280,
  },
  emptyButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 24,
    minHeight: 48,
    paddingHorizontal: 18,
    marginTop: 24,
    backgroundColor: THEME.colors.primary,
  },
  emptyButtonText: { color: "#FFF", fontSize: 13, fontWeight: "700" },
  fab: {
    position: "absolute",
    right: 20,
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.primary,
    borderWidth: 1,
    borderColor: THEME.colors.primaryLight,
    elevation: 8,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
});
