// CrewScreen: Directing crew hub, horizontal crew rooms icons, member row & video generation workspace
import React, { useState, useEffect, useRef, useCallback } from "react";
import { useFocusEffect } from "@react-navigation/native";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  TextInput,
  Modal,
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  AppState,
  useWindowDimensions,
} from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { captureRef, releaseCapture } from "react-native-view-shot";
import {
  Users,
  Check,
  UserPlus,
  Plus,
  Film,
  Clapperboard,
  Play,
  Share2,
  Crown,
  Sparkles,
  ArrowRight,
  CheckCircle,
  Clock,
  Volume2,
  RefreshCw,
  Lock,
  X,
  LogOut,
  Download,
  CheckCircle2,
  Cloud,
  ShieldCheck,
  ChevronDown,
  Bell,
  Pencil,
} from "lucide-react-native";
import { useAuthStore } from "../stores/authStore";
import { useReportedMemberStore } from "../stores/reportedMemberStore";
import { useRoomStore } from "../stores/roomStore";
import { usePaywallStore } from "../stores/paywallStore";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  deleteShortMovieVideos,
  GENERATION_PENDING_LIFETIME_MS,
  GENERATION_PENDING_PREFIX,
  invokeOrchestrateMedia,
  supabase,
} from "../services/supabase";
import {
  retryMicroSceneIntroImage,
  retryMicroSceneOutroImage,
  updateMicroSceneEpilogue,
  updateMicroSceneIntroTitle,
} from "../services/microSceneStory";
import { enqueueBackgroundJob } from "../services/backgroundJobs";
import { useBackgroundJobs } from "../hooks/useBackgroundJobs";
import {
  movieAnalysisScene,
  movieAnalysisTitle,
  movieIntroTitle,
} from "../utils/movieAnalysis";
import {
  saveVideoToDevice,
  promptAndSaveVideo,
  nudgeViaWhatsApp,
  nudgeViaIMessage,
} from "../services/sharing";
import { CreditBadge } from "../components/CreditBadge";
import { InviteModal } from "../components/InviteModal";
import { ShareCreditModal } from "../components/ShareCreditModal";
import { ScenePreviewModal } from "../components/ScenePreviewModal";
import { StoryImagePreviewModal } from "../components/StoryImagePreviewModal";
import { ReportButton } from "../components/ReportButton";
import {
  StoryRoom,
  StoryTurn,
  DurationMode,
  ShortMovieItem,
  RoomMember,
} from "../types";
import { THEME } from "../constants/theme";
import { defaultDirectorAvatarUrl } from "../constants/avatar";
import { MAX_CREW_MEMBERS } from "../constants/limits";
import { isFrameScreenshot } from "../services/videoFrame";
import {
  latestSceneExpiration,
  masterStorageLabel,
  masterVideoExpirationTime,
  sceneStorageLabel,
  sceneVideoExpirationTime,
} from "../utils/videoExpiration";
import {
  movieClipUrl,
  movieClipUrlForScene,
  movieSceneBlockUrl,
  movieSceneCount,
  mergeMovieSceneBlocks,
  recoverMovieSceneClip,
  hasRenderedMovieScene,
} from "../utils/movieScenes";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type { ShortMovieItem };

const SCREEN_HEIGHT = Dimensions.get("window").height;
const CAROUSEL_CARD_WIDTH = 296;
const CAROUSEL_CARD_GAP = 12;
const NEW_MOVIE_PLOT_HINTS = [
  "Four friends take a wrong turn on a road trip and discover a quiet seaside town where they decide to spend the weekend.",
  "Four friends find an old map in a secondhand bookshop and follow it through their city to return a lost keepsake.",
  "Four friends try to save their community garden from a heatwave by building a clever rain-catching system together.",
  "Four friends spend a night at a lighthouse and work together to guide a boat safely through a sudden storm.",
  "Four friends enter a neighborhood cooking contest, but their very different family recipes lead them to create one shared dish.",
] as const;
const getStoryCardTypography = (genre?: string) => {
  const normalizedGenre = (genre || "").toLowerCase();
  if (
    /(sci.?fi|science fiction|cyberpunk|synthwave|space opera)/.test(
      normalizedGenre,
    )
  ) {
    return {
      fontFamily: "monospace" as const,
      color: "#A5F3FC",
      letterSpacing: 0.8,
    };
  }
  if (/(horror|thriller|mystery|noir|crime)/.test(normalizedGenre)) {
    return {
      fontFamily: "serif" as const,
      color: "#F5E6D3",
      letterSpacing: 1.1,
    };
  }
  if (/(romance|romantic|drama|historical|period)/.test(normalizedGenre)) {
    return {
      fontFamily: "serif" as const,
      color: "#FFE4C7",
      letterSpacing: 0.4,
    };
  }
  if (/(fantasy|adventure|epic)/.test(normalizedGenre)) {
    return {
      fontFamily: "serif" as const,
      color: "#F6D48B",
      letterSpacing: 0.9,
    };
  }
  if (/(comedy|family|musical|music)/.test(normalizedGenre)) {
    return {
      fontFamily: "sans-serif" as const,
      color: "#FFF4D6",
      letterSpacing: 0.2,
    };
  }
  return {
    fontFamily: "sans-serif" as const,
    color: "#FFFFFF",
    letterSpacing: 0.5,
  };
};
const EMPTY_SHORT_MOVIE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const hasVideoUrl = (value: unknown): boolean =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value !== "master_stitched_playlist";

const isStitchedMasterUrl = (value: unknown): boolean =>
  hasVideoUrl(value) &&
  typeof value === "string" &&
  /\/master_film_[^/]+\.mp4(?:\?|$)/.test(value);

const hasShortMovieVideo = (movie: ShortMovieItem): boolean =>
  [
    movie.final_video_url,
    movie.master_video_url,
    movie.master_watermarked_url,
  ].some(hasVideoUrl) ||
  (Array.isArray(movie.block_video_urls) &&
    movie.block_video_urls.some(hasVideoUrl)) ||
  (Array.isArray(movie.turns) &&
    movie.turns.some((turn) =>
      [
        turn?.clip_video_url,
        turn?.watermarked_clip_url,
        turn?.shot_1_video_url,
        turn?.shot_2_video_url,
      ].some(hasVideoUrl),
    ));

const parsedTime = (value?: string | null): number | null => {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
};

const sceneVideoExpiresAt = (movie: ShortMovieItem): number | null => {
  return sceneVideoExpirationTime({
    videoExpiresAt: movie.video_expires_at,
    lastSceneRenderedAt: movie.last_scene_rendered_at,
  });
};

const hasFinalStitch = (movie: ShortMovieItem): boolean =>
  isStitchedMasterUrl(movie.master_video_url) ||
  isStitchedMasterUrl(movie.final_video_url) ||
  (Boolean(movie.final_stitch_at) && hasVideoUrl(movie.final_video_url));

const refreshShortMovieVideos = (
  movie: ShortMovieItem,
  now: number,
): ShortMovieItem => {
  const sceneExpiresAt = sceneVideoExpiresAt(movie);
  const sceneExpired = sceneExpiresAt !== null && now >= sceneExpiresAt;
  const hadVideo = hasShortMovieVideo(movie);
  const hasMaster =
    hasFinalStitch(movie) || isStitchedMasterUrl(movie.master_watermarked_url);
  const masterExpiresAt = masterVideoExpirationTime(movie.final_stitch_at);
  const masterExpired = masterExpiresAt !== null && now >= masterExpiresAt;
  const withoutExpiredScenes = sceneExpired
    ? {
        ...movie,
        block_video_urls: [],
        final_video_url: hasMaster ? movie.final_video_url : null,
        master_video_url: hasMaster ? movie.master_video_url : null,
        master_watermarked_url: hasMaster ? movie.master_watermarked_url : null,
        turns: (Array.isArray(movie.turns) ? movie.turns : []).map((turn) => ({
          ...turn,
          clip_video_url: null,
          watermarked_clip_url: null,
          shot_1_video_url: null,
          shot_2_video_url: null,
        })),
      }
    : movie;
  const withoutExpiredVideos = masterExpired
    ? {
        ...withoutExpiredScenes,
        final_video_url: null,
        master_video_url: null,
        master_watermarked_url: null,
      }
    : withoutExpiredScenes;

  if (hasShortMovieVideo(withoutExpiredVideos)) {
    return { ...withoutExpiredVideos, empty_since_at: null };
  }

  const lastRenderedAt = parsedTime(movie.last_scene_rendered_at);
  const priorEmptySince = parsedTime(movie.empty_since_at);
  const emptySince =
    (hadVideo ||
    (lastRenderedAt !== null &&
      priorEmptySince !== null &&
      priorEmptySince < lastRenderedAt)
      ? null
      : priorEmptySince) ??
    (sceneExpired &&
    (hadVideo || parsedTime(movie.last_scene_rendered_at) !== null)
      ? (sceneExpiresAt ?? now)
      : lastRenderedAt !== null
        ? now
        : (parsedTime(movie.created_at) ?? now));
  return {
    ...withoutExpiredVideos,
    empty_since_at: new Date(emptySince).toISOString(),
  };
};

const emptyShortMovieExpiresAt = (movie: ShortMovieItem): number | null => {
  const emptySince =
    parsedTime(movie.empty_since_at) ?? parsedTime(movie.created_at);
  return emptySince === null
    ? null
    : emptySince + EMPTY_SHORT_MOVIE_LIFETIME_MS;
};

interface CrewScreenProps {
  route?: {
    params?: {
      openCreate?: boolean;
      createRequestId?: number;
      selectedRoomId?: string;
    };
  };
  onOpenRoom: (
    room: StoryRoom,
    directToStory?: boolean,
    originTab?: "HomeTab" | "CrewTab",
  ) => void;
  onOpenCreate: () => void;
  onOpenProfileModal?: () => void;
}

export const CrewScreen: React.FC<CrewScreenProps> = ({
  route,
  onOpenRoom,
  onOpenCreate,
  onOpenProfileModal,
}) => {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const currentUser = useAuthStore((s) => s.user);
  const reportedMembers = useReportedMemberStore();
  const {
    userRooms,
    completedFilms,
    activeRoom,
    members,
    turns,
    isGenerating,
    generatingSceneIndex,
    generatingMovieId,
    loadRoomDetails,
    subscribeToRoom,
    createRoom,
    updateRoom,
    deleteRoom,
    leaveRoom,
    fetchUserRooms,
    isLoading: isRoomLoading,
  } = useRoomStore();

  // Selected Room ID in Crew Tab
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [isInviteModalVisible, setIsInviteModalVisible] = useState(false);
  const [creditRecipient, setCreditRecipient] = useState<RoomMember | null>(
    null,
  );
  useFocusEffect(
    useCallback(() => {
      void fetchUserRooms();
      const refresh = setInterval(() => {
        void fetchUserRooms();
      }, 30000);
      return () => clearInterval(refresh);
    }, [fetchUserRooms, currentUser?.id]),
  );
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [containerHeight, setContainerHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  // Sync selectedRoomId if passed via navigation (e.g. from joining with code or deep link)
  const routeParamRoomId = route?.params?.selectedRoomId;
  useEffect(() => {
    if (routeParamRoomId) {
      setSelectedRoomId(routeParamRoomId);
      loadRoomDetails(routeParamRoomId);
    }
  }, [routeParamRoomId]);

  // Modal Animation values: backdrop fades in, center modal springs up from bottom
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;

  useEffect(() => {
    if (isCreateModalOpen) {
      translateY.setValue(SCREEN_HEIGHT);
      backdropOpacity.setValue(0);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 250,
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 25,
          stiffness: 220,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [isCreateModalOpen]);

  const animateDismiss = (callback?: () => void) => {
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: SCREEN_HEIGHT,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start(() => {
      setIsCreateModalOpen(false);
      if (callback) callback();
    });
  };

  // New room modal inputs
  const [newRoomTitle, setNewRoomTitle] = useState("");
  const [isSubmittingNewRoom, setIsSubmittingNewRoom] = useState(false);

  // Scene preview modal state
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewShot1Url, setPreviewShot1Url] = useState<string | null>(null);
  const [previewShot2Url, setPreviewShot2Url] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("");
  const [previewPrompt, setPreviewPrompt] = useState("");
  const [previewStoryImage, setPreviewStoryImage] = useState<{
    imageUrl: string;
    title: string;
    prompt?: string;
    promptLabel?: string;
    overlayText?: string;
  } | null>(null);
  const [previewSceneIndex, setPreviewSceneIndex] = useState<
    number | undefined
  >(undefined);
  const [previewTargetUserId, setPreviewTargetUserId] = useState<string | null>(
    null,
  );
  const [pendingHomeMovieHint, setPendingHomeMovieHint] = useState(false);
  const lastHomeStartRequestRef = useRef<number | null>(null);
  useEffect(() => {
    const requestId = route?.params?.createRequestId;
    if (requestId && requestId !== lastHomeStartRequestRef.current) {
      lastHomeStartRequestRef.current = requestId;
      setPendingHomeMovieHint(true);
    }
  }, [route?.params?.createRequestId]);
  const [previewWatermarked, setPreviewWatermarked] = useState(false);
  const [previewIsMasterCut, setPreviewIsMasterCut] = useState(false);
  const [isCapturingStoryCards, setIsCapturingStoryCards] = useState(false);
  const introStitchCardRef = useRef<View | null>(null);
  const outroStitchCardRef = useRef<View | null>(null);
  const [downloadingClipMap, setDownloadingClipMap] = useState<
    Record<string, boolean>
  >({});
  const [downloadedClipMap, setDownloadedClipMap] = useState<
    Record<string, boolean>
  >({});

  // Direct first scene title modal state
  const [isSceneTitleModalOpen, setIsSceneTitleModalOpen] = useState(false);
  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSubscription = Keyboard.addListener(showEvent, () =>
      setIsKeyboardVisible(true),
    );
    const hideSubscription = Keyboard.addListener(hideEvent, () =>
      setIsKeyboardVisible(false),
    );

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);
  const [sceneTitleInput, setSceneTitleInput] = useState("");
  const [plotHintIndex, setPlotHintIndex] = useState(0);
  const [isDirectingScene, setIsDirectingScene] = useState(false);
  const [directingProgress, setDirectingProgress] = useState("");
  const [isStitchingLocal, setIsStitching] = useState(false);
  const [isSkippingFinalStitch, setIsSkippingFinalStitch] = useState(false);
  const [deletingMovieId, setDeletingMovieId] = useState<string | null>(null);
  const [deletingRoomId, setDeletingRoomId] = useState<string | null>(null);

  // Find currently selected room (supports full UUID or prefix code matching across userRooms and activeRoom)
  const selectedRoom =
    userRooms.find(
      (r) =>
        r.id === selectedRoomId ||
        (selectedRoomId &&
          r.id.toLowerCase().startsWith(selectedRoomId.toLowerCase())),
    ) ||
    completedFilms.find(
      (r) =>
        r.id === selectedRoomId ||
        (selectedRoomId &&
          r.id.toLowerCase().startsWith(selectedRoomId.toLowerCase())),
    ) ||
    (activeRoom &&
    (activeRoom.id === selectedRoomId ||
      (selectedRoomId &&
        activeRoom.id.toLowerCase().startsWith(selectedRoomId.toLowerCase())))
      ? activeRoom
      : null) ||
    userRooms[0] ||
    completedFilms[0] ||
    null;

  const [joinRequests, setJoinRequests] = useState<
    { user_id: string; username: string; avatar_url: string | null }[]
  >([]);
  const [reviewingJoin, setReviewingJoin] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      setJoinRequests([]);
      if (!selectedRoom?.id || !currentUser?.id) return;
      let cancelled = false;
      let checking = false;
      const refresh = async () => {
        if (checking) return;
        checking = true;
        try {
          const { data, error } = await supabase.rpc("get_pending_crew_joins", {
            p_room_id: selectedRoom.id,
          });
          if (!cancelled && !error) {
            const nextRequests = data || [];
            setJoinRequests((previous) =>
              JSON.stringify(previous) === JSON.stringify(nextRequests)
                ? previous
                : nextRequests,
            );
          }
        } catch (error) {
          console.warn("Crew join requests unavailable:", error);
        } finally {
          checking = false;
        }
      };
      void refresh();
      const interval = setInterval(() => void refresh(), 5000);
      return () => {
        cancelled = true;
        clearInterval(interval);
      };
    }, [selectedRoom?.id, currentUser?.id]),
  );

  const reviewJoinRequest = async (userId: string, approve: boolean) => {
    if (!selectedRoom || reviewingJoin) return;
    const roomId = selectedRoom.id;
    setReviewingJoin(userId);
    try {
      const { error } = await supabase.rpc("review_crew_join", {
        p_room_id: roomId,
        p_user_id: userId,
        p_approve: approve,
      });
      if (error) throw error;
      setJoinRequests((requests) =>
        requests.filter((request) => request.user_id !== userId),
      );
      if (approve) await loadRoomDetails(roomId);
    } catch (error: any) {
      Alert.alert(
        "Unable to review request",
        error?.message || "Please try again.",
      );
    } finally {
      setReviewingJoin(null);
    }
  };

  useFocusEffect(
    useCallback(() => {
      const roomId = selectedRoom?.id ?? null;
      void reportedMembers.refresh(roomId);
      if (!roomId) return;
      const interval = setInterval(() => {
        void reportedMembers.refresh(roomId);
      }, 15000);
      return () => clearInterval(interval);
    }, [reportedMembers.refresh, selectedRoom?.id]),
  );

  const reportedMemberIds =
    reportedMembers.roomId === selectedRoom?.id
      ? reportedMembers.memberIds
      : [];
  const reportedMembersReady =
    reportedMembers.roomId === selectedRoom?.id && reportedMembers.loaded;
  const hiddenMemberIds = reportedMemberIds;

  useEffect(() => {
    if (!pendingHomeMovieHint || !selectedRoom || isCreateModalOpen) return;

    setPendingHomeMovieHint(false);
    Alert.alert(
      "Friend-Scene selected",
      "Tap “+ New Movie” in the Short Movies section to start your Friend-Scene.",
      [{ text: "Got it" }],
    );
  }, [isCreateModalOpen, pendingHomeMovieHint, selectedRoom?.id]);

  // Sync selectedRoomId whenever selectedRoom is resolved
  useEffect(() => {
    if (selectedRoom && selectedRoom.id !== selectedRoomId) {
      setSelectedRoomId(selectedRoom.id);
    }
  }, [selectedRoom?.id]);

  // Scroll Refs
  const scenesCarouselScrollRef = useRef<ScrollView>(null);

  // Short Movies state
  const [shortMovies, setShortMovies] = useState<ShortMovieItem[]>([]);
  const [selectedMovieId, setSelectedMovieId] = useState<string | null>(null);
  const creatingMovieSelectionRef = useRef<string | null>(null);
  const deletedShortMovieIdsRef = useRef(new Map<string, Set<string>>());
  const [isShortMoviesDropdownOpen, setIsShortMoviesDropdownOpen] =
    useState(false);
  useEffect(() => {
    if (shortMovies.length === 0) setIsShortMoviesDropdownOpen(false);
  }, [shortMovies.length]);
  const [generatingOutroMovieIdLocal, setGeneratingOutroMovieId] = useState<
    string | null
  >(null);
  const [generatingIntroMovieIdLocal, setGeneratingIntroMovieId] = useState<
    string | null
  >(null);
  const [editingIntroTitleMovieId, setEditingIntroTitleMovieId] = useState<
    string | null
  >(null);
  const [introTitleInput, setIntroTitleInput] = useState("");
  const [isSavingIntroTitle, setIsSavingIntroTitle] = useState(false);
  const [editingEpilogueMovieId, setEditingEpilogueMovieId] = useState<
    string | null
  >(null);
  const [epilogueInput, setEpilogueInput] = useState("");
  const [isSavingEpilogue, setIsSavingEpilogue] = useState(false);
  const resumedRequestIdRef = useRef<string | null>(null);
  const [expirationNow, setExpirationNow] = useState(() => Date.now());
  const backgroundJobs = useBackgroundJobs(selectedRoom?.id, currentUser?.id);
  const activeBackgroundJobs = React.useMemo(
    () =>
      backgroundJobs.filter((job) =>
        ["queued", "running"].includes(job.status),
      ),
    [backgroundJobs],
  );
  const activeSetupJob = activeBackgroundJobs.find(
    (job) => job.kind === "story",
  );
  const pendingMovieSetupJob =
    activeSetupJob &&
    !shortMovies.some(
      (movie) => movie.id === activeSetupJob.movie_id && movie.story,
    )
      ? activeSetupJob
      : null;
  const selectedBackgroundMovieId =
    selectedMovieId || shortMovies[0]?.id || selectedRoom?.id;
  const isStitching =
    isStitchingLocal ||
    activeBackgroundJobs.some(
      (job) =>
        job.kind === "stitch" && job.movie_id === selectedBackgroundMovieId,
    );
  const generatingIntroMovieId =
    generatingIntroMovieIdLocal ||
    activeBackgroundJobs.find(
      (job) =>
        job.movie_id === selectedBackgroundMovieId &&
        ["intro", "story"].includes(job.kind),
    )?.movie_id ||
    null;
  const generatingOutroMovieId =
    generatingOutroMovieIdLocal ||
    activeBackgroundJobs.find(
      (job) =>
        job.movie_id === selectedBackgroundMovieId &&
        ["outro", "story"].includes(job.kind),
    )?.movie_id ||
    null;

  // Keep carousel retention labels in sync as the remaining duration changes.
  useEffect(() => {
    const timer = setInterval(() => setExpirationNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Load and cache short movies for the active crew room
  const loadShortMoviesForRoom = useCallback(async () => {
    if (!selectedRoom) return;

    const storageKey = `@cinerelay_short_movies_${selectedRoom.id}`;
    try {
      const stored = await AsyncStorage.getItem(storageKey);
      let list: ShortMovieItem[] = [];
      let hasStoredData = false;
      if (stored) {
        try {
          list = JSON.parse(stored);
          hasStoredData = true;
        } catch (e) {
          console.warn("Failed to parse cached short movies:", e);
        }
      }

      const primaryTitle = selectedRoom.title || "Movie 1";
      const isRoomFullyCompleted =
        selectedRoom.status === "completed" ||
        Boolean(selectedRoom.master_video_url || selectedRoom.final_video_url);
      const primaryMovie: ShortMovieItem = {
        id: selectedRoom.id,
        title: primaryTitle,
        project_type: selectedRoom.project_type || "micro_scene",
        scene_count: selectedRoom.scene_count,
        duration_mode: selectedRoom.duration_mode || "30s",
        genre: selectedRoom.genre,
        created_at: selectedRoom.created_at,
        block_video_urls: selectedRoom.block_video_urls || [],
        final_video_url: isRoomFullyCompleted
          ? selectedRoom.final_video_url ||
            selectedRoom.master_video_url ||
            null
          : null,
        master_video_url:
          selectedRoom.master_video_url ||
          (isRoomFullyCompleted ? selectedRoom.final_video_url : null),
        master_watermarked_url: selectedRoom.master_watermarked_url,
        final_stitch_at: selectedRoom.final_stitch_at,
        final_stitch_scene_indices: selectedRoom.final_stitch_scene_indices,
        final_stitch_includes_story_cards:
          selectedRoom.final_stitch_includes_story_cards,
        last_scene_rendered_at: selectedRoom.last_scene_rendered_at,
        video_expires_at: selectedRoom.video_expires_at,
        character_a_url: selectedRoom.character_a_url,
        character_b_url: selectedRoom.character_b_url,
        character_a_desc: selectedRoom.character_a_desc,
        character_b_desc: selectedRoom.character_b_desc,
        reference_images: selectedRoom.reference_images,
        turns: [],
      };

      if (!hasStoredData) {
        // Only reconstruct a short movie from DB if this room actually has existing scene clips or completed film
        const hasExistingContent =
          (Array.isArray(selectedRoom.block_video_urls) &&
            selectedRoom.block_video_urls.length > 0) ||
          Boolean(
            selectedRoom.master_video_url || selectedRoom.final_video_url,
          );

        if (hasExistingContent) {
          list = [primaryMovie];
        } else {
          list = [];
        }
      } else if (list.length > 0) {
        const storeState = useRoomStore.getState();
        const inMemoryTurns = Array.isArray(storeState.turns)
          ? storeState.turns
          : [];
        const storeMovieId = storeState.activeRoom?.movie_id;

        list = list.map((movieItem) => {
          const isStoreForThisMovie = Boolean(
            storeMovieId && movieItem.id === storeMovieId,
          );

          const ownClip = (url: unknown) =>
            movieClipUrl(url, selectedRoom.id, movieItem.id);
          const recoverSceneClip = (turn: any, sceneIndex: number) =>
            recoverMovieSceneClip(
              turn,
              selectedRoom.id,
              movieItem.id,
              sceneIndex,
            );

          const existingTurns = movieItem.turns || [];
          const movieSavedBlocks = Array.isArray(movieItem.block_video_urls)
            ? movieItem.block_video_urls.map((url) => ownClip(url) || "")
            : [];
          const roomSavedBlocks =
            movieItem.id === selectedRoom.id &&
            list.length === 1 &&
            !storeMovieId &&
            Array.isArray(selectedRoom.block_video_urls)
              ? selectedRoom.block_video_urls
              : [];
          const b0 = movieSceneBlockUrl(
            [...movieSavedBlocks, ...roomSavedBlocks],
            selectedRoom.id,
            movieItem.id,
            1,
          );

          const currentBlocks = existingTurns.map((et: any, idx: number) => {
            const rawBlock =
              movieSavedBlocks[idx] ||
              (movieItem.id === selectedRoom.id && list.length === 1
                ? roomSavedBlocks[idx]
                : null);
            const sanitizedBlock =
              idx > 0 && rawBlock && rawBlock === b0 ? null : rawBlock;
            return et.clip_video_url || sanitizedBlock || null;
          });

          const mergedTurns = existingTurns.map((et: any, idx: number) => {
            const storeTurn = isStoreForThisMovie
              ? inMemoryTurns.find((st) => st.turn_index === et.turn_index)
              : null;
            const turnIdx = et.turn_index || idx + 1;
            const sceneBlocks =
              movieItem.id === selectedRoom.id
                ? [...movieSavedBlocks, ...roomSavedBlocks]
                : movieSavedBlocks;
            const rawBlock = movieSceneBlockUrl(
              sceneBlocks,
              selectedRoom.id,
              movieItem.id,
              turnIdx,
            );
            const sanitizedBlock =
              turnIdx > 1 && rawBlock && rawBlock === b0 ? null : rawBlock;
            const savedTurnClip = movieClipUrlForScene(
              et.clip_video_url,
              selectedRoom.id,
              movieItem.id,
              turnIdx,
            );
            const storeTurnClip = movieClipUrlForScene(
              storeTurn?.clip_video_url,
              selectedRoom.id,
              movieItem.id,
              turnIdx,
            );
            const isDupOfB0 =
              turnIdx > 1 &&
              ((savedTurnClip && savedTurnClip === b0) ||
                (storeTurnClip && storeTurnClip === b0));
            // Rendering is a display state. Keep the saved clip available if a
            // retake fails, and never clear another movie's matching scene.
            const resolvedClip = isDupOfB0
              ? null
              : storeTurnClip ||
                savedTurnClip ||
                sanitizedBlock ||
                recoverSceneClip(et, turnIdx) ||
                null;
            return {
              ...et,
              ...(storeTurn || {}),
              clip_video_url: resolvedClip,
              last_frame_url:
                storeTurn?.last_frame_url || et.last_frame_url || null,
            };
          });

          if (isStoreForThisMovie) {
            for (const st of inMemoryTurns) {
              if (
                st?.turn_index &&
                !mergedTurns.find((mt) => mt.turn_index === st.turn_index)
              ) {
                const storeClip = ownClip(st.clip_video_url);
                const isDupOfB0 =
                  st.turn_index > 1 && storeClip && storeClip === b0;
                mergedTurns.push({
                  ...st,
                  clip_video_url: isDupOfB0
                    ? null
                    : storeClip || recoverSceneClip(st, st.turn_index),
                });
              }
            }
          }

          // If mergedTurns has fewer turns than movieSavedBlocks, synthesize turn placeholders from movieSavedBlocks
          for (let bi = 0; bi < movieSavedBlocks.length; bi++) {
            const blockUrl = movieSavedBlocks[bi];
            const encodedSceneIndex = blockUrl?.match(/(?:^|\/)scene_(\d+)_/i);
            const turnIdx = encodedSceneIndex
              ? Number(encodedSceneIndex[1])
              : bi + 1;
            const sceneBlockUrl = movieClipUrlForScene(
              blockUrl,
              selectedRoom.id,
              movieItem.id,
              turnIdx,
            );
            if (!sceneBlockUrl) continue;
            if (bi > 0 && blockUrl && blockUrl === b0) {
              continue;
            }
            if (
              blockUrl &&
              !mergedTurns.find((mt) => mt.turn_index === turnIdx)
            ) {
              mergedTurns.push({
                id: `turn_${movieItem.id}_${turnIdx}`,
                room_id: selectedRoom.id,
                turn_index: turnIdx,
                clip_video_url: sceneBlockUrl,
                content: `Scene ${turnIdx}`,
              } as any);
            }
          }
          mergedTurns.sort((a, b) => (a.turn_index || 0) - (b.turn_index || 0));

          const finalBlocks: string[] = [];
          for (const mt of mergedTurns) {
            if (mt.clip_video_url && mt.turn_index >= 1) {
              if (mt.turn_index > 1 && mt.clip_video_url === finalBlocks[0]) {
                continue;
              }
              finalBlocks[mt.turn_index - 1] = mt.clip_video_url;
            }
          }
          const resolvedBlocks = mergeMovieSceneBlocks(
            movieSavedBlocks,
            finalBlocks,
          );

          const isThisPrimary = movieItem.id === selectedRoom.id;
          const isPrimaryOnlyMovie = isThisPrimary && list.length === 1;
          return {
            ...movieItem,
            title:
              movieItem.title ||
              (isThisPrimary
                ? selectedRoom.title || "Movie 1"
                : movieItem.title),
            block_video_urls: resolvedBlocks,
            final_video_url:
              movieItem.final_video_url ||
              (isPrimaryOnlyMovie && isRoomFullyCompleted
                ? selectedRoom.final_video_url ||
                  selectedRoom.master_video_url ||
                  null
                : null),
            master_video_url:
              movieItem.master_video_url ||
              (isPrimaryOnlyMovie && isRoomFullyCompleted
                ? selectedRoom.master_video_url ||
                  selectedRoom.final_video_url ||
                  null
                : null),
            master_watermarked_url:
              movieItem.master_watermarked_url ||
              (isPrimaryOnlyMovie
                ? selectedRoom.master_watermarked_url || null
                : null),
            final_stitch_at:
              movieItem.final_stitch_at ||
              (isPrimaryOnlyMovie
                ? selectedRoom.final_stitch_at || null
                : null),
            final_stitch_scene_indices:
              movieItem.final_stitch_scene_indices ??
              (isPrimaryOnlyMovie
                ? (selectedRoom.final_stitch_scene_indices ?? null)
                : null),
            final_stitch_includes_story_cards:
              movieItem.final_stitch_includes_story_cards ??
              (isPrimaryOnlyMovie
                ? (selectedRoom.final_stitch_includes_story_cards ?? null)
                : null),
            ...(isThisPrimary
              ? latestSceneExpiration(movieItem, selectedRoom)
              : {}),
            character_a_url:
              movieItem.character_a_url !== undefined
                ? movieItem.character_a_url
                : isThisPrimary
                  ? selectedRoom.character_a_url
                  : null,
            character_b_url:
              movieItem.character_b_url !== undefined
                ? movieItem.character_b_url
                : isThisPrimary
                  ? selectedRoom.character_b_url
                  : null,
            character_a_desc:
              movieItem.character_a_desc !== undefined
                ? movieItem.character_a_desc
                : isThisPrimary
                  ? selectedRoom.character_a_desc || ""
                  : "",
            character_b_desc:
              movieItem.character_b_desc !== undefined
                ? movieItem.character_b_desc
                : isThisPrimary
                  ? selectedRoom.character_b_desc || ""
                  : "",
            reference_images:
              movieItem.reference_images !== undefined
                ? movieItem.reference_images
                : isThisPrimary
                  ? selectedRoom.reference_images || []
                  : [],
            turns: mergedTurns,
          };
        });
      }

      // Deduplicate by movie id and clear legacy scene URLs saved as final cuts.
      const seenIds = new Set<string>();
      list = list
        .filter((m) => {
          if (seenIds.has(m.id)) return false;
          seenIds.add(m.id);
          return true;
        })
        .map((m) => {
          const reqScenes = movieSceneCount(m.project_type, m.scene_count);
          const movieTurns = Array.isArray(m.turns) ? m.turns : [];
          const movieBlocks = Array.isArray(m.block_video_urls)
            ? m.block_video_urls
            : [];
          const doneTurnsCount = movieTurns.filter((t) =>
            Boolean(t.clip_video_url),
          ).length;
          const doneBlocksCount = movieBlocks.filter(Boolean).length;
          const doneClips = Math.max(doneTurnsCount, doneBlocksCount);
          const hasStitchedMaster =
            hasFinalStitch(m) || isStitchedMasterUrl(m.master_watermarked_url);
          // A partial movie can keep a final cut when it has an explicit master.
          if (doneClips < reqScenes && !hasStitchedMaster) {
            return {
              ...m,
              final_video_url: null,
              master_video_url: null,
            };
          }
          return m;
        });

      // Clear legacy contaminated master stitch URLs when multiple movies share the exact same URL
      if (list.length > 1) {
        const seenUrls = new Set<string>();
        // Process from newest (index 0) to oldest
        list = list.map((m) => {
          const url = m.master_video_url;
          if (url && url !== "master_stitched_playlist") {
            if (seenUrls.has(url)) {
              // Stale duplicate URL from older movie overwritten by newer movie!
              return {
                ...m,
                master_video_url: null,
                final_video_url: null,
              };
            }
            // Also sanitize if a secondary movie has the root room master_film.mp4 without /movies/${m.id}
            if (
              m.id !== selectedRoom.id &&
              url.includes(`/rooms/${selectedRoom.id}/master_film.mp4`) &&
              !url.includes(`/movies/${m.id}/`)
            ) {
              return {
                ...m,
                master_video_url: null,
                final_video_url: null,
              };
            }
            seenUrls.add(url);
          }
          return m;
        });
      }

      const storeState = useRoomStore.getState();
      const now = Date.now();
      list = list.map((movie) => {
        const datedMovie =
          hasFinalStitch(movie) && !parsedTime(movie.final_stitch_at)
            ? { ...movie, final_stitch_at: new Date(now).toISOString() }
            : movie;
        return refreshShortMovieVideos(datedMovie, now);
      });
      const roomMovieId = selectedRoom.movie_id || selectedRoom.id;
      const roomRenderedAt = parsedTime(selectedRoom.last_scene_rendered_at);
      const roomScenesExpired =
        roomRenderedAt !== null && now >= roomRenderedAt + 7 * DAY_MS;
      const roomHasMaster =
        (masterVideoExpirationTime(selectedRoom.final_stitch_at) ?? Infinity) >
          now &&
        (isStitchedMasterUrl(selectedRoom.master_video_url) ||
          isStitchedMasterUrl(selectedRoom.master_watermarked_url) ||
          (Boolean(selectedRoom.final_stitch_at) &&
            hasVideoUrl(selectedRoom.final_video_url)));
      const roomHasScenes =
        !roomScenesExpired &&
        Array.isArray(selectedRoom.block_video_urls) &&
        selectedRoom.block_video_urls.some(hasVideoUrl);
      const roomHasVideo = roomHasMaster || roomHasScenes;
      const expiredMovieIds: string[] = [];
      list = list.filter((movie) => {
        const expiresAt = emptyShortMovieExpiresAt(movie);
        const sceneExpiry = sceneVideoExpiresAt(movie);
        const scenesExpired = sceneExpiry !== null && now >= sceneExpiry;
        const masterExpiry = masterVideoExpirationTime(movie.final_stitch_at);
        const masterExpired = masterExpiry !== null && now >= masterExpiry;
        const isGeneratingThisMovie =
          storeState.isGenerating &&
          (storeState.generatingMovieId || storeState.activeRoom?.movie_id) ===
            movie.id;
        const hasRoomVideo = movie.id === roomMovieId && roomHasVideo;
        if (
          !isGeneratingThisMovie &&
          movie.project_type === "friends_highlights" &&
          scenesExpired
        ) {
          expiredMovieIds.push(movie.id);
          return false;
        }
        if (
          !isGeneratingThisMovie &&
          movie.project_type !== "friends_highlights" &&
          masterExpired &&
          !hasShortMovieVideo(movie)
        ) {
          expiredMovieIds.push(movie.id);
          return false;
        }
        if (
          expiresAt === null ||
          now < expiresAt ||
          hasShortMovieVideo(movie) ||
          hasRoomVideo ||
          isGeneratingThisMovie
        ) {
          return true;
        }
        expiredMovieIds.push(movie.id);
        return false;
      });

      // Story continuity is persisted per movie and shared with the crew.
      const { data: storyRows, error: storyError } = await supabase
        .from("micro_scene_stories")
        .select("*")
        .eq("room_id", selectedRoom.id);
      if (!storyError && storyRows) {
        const stories = new Map(
          storyRows.map((story) => [story.movie_id, story]),
        );
        const hasPrimaryMovieMedia = Boolean(
          selectedRoom.master_video_url ||
          selectedRoom.final_video_url ||
          selectedRoom.block_video_urls?.some(Boolean),
        );
        // A stale AsyncStorage entry must not resurrect a deleted database movie.
        // Older Friends Highlights and a primary room movie with room-level media
        // do not require a micro_scene_stories row.
        list = list.filter(
          (movie) =>
            stories.has(movie.id) ||
            movie.project_type === "friends_highlights" ||
            (movie.id === selectedRoom.id && hasPrimaryMovieMedia) ||
            !["micro_scene", "friend_scene"].includes(movie.project_type),
        );
        // Reconstruct movies and their assignments created on another crew member's device.
        for (const story of storyRows) {
          if (
            !["micro_scene", "friend_scene"].includes(story.project_type) ||
            list.some((movie) => movie.id === story.movie_id)
          )
            continue;
          const savedDates = Object.values(story.scene_clips || {}).map(
            (turn: any) => parsedTime(turn.generated_at) || 0,
          );
          const lastActivity = Math.max(
            parsedTime(story.created_at) || 0,
            ...savedDates,
          );
          const storedMasterExpiresAt = masterVideoExpirationTime(
            story.final_cut?.final_stitch_at,
          );
          const hasStoredMaster =
            hasVideoUrl(story.final_cut?.master_video_url) &&
            storedMasterExpiresAt !== null &&
            storedMasterExpiresAt > now;
          if (
            !hasStoredMaster &&
            lastActivity + EMPTY_SHORT_MOVIE_LIFETIME_MS <= now
          )
            continue;
          const sceneInputs = story.scene_inputs || {};
          const savedPrompts = Object.entries(sceneInputs)
            .map(([scene, prompt]) => ({
              turn_index: Number(scene),
              scene_text: typeof prompt === "string" ? prompt : "",
            }))
            .filter(
              (turn) =>
                Number.isInteger(turn.turn_index) && turn.turn_index > 0,
            );
          list.push({
            id: story.movie_id,
            title: movieAnalysisTitle(story) || story.seed_text,
            project_type: story.project_type,
            scene_count: 4,
            duration_mode: "30s",
            genre: selectedRoom.genre,
            created_at: story.created_at,
            turns: savedPrompts,
            story,
          });
        }
        list = list.map((movie) => {
          const story = stories.get(movie.id) || movie.story || null;
          if (!story) return movie;
          const savedScenes = Object.values(
            story.scene_clips || {},
          ) as StoryTurn[];
          if (story.project_type !== "friend_scene" && savedScenes.length === 0)
            return { ...movie, story };
          const latestRenderedAt = Math.max(
            0,
            ...savedScenes.map((turn) => parsedTime(turn.generated_at) || 0),
          );
          if (latestRenderedAt && latestRenderedAt + 7 * DAY_MS <= now)
            return {
              ...movie,
              story,
              turns: [],
              block_video_urls: [],
            };
          const turnsByScene = new Map(
            (movie.turns || []).map((turn) => [turn.turn_index, turn]),
          );
          for (const turn of savedScenes) {
            const localTurn = turnsByScene.get(turn.turn_index);
            if (
              !localTurn?.generated_at ||
              !turn.generated_at ||
              turn.generated_at >= localTurn.generated_at
            ) {
              turnsByScene.set(turn.turn_index, turn);
            }
          }
          const movieTurns = [...turnsByScene.values()].sort(
            (a, b) => a.turn_index - b.turn_index,
          );
          return {
            ...movie,
            story,
            ...(story.final_cut != null
              ? {
                  ...story.final_cut,
                  master_video_url:
                    (masterVideoExpirationTime(
                      story.final_cut.final_stitch_at,
                    ) ?? 0) > now
                      ? story.final_cut.master_video_url || null
                      : null,
                  final_video_url:
                    (masterVideoExpirationTime(
                      story.final_cut.final_stitch_at,
                    ) ?? 0) > now
                      ? story.final_cut.final_video_url || null
                      : null,
                  master_watermarked_url:
                    (masterVideoExpirationTime(
                      story.final_cut.final_stitch_at,
                    ) ?? 0) > now
                      ? story.final_cut.master_watermarked_url || null
                      : null,
                  final_stitch_at: story.final_cut.final_stitch_at || null,
                  final_stitch_skipped: false,
                }
              : {}),
            ...(story.project_type === "friend_scene"
              ? { project_type: "friend_scene" as const, scene_count: 4 }
              : {}),
            turns: movieTurns,
            ...(latestRenderedAt
              ? {
                  last_scene_rendered_at: new Date(
                    latestRenderedAt,
                  ).toISOString(),
                  video_expires_at: new Date(
                    latestRenderedAt + 7 * DAY_MS,
                  ).toISOString(),
                }
              : {}),
            block_video_urls: Array.from(
              {
                length:
                  story.project_type === "friend_scene"
                    ? 4
                    : Math.max(4, movie.scene_count || 0),
              },
              (_, index) =>
                movieTurns.find((turn) => turn.turn_index === index + 1)
                  ?.clip_video_url ||
                movie.block_video_urls?.[index] ||
                "",
            ),
          };
        });
      }

      const deletedIdsBeforeSave = deletedShortMovieIdsRef.current.get(
        selectedRoom.id,
      );
      if (deletedIdsBeforeSave?.size) {
        list = list.filter((movie) => !deletedIdsBeforeSave.has(movie.id));
      }
      // Persist the sanitized list
      list.sort(
        (left, right) =>
          (parsedTime(right.created_at) || 0) -
          (parsedTime(left.created_at) || 0),
      );
      await AsyncStorage.setItem(storageKey, JSON.stringify(list));

      if (expiredMovieIds.length > 0) {
        await Promise.all(
          expiredMovieIds.map((movieId) =>
            AsyncStorage.removeItem(
              `@cinerelay_movie_chars_${selectedRoom.id}_${movieId}`,
            ).catch((err) =>
              console.warn("Failed to remove expired movie cache:", err),
            ),
          ),
        );
        if (
          storeState.activeRoom?.id === selectedRoom.id &&
          expiredMovieIds.includes(storeState.activeRoom.movie_id || "")
        ) {
          useRoomStore.setState({ turns: [], extractedFrames: [] });
        }
      }

      setShortMovies((prev) => {
        if (JSON.stringify(prev) === JSON.stringify(list)) {
          return prev;
        }
        return list;
      });
      setSelectedMovieId((prev) => {
        const pendingMovieId = creatingMovieSelectionRef.current;
        if (pendingMovieId && list.some((movie) => movie.id === pendingMovieId))
          creatingMovieSelectionRef.current = null;
        if (prev && prev === pendingMovieId) return prev;
        if (prev && list.some((m) => m.id === prev)) return prev;
        return list[0]?.id || null;
      });
    } catch (err) {
      console.warn("Failed to load short movies:", err);
    }
  }, [
    selectedRoom?.id,
    selectedRoom?.final_video_url,
    selectedRoom?.master_video_url,
    selectedRoom?.master_watermarked_url,
    selectedRoom?.movie_id,
    selectedRoom?.video_expired,
    selectedRoom?.project_type,
    selectedRoom?.final_stitch_at,
    selectedRoom?.last_scene_rendered_at,
    selectedRoom?.video_expires_at,
    selectedRoom?.title,
    selectedRoom?.character_a_url,
    selectedRoom?.character_b_url,
    selectedRoom?.character_a_desc,
    selectedRoom?.character_b_desc,
    (selectedRoom?.reference_images || []).join(","),
    (selectedRoom?.block_video_urls || []).join(","),
  ]);

  useEffect(() => {
    loadShortMoviesForRoom();
  }, [loadShortMoviesForRoom]);

  // Results are authoritative in Postgres, including after the app was killed.
  useEffect(() => {
    void loadShortMoviesForRoom();
  }, [backgroundJobs, loadShortMoviesForRoom]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void fetchUserRooms();
        void loadShortMoviesForRoom();
      }
    });
    return () => subscription.remove();
  }, [loadShortMoviesForRoom, fetchUserRooms]);

  useEffect(() => {
    const now = Date.now();
    const nextExpiry = shortMovies.reduce<number | null>((nearest, movie) => {
      const expiries = [
        sceneVideoExpiresAt(movie),
        masterVideoExpirationTime(movie.final_stitch_at),
        hasShortMovieVideo(movie) ? null : emptyShortMovieExpiresAt(movie),
      ];
      return expiries.reduce<number | null>(
        (next, expiresAt) =>
          expiresAt !== null && expiresAt > now
            ? next === null
              ? expiresAt
              : Math.min(next, expiresAt)
            : next,
        nearest,
      );
    }, null);
    if (nextExpiry === null) return;

    const timer = setTimeout(
      () => void loadShortMoviesForRoom(),
      Math.max(0, Math.min(nextExpiry - Date.now(), 2_147_483_647)),
    );
    return () => clearTimeout(timer);
  }, [shortMovies, loadShortMoviesForRoom, isGenerating]);

  useFocusEffect(
    useCallback(() => {
      let isFocused = true;
      loadShortMoviesForRoom();
      const roomId = selectedRoom?.id;
      const userId = currentUser?.id;
      if (roomId && userId && !useRoomStore.getState().isGenerating) {
        void (async () => {
          try {
            const keys = (await AsyncStorage.getAllKeys()).filter(
              (key) =>
                key.startsWith(`${GENERATION_PENDING_PREFIX}${roomId}_`) &&
                key.endsWith("_scene"),
            );
            const records = await AsyncStorage.multiGet(keys);
            for (const [key, raw] of records) {
              if (!raw) continue;
              let pending: any;
              try {
                pending = JSON.parse(raw);
              } catch {
                await AsyncStorage.removeItem(key);
                continue;
              }
              if (
                pending.userId !== userId ||
                typeof pending.startedAt !== "number" ||
                Date.now() - pending.startedAt >= GENERATION_PENDING_LIFETIME_MS
              ) {
                await AsyncStorage.removeItem(key);
                continue;
              }
              const body = pending.body;
              if (
                !isFocused ||
                body?.roomId !== roomId ||
                typeof body?.requestId !== "string" ||
                !body?.room ||
                resumedRequestIdRef.current === body.requestId ||
                useRoomStore.getState().isGenerating
              )
                continue;
              resumedRequestIdRef.current = body.requestId;
              void useRoomStore
                .getState()
                .startMediaGeneration(
                  roomId,
                  body.blockIndex || 1,
                  false,
                  pending.sceneIndex || body.turnIndex,
                  body.room,
                  body.turns,
                );
              break;
            }
          } catch (error) {
            console.warn("Could not resume pending scene generation:", error);
          }
        })();
      }
      return () => {
        isFocused = false;
        resumedRequestIdRef.current = null;
      };
    }, [loadShortMoviesForRoom, selectedRoom?.id, currentUser?.id]),
  );

  // Currently selected short movie
  const cachedCurrentMovie = shortMovies.find(
    (m) => m.id === selectedMovieId,
  ) ||
    shortMovies[0] || {
      id: selectedRoom?.id || "default_movie",
      title: selectedRoom?.title || "Movie 1",
      project_type: selectedRoom?.project_type || "micro_scene",
      scene_count: selectedRoom?.scene_count,
      duration_mode: selectedRoom?.duration_mode || "30s",
      genre: selectedRoom?.genre,
      created_at: selectedRoom?.created_at || new Date().toISOString(),
      final_video_url: null,
      master_video_url: null,
      character_a_url: selectedRoom?.character_a_url,
      character_b_url: selectedRoom?.character_b_url,
      character_a_desc: selectedRoom?.character_a_desc,
      character_b_desc: selectedRoom?.character_b_desc,
      reference_images: selectedRoom?.reference_images,
      last_scene_rendered_at: selectedRoom?.last_scene_rendered_at,
      video_expires_at: selectedRoom?.video_expires_at,
      turns: [],
    };
  const currentMovie: ShortMovieItem =
    selectedRoom && cachedCurrentMovie.id === selectedRoom.id
      ? {
          ...cachedCurrentMovie,
          ...latestSceneExpiration(cachedCurrentMovie, selectedRoom),
        }
      : cachedCurrentMovie;
  const isIntroImageGenerating =
    generatingIntroMovieIdLocal === currentMovie.id ||
    activeBackgroundJobs.some(
      (job) =>
        job.movie_id === currentMovie.id &&
        (job.kind === "intro" ||
          (job.kind === "story" && !currentMovie.story?.intro_image_url)),
    );
  const isOutroImageGenerating =
    generatingOutroMovieIdLocal === currentMovie.id ||
    activeBackgroundJobs.some(
      (job) =>
        job.movie_id === currentMovie.id &&
        (job.kind === "outro" ||
          (job.kind === "story" && !currentMovie.story?.outro_image_url)),
    );
  const storyCardTypography = getStoryCardTypography(
    currentMovie.story?.blueprint?.genre ||
      currentMovie.genre ||
      selectedRoom?.genre,
  );

  useEffect(() => {
    setExpirationNow(Date.now());
  }, [currentMovie.last_scene_rendered_at]);

  const isSelectedMovieActiveRoom = Boolean(
    selectedRoom &&
    currentMovie.id === selectedRoom.id &&
    shortMovies.length === 1 &&
    Array.isArray(selectedRoom.block_video_urls) &&
    selectedRoom.block_video_urls.length > 0,
  );

  // Merge turns for whichever movie is currently selected.
  // Independent short movies strictly use turns matching their movie or memory turns, while primary room movie merges room turns.
  const activeTurns = React.useMemo(() => {
    const roomBlocks = Array.isArray(selectedRoom?.block_video_urls)
      ? selectedRoom?.block_video_urls
      : [];
    const movieBlocks = Array.isArray(currentMovie?.block_video_urls)
      ? currentMovie?.block_video_urls
      : [];
    const movieTurns = Array.isArray(currentMovie.turns)
      ? currentMovie.turns
      : [];
    const baseTurns = Array.isArray(turns) ? turns : [];
    const b0 =
      movieSceneBlockUrl(
        movieBlocks,
        selectedRoom?.id || "",
        currentMovie.id,
        1,
      ) ||
      (isSelectedMovieActiveRoom
        ? movieSceneBlockUrl(
            roomBlocks,
            selectedRoom?.id || "",
            currentMovie.id,
            1,
          )
        : null);

    // Check if the current in-memory store turns belong to this movie
    const isStoreTurnsMatchingCurrentMovie =
      baseTurns.length > 0 &&
      Boolean(activeRoom?.movie_id && activeRoom.movie_id === currentMovie.id);

    const isGeneratingMovie = generatingMovieId === currentMovie.id;

    const map = new Map<number, any>();
    for (const t of movieTurns) {
      if (t?.turn_index) {
        const isTurnGenerating =
          isGenerating &&
          isGeneratingMovie &&
          (generatingSceneIndex === t.turn_index ||
            activeRoom?.target_scene_index === t.turn_index ||
            activeRoom?.current_block_index === t.turn_index);
        const rawFallback =
          movieSceneBlockUrl(
            movieBlocks,
            selectedRoom?.id || "",
            currentMovie.id,
            t.turn_index,
          ) ||
          (isSelectedMovieActiveRoom
            ? movieSceneBlockUrl(
                roomBlocks,
                selectedRoom?.id || "",
                currentMovie.id,
                t.turn_index,
              )
            : null);
        const fallback =
          t.turn_index > 1 && rawFallback && rawFallback === b0
            ? null
            : rawFallback;
        const isTurnDupB0 =
          t.turn_index > 1 && t.clip_video_url && t.clip_video_url === b0;
        const sceneClip = movieClipUrlForScene(
          t.clip_video_url,
          selectedRoom?.id || "",
          currentMovie.id,
          t.turn_index,
        );
        const safeClip = isTurnGenerating
          ? null
          : isTurnDupB0
            ? null
            : sceneClip || fallback;
        map.set(t.turn_index, { ...t, clip_video_url: safeClip });
      }
    }

    if (isStoreTurnsMatchingCurrentMovie) {
      for (const t of baseTurns) {
        if (t?.turn_index) {
          const existing = map.get(t.turn_index);
          const isTurnGenerating =
            isGenerating &&
            isGeneratingMovie &&
            (generatingSceneIndex === t.turn_index ||
              activeRoom?.target_scene_index === t.turn_index ||
              activeRoom?.current_block_index === t.turn_index);
          const rawFallback =
            movieSceneBlockUrl(
              movieBlocks,
              selectedRoom?.id || "",
              currentMovie.id,
              t.turn_index,
            ) ||
            (isSelectedMovieActiveRoom
              ? movieSceneBlockUrl(
                  roomBlocks,
                  selectedRoom?.id || "",
                  currentMovie.id,
                  t.turn_index,
                )
              : null);
          const fallback =
            t.turn_index > 1 && rawFallback && rawFallback === b0
              ? null
              : rawFallback;
          const isTurnDupB0 =
            t.turn_index > 1 &&
            ((t.clip_video_url && t.clip_video_url === b0) ||
              (existing?.clip_video_url && existing.clip_video_url === b0));
          const candidateClip =
            movieClipUrlForScene(
              t.clip_video_url,
              selectedRoom?.id || "",
              currentMovie.id,
              t.turn_index,
            ) ||
            existing?.clip_video_url ||
            fallback;
          const safeClip = isTurnGenerating
            ? null
            : isTurnDupB0
              ? null
              : candidateClip;
          map.set(t.turn_index, {
            ...existing,
            ...t,
            clip_video_url: safeClip,
            last_frame_url: t.last_frame_url || existing?.last_frame_url,
          });
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => (a.turn_index || 0) - (b.turn_index || 0),
    );
  }, [
    isSelectedMovieActiveRoom,
    turns,
    activeRoom?.movie_id,
    activeRoom?.id,
    activeRoom?.target_scene_index,
    activeRoom?.current_block_index,
    currentMovie.id,
    currentMovie.turns,
    selectedRoom?.block_video_urls,
    currentMovie?.block_video_urls,
    isGenerating,
    generatingSceneIndex,
    generatingMovieId,
  ]);

  const handleGenerateOutroImage = async () => {
    if (!selectedRoom?.id || generatingOutroMovieId) return;
    setGeneratingOutroMovieId(currentMovie.id);
    try {
      const result = await retryMicroSceneOutroImage(
        selectedRoom.id,
        currentMovie.id,
      );
      if (!result.story.outro_image_url) {
        throw new Error(
          "The image service completed without saving an epilogue image.",
        );
      }
      setShortMovies((previous) =>
        previous.map((movie) =>
          movie.id === currentMovie.id
            ? { ...movie, story: result.story }
            : movie,
        ),
      );
      const storageKey = `@cinerelay_short_movies_${selectedRoom.id}`;
      const stored = await AsyncStorage.getItem(storageKey);
      if (stored) {
        const movies: ShortMovieItem[] = JSON.parse(stored);
        await AsyncStorage.setItem(
          storageKey,
          JSON.stringify(
            movies.map((movie) =>
              movie.id === currentMovie.id
                ? { ...movie, story: result.story }
                : movie,
            ),
          ),
        );
      }
    } catch (error) {
      Alert.alert(
        "Epilogue Image Failed",
        error instanceof Error
          ? error.message
          : "Could not generate the epilogue image. Please retry.",
      );
    } finally {
      setGeneratingOutroMovieId(null);
    }
  };

  const handleGenerateIntroImage = async () => {
    if (
      !selectedRoom?.id ||
      !currentMovie.story ||
      generatingIntroMovieId ||
      isGenerating ||
      isStitching
    )
      return;
    setGeneratingIntroMovieId(currentMovie.id);
    try {
      const { story } = await retryMicroSceneIntroImage(
        selectedRoom.id,
        currentMovie.id,
      );
      if (!story.intro_image_url) {
        throw new Error(
          "The image service completed without saving an intro image.",
        );
      }
      setShortMovies((previous) => {
        const updated = previous.map((movie) =>
          movie.id === currentMovie.id ? { ...movie, story } : movie,
        );
        void AsyncStorage.setItem(
          `@cinerelay_short_movies_${selectedRoom.id}`,
          JSON.stringify(updated),
        ).catch((error) =>
          console.warn("Could not cache the changed intro picture:", error),
        );
        return updated;
      });
    } catch (error) {
      Alert.alert(
        "Intro Image Could Not Be Generated",
        error instanceof Error
          ? error.message
          : "Could not generate the intro image. Please retry.",
      );
    } finally {
      setGeneratingIntroMovieId(null);
    }
  };

  const handleSaveIntroTitle = async () => {
    if (!selectedRoom?.id || !currentMovie.story || isSavingIntroTitle) return;
    const title = introTitleInput.trim();
    if (!title) {
      Alert.alert("Title Needed", "Enter a title for the intro picture.");
      return;
    }
    setIsSavingIntroTitle(true);
    try {
      const { story } = await updateMicroSceneIntroTitle(
        selectedRoom.id,
        currentMovie.id,
        title,
      );
      setShortMovies((previous) => {
        const updated = previous.map((movie) =>
          movie.id === currentMovie.id ? { ...movie, story } : movie,
        );
        void AsyncStorage.setItem(
          `@cinerelay_short_movies_${selectedRoom.id}`,
          JSON.stringify(updated),
        ).catch((error) =>
          console.warn("Could not cache the updated intro title:", error),
        );
        return updated;
      });
      setEditingIntroTitleMovieId(null);
    } catch (error) {
      Alert.alert(
        "Title Could Not Be Saved",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setIsSavingIntroTitle(false);
    }
  };

  const handleSaveEpilogue = async () => {
    if (!selectedRoom?.id || !currentMovie.story || isSavingEpilogue) return;
    const epilogue = epilogueInput.trim();
    if (!epilogue) {
      Alert.alert("Epilogue Needed", "Enter text for the outro card.");
      return;
    }
    setIsSavingEpilogue(true);
    try {
      const { story } = await updateMicroSceneEpilogue(
        selectedRoom.id,
        currentMovie.id,
        epilogue,
      );
      setShortMovies((previous) => {
        const updated = previous.map((movie) =>
          movie.id === currentMovie.id ? { ...movie, story } : movie,
        );
        void AsyncStorage.setItem(
          `@cinerelay_short_movies_${selectedRoom.id}`,
          JSON.stringify(updated),
        ).catch((error) =>
          console.warn("Could not cache the updated epilogue:", error),
        );
        return updated;
      });
      setEditingEpilogueMovieId(null);
    } catch (error) {
      Alert.alert(
        "Epilogue Could Not Be Saved",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setIsSavingEpilogue(false);
    }
  };

  // Resolve Admin vs Director Crew Members
  const roomCreatorId = selectedRoom?.created_by;
  const storyCreatorId =
    currentMovie.story?.created_by || selectedRoom?.created_by;
  const introAuthorId =
    currentMovie.story?.intro_title_edited_by || storyCreatorId;
  const epilogueAuthorId =
    currentMovie.story?.epilogue_edited_by || storyCreatorId;
  const cardAuthorUsername = (userId?: string, savedUsername?: string | null) =>
    (userId
      ? members.find((member) => member.user_id === userId)?.profile?.username
      : null) ||
    (userId === currentUser?.id ? currentUser?.username : null) ||
    savedUsername ||
    "a crew member";
  const introAuthorUsername = cardAuthorUsername(
    introAuthorId,
    currentMovie.story?.intro_title_editor_username,
  );
  const epilogueAuthorUsername = cardAuthorUsername(
    epilogueAuthorId,
    currentMovie.story?.epilogue_editor_username,
  );
  const adminMember =
    (roomCreatorId ? members.find((m) => m.user_id === roomCreatorId) : null) ||
    (roomCreatorId && currentUser?.id === roomCreatorId
      ? {
          room_id: selectedRoom?.id || "",
          user_id: currentUser.id,
          joined_at: selectedRoom?.created_at || new Date().toISOString(),
          profile: currentUser,
        }
      : members.length > 0
        ? members[0]
        : null);

  const adminProfile = adminMember?.profile;
  const isAdminSelf = Boolean(
    currentUser?.id && adminMember?.user_id === currentUser.id,
  );

  // Director members (all members except the admin)
  const directorMembers: typeof members = [];
  const seenDirectorIds = new Set<string>();

  members.forEach((m) => {
    if (
      m.user_id &&
      m.user_id !== adminMember?.user_id &&
      !seenDirectorIds.has(m.user_id)
    ) {
      seenDirectorIds.add(m.user_id);
      directorMembers.push(m);
    }
  });

  // If current user is not admin and not yet in directorMembers, ensure they appear as a joined Director
  if (
    currentUser?.id &&
    currentUser.id !== adminMember?.user_id &&
    !seenDirectorIds.has(currentUser.id)
  ) {
    directorMembers.push({
      room_id: selectedRoom?.id || "",
      user_id: currentUser.id,
      joined_at: new Date().toISOString(),
      profile: currentUser,
    });
  }

  const effectiveTotalCrew = Math.max(
    1,
    (adminMember ? 1 : 0) + directorMembers.length,
  );

  const isFriendsHighlights =
    (currentMovie.project_type || selectedRoom?.project_type) ===
    "friends_highlights";

  const isFriendScene =
    currentMovie.project_type === "friend_scene" ||
    currentMovie.story?.project_type === "friend_scene" ||
    (currentMovie.id === selectedRoom?.id &&
      selectedRoom?.project_type === "friend_scene");
  const sceneSeconds = 5;

  // Helper to ensure individual scene clips (like Scene 3) never masquerade as the stitched final cut
  const isIndividualClip = (url: string | null | undefined) => {
    if (!url) return false;
    if (url === "master_stitched_playlist") return false;
    return (
      activeTurns.some((t) => t.clip_video_url === url) ||
      (Array.isArray(selectedRoom?.block_video_urls) &&
        selectedRoom.block_video_urls.includes(url)) ||
      (Array.isArray(currentMovie?.block_video_urls) &&
        currentMovie.block_video_urls.includes(url))
    );
  };

  const isPlayableMasterUrl = (url: string | null | undefined) =>
    Boolean(
      url &&
      /^https?:\/\//.test(url) &&
      !url.includes("master_film_stitched.mp4") &&
      !isIndividualClip(url),
    );

  // activeFinalVideo is valid ONLY when the final stitched cut is explicitly ready for THIS movie
  const hasUrlCollision = Boolean(
    currentMovie.master_video_url &&
    currentMovie.master_video_url !== "master_stitched_playlist" &&
    shortMovies.length > 1 &&
    shortMovies.some(
      (other) =>
        other.id !== currentMovie.id &&
        other.master_video_url &&
        other.master_video_url !== "master_stitched_playlist" &&
        (other.master_video_url === currentMovie.master_video_url ||
          other.final_video_url === currentMovie.master_video_url),
    ),
  );

  const safeMasterUrl = hasUrlCollision ? null : currentMovie.master_video_url;
  const safeFinalUrl = hasUrlCollision ? null : currentMovie.final_video_url;
  const requiredScenes = movieSceneCount(
    currentMovie.project_type,
    currentMovie.scene_count,
  );
  const sourceSceneExpiry = sceneVideoExpiresAt(currentMovie);
  const sourceScenesExpired =
    sourceSceneExpiry !== null && expirationNow >= sourceSceneExpiry;
  const endingSceneHasVideo = Boolean(
    activeTurns.some(
      (turn) =>
        turn.turn_index === requiredScenes && Boolean(turn.clip_video_url),
    ) || currentMovie.block_video_urls?.[requiredScenes - 1],
  );
  const storyCardExpiryBadgeText = sceneStorageLabel({
    videoExpiresAt: currentMovie.video_expires_at,
    lastSceneRenderedAt: currentMovie.last_scene_rendered_at,
    createdAt: currentMovie.created_at,
    now: expirationNow,
  });
  const totalScenesInCarousel = sourceScenesExpired ? 0 : requiredScenes;
  const allScenesCompleted = Array.from(
    { length: requiredScenes },
    (_, i) => i + 1,
  ).every((sceneNum) =>
    activeTurns.some(
      (turn) =>
        turn.turn_index === sceneNum && hasVideoUrl(turn.clip_video_url),
    ),
  );
  const completedSceneCount = Array.from(
    { length: requiredScenes },
    (_, i) => i + 1,
  ).filter((sceneNum) =>
    activeTurns.some(
      (turn) =>
        turn.turn_index === sceneNum && hasVideoUrl(turn.clip_video_url),
    ),
  ).length;
  const hasStoryCards = Boolean(
    currentMovie.story?.intro_image_url && currentMovie.story?.outro_image_url,
  );
  const stitchableSceneCount = activeTurns.filter(
    (turn) =>
      turn.turn_index >= 1 &&
      turn.turn_index <= requiredScenes &&
      hasVideoUrl(turn.clip_video_url) &&
      (turn.user_id
        ? !hiddenMemberIds.includes(turn.user_id)
        : hiddenMemberIds.length === 0),
  ).length;
  const pendingMasterCutDuration =
    stitchableSceneCount * sceneSeconds +
    (hasStoryCards &&
    !hiddenMemberIds.includes(introAuthorId || "") &&
    !hiddenMemberIds.includes(epilogueAuthorId || "")
      ? 4
      : 0);
  const masterCutDuration = currentMovie.final_stitch_scene_indices?.length
    ? currentMovie.final_stitch_scene_indices.length * sceneSeconds +
      (currentMovie.final_stitch_includes_story_cards ? 4 : 0)
    : pendingMasterCutDuration;
  const masterCutLabel = isFriendsHighlights
    ? "All Scenes Master Cut"
    : `${masterCutDuration}s Master Cut`;

  const isPrimaryOnlyMovie =
    isSelectedMovieActiveRoom && shortMovies.length === 1;
  const explicitStitchedVideo =
    (isPlayableMasterUrl(safeMasterUrl) && safeMasterUrl) ||
    (isPlayableMasterUrl(safeFinalUrl) && safeFinalUrl) ||
    (isPrimaryOnlyMovie &&
      isPlayableMasterUrl(selectedRoom?.master_video_url) &&
      selectedRoom?.master_video_url) ||
    (isPrimaryOnlyMovie &&
      isPlayableMasterUrl(selectedRoom?.final_video_url) &&
      selectedRoom?.final_video_url) ||
    null;

  const hasStoredMasterCut =
    isStitchedMasterUrl(currentMovie.master_video_url) ||
    isStitchedMasterUrl(currentMovie.master_watermarked_url) ||
    (Boolean(currentMovie.final_stitch_at) &&
      hasVideoUrl(currentMovie.final_video_url));
  const storySceneTurns = Object.values(currentMovie.story?.scene_clips ?? {});
  const hiddenSceneClipUrls = new Set(
    [
      ...activeTurns
        .filter((turn) => hiddenMemberIds.includes(turn.user_id || ""))
        .map((turn) => turn.clip_video_url),
      ...storySceneTurns
        .filter((turn) => hiddenMemberIds.includes(turn.user_id || ""))
        .map((turn) => turn.clip_video_url),
    ].filter((url): url is string => Boolean(url)),
  );
  const storyCardAuthorIsHidden =
    hiddenMemberIds.includes(introAuthorId || "") ||
    hiddenMemberIds.includes(epilogueAuthorId || "");
  const hiddenSceneIndices = new Set([
    ...activeTurns
      .filter((turn) => hiddenMemberIds.includes(turn.user_id || ""))
      .map((turn) => turn.turn_index),
    ...storySceneTurns
      .filter((turn) => hiddenMemberIds.includes(turn.user_id || ""))
      .map((turn) => turn.turn_index),
  ]);
  const storedSceneIndices =
    currentMovie.final_stitch_scene_indices ??
    (isPrimaryOnlyMovie ? selectedRoom?.final_stitch_scene_indices : null);
  const storedStitchIncludesHiddenScenes = storedSceneIndices
    ? storedSceneIndices.some((index) => hiddenSceneIndices.has(index))
    : [
        ...(currentMovie.block_video_urls ?? []),
        ...(isPrimaryOnlyMovie ? (selectedRoom?.block_video_urls ?? []) : []),
      ].some((url) => hiddenSceneClipUrls.has(url));
  const storedStitchIncludesHiddenStoryCards =
    storyCardAuthorIsHidden &&
    (currentMovie.final_stitch_includes_story_cards ??
      (isPrimaryOnlyMovie
        ? selectedRoom?.final_stitch_includes_story_cards
        : null)) !== false;
  const storedStitchIncludesHiddenContent =
    storedStitchIncludesHiddenScenes || storedStitchIncludesHiddenStoryCards;
  const activeFinalVideo =
    reportedMembersReady &&
    !storedStitchIncludesHiddenContent &&
    explicitStitchedVideo &&
    (allScenesCompleted || hasStoredMasterCut)
      ? explicitStitchedVideo
      : null;
  const hiddenFinalCut = !reportedMembersReady;
  const activeFinalSong = isSelectedMovieActiveRoom
    ? selectedRoom?.final_song_url
    : null;

  const currentMovieClips: string[] = activeTurns
    .filter((t) => t.turn_index >= 1 && t.turn_index <= requiredScenes)
    .map((t) => t.clip_video_url)
    .filter(Boolean) as string[];

  // Keep the carousel focused on the scene being rendered across start and completion.
  const renderTargetRef = useRef<{
    movieId: string;
    sceneIndex: number;
  } | null>(null);
  const carouselFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const prevCarouselGeneratingRef = useRef(isGenerating);
  const prevSelectedMovieIdRef = useRef<string | null>(null);
  const outroAutoRetryMovieIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const scheduleScroll = (x: number, delay: number) => {
      if (carouselFocusTimerRef.current) {
        clearTimeout(carouselFocusTimerRef.current);
      }
      carouselFocusTimerRef.current = setTimeout(() => {
        scenesCarouselScrollRef.current?.scrollTo({ x, animated: true });
        carouselFocusTimerRef.current = null;
      }, delay);
    };
    const focusScene = (sceneIndex: number, movieId: string, delay: number) => {
      if (
        !selectedMovieId ||
        selectedMovieId !== movieId ||
        currentMovie.id !== movieId
      ) {
        return;
      }
      const introIsVisible = Boolean(
        !isFriendsHighlights &&
        reportedMembersReady &&
        !hiddenMemberIds.includes(introAuthorId || "") &&
        currentMovie.story,
      );
      const cardIndex = sceneIndex - 1 + (introIsVisible ? 1 : 0);
      scheduleScroll(
        Math.max(0, cardIndex * (CAROUSEL_CARD_WIDTH + CAROUSEL_CARD_GAP)),
        delay,
      );
    };

    const wasGenerating = prevCarouselGeneratingRef.current;
    const selectedMovieChanged =
      Boolean(selectedMovieId) &&
      selectedMovieId !== prevSelectedMovieIdRef.current;

    if (isGenerating) {
      const sceneIndex =
        generatingSceneIndex ||
        activeRoom?.target_scene_index ||
        activeRoom?.current_block_index ||
        1;
      const movieId =
        generatingMovieId || activeRoom?.movie_id || currentMovie.id;
      const previousTarget = renderTargetRef.current;
      const targetChanged =
        previousTarget?.movieId !== movieId ||
        previousTarget?.sceneIndex !== sceneIndex;
      renderTargetRef.current = { movieId, sceneIndex };

      if (
        (!wasGenerating || targetChanged || selectedMovieChanged) &&
        selectedMovieId === movieId
      ) {
        focusScene(sceneIndex, movieId, 350);
      }
    } else if (wasGenerating) {
      const target = renderTargetRef.current;
      if (target) focusScene(target.sceneIndex, target.movieId, 450);
    } else if (
      selectedMovieChanged &&
      prevSelectedMovieIdRef.current !== null
    ) {
      scheduleScroll(0, 200);
    }

    if (selectedMovieId) prevSelectedMovieIdRef.current = selectedMovieId;
    prevCarouselGeneratingRef.current = isGenerating;
  }, [
    isGenerating,
    generatingSceneIndex,
    generatingMovieId,
    activeRoom?.movie_id,
    activeRoom?.target_scene_index,
    activeRoom?.current_block_index,
    selectedMovieId,
    currentMovie.id,
    currentMovie.story?.intro_image_url,
    introAuthorId,
    isFriendsHighlights,
    hiddenMemberIds,
    reportedMembersReady,
  ]);
  useEffect(
    () => () => {
      if (carouselFocusTimerRef.current) {
        clearTimeout(carouselFocusTimerRef.current);
        carouselFocusTimerRef.current = null;
      }
    },
    [],
  );

  const canCreateNewMovie =
    !activeSetupJob &&
    !isGenerating &&
    !isStitching &&
    Boolean(selectedRoom) &&
    (shortMovies.length === 0 ||
      (hasRenderedMovieScene(shortMovies[0], selectedRoom!.id) &&
        hasRenderedMovieScene(
          { ...currentMovie, turns: activeTurns },
          selectedRoom!.id,
        )));

  // Fetch user rooms from database on mount or when user changes
  useEffect(() => {
    fetchUserRooms();
  }, [currentUser?.id]);

  // Load selected room turns, members, and details & subscribe to real-time events
  useEffect(() => {
    if (selectedRoom?.id) {
      loadRoomDetails(selectedRoom.id);
      subscribeToRoom(selectedRoom.id);
    }
  }, [selectedRoom?.id]);

  useEffect(() => {
    if (!currentUser?.id) return;
    const channel = supabase
      .channel(`profile_credits_${currentUser.id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
          filter: `id=eq.${currentUser.id}`,
        },
        () => {
          void useAuthStore.getState().refreshProfile();
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [currentUser?.id]);

  const isAnySceneRendering =
    activeTurns.some((t) => Boolean(t) && !t.clip_video_url) || isGenerating;

  // Keep the movie cache fresh during generation. Room and turn updates arrive
  // through the existing realtime subscription, so avoid repeatedly rebuilding
  // all room details while the carousel is visible.
  useEffect(() => {
    if (!selectedRoom?.id || !isAnySceneRendering) return;

    const interval = setInterval(() => {
      loadShortMoviesForRoom();
    }, 3000);

    return () => clearInterval(interval);
  }, [selectedRoom?.id, isAnySceneRendering]);

  // When generation completes, immediately reload short movies and room details
  const prevIsGeneratingRef = useRef(isGenerating);
  useEffect(() => {
    if (prevIsGeneratingRef.current && !isGenerating && selectedRoom?.id) {
      loadShortMoviesForRoom();
      loadRoomDetails(selectedRoom.id);
      const lastSceneHasVideo =
        activeTurns.some(
          (turn) =>
            turn.turn_index === totalScenesInCarousel &&
            Boolean(turn.clip_video_url),
        ) ||
        Boolean(currentMovie.block_video_urls?.[totalScenesInCarousel - 1]);
      const completedTarget = renderTargetRef.current;
      if (
        completedTarget?.movieId === currentMovie.id &&
        completedTarget.sceneIndex >= totalScenesInCarousel &&
        lastSceneHasVideo &&
        !currentMovie.story?.outro_image_url &&
        !outroAutoRetryMovieIdsRef.current.has(currentMovie.id)
      ) {
        outroAutoRetryMovieIdsRef.current.add(currentMovie.id);
        void handleGenerateOutroImage();
      }
    }
    prevIsGeneratingRef.current = isGenerating;
  }, [
    isGenerating,
    selectedRoom?.id,
    currentMovie.story?.intro_image_url,
    currentMovie.story?.outro_image_url,
    currentMovie.id,
    currentMovie.block_video_urls,
    activeTurns,
    handleGenerateOutroImage,
    totalScenesInCarousel,
  ]);

  // Synchronize roomStore turns changes into the short movie cache and shortMovies state immediately
  useEffect(() => {
    if (!selectedRoom?.id || turns.length === 0) return;

    // Strictly sync ONLY if activeRoom has a movie_id explicitly matching the movie being directed
    const targetMovieId = activeRoom?.movie_id;
    if (!targetMovieId) return;

    setShortMovies((prev) => {
      if (prev.length === 0) return prev;
      let hasChanges = false;

      const updated = prev.map((m) => {
        if (m.id === targetMovieId) {
          const currentTurns = m.turns || [];
          const turnMap = new Map<number, any>();
          for (const ct of currentTurns) {
            if (ct?.turn_index) turnMap.set(ct.turn_index, ct);
          }
          for (const st of turns) {
            if (st?.turn_index) {
              const match = turnMap.get(st.turn_index);
              const safeClip =
                st.clip_video_url || match?.clip_video_url || null;
              turnMap.set(st.turn_index, {
                ...(match || {}),
                ...st,
                clip_video_url: safeClip,
                last_frame_url: st.last_frame_url || match?.last_frame_url,
              });
            }
          }
          const mergedTurns = Array.from(turnMap.values()).sort(
            (a, b) => (a.turn_index || 0) - (b.turn_index || 0),
          );

          const prevClips = currentTurns
            .map((t) => t.clip_video_url || "")
            .join(",");
          const nextClips = mergedTurns
            .map((t) => t.clip_video_url || "")
            .join(",");
          const prevFrames = currentTurns
            .map((t) => t.last_frame_url || "")
            .join(",");
          const nextFrames = mergedTurns
            .map((t) => t.last_frame_url || "")
            .join(",");
          if (
            prevClips !== nextClips ||
            prevFrames !== nextFrames ||
            currentTurns.length !== mergedTurns.length
          ) {
            hasChanges = true;
            const newBlocks = Array.isArray(m.block_video_urls)
              ? [...m.block_video_urls]
              : [];
            for (const mt of mergedTurns) {
              if (mt.clip_video_url && mt.turn_index >= 1) {
                newBlocks[mt.turn_index - 1] = mt.clip_video_url;
              }
            }
            return { ...m, turns: mergedTurns, block_video_urls: newBlocks };
          }
        }
        return m;
      });

      if (hasChanges) {
        AsyncStorage.setItem(
          `@cinerelay_short_movies_${selectedRoom.id}`,
          JSON.stringify(updated),
        ).catch(() => {});
        return updated;
      }
      return prev;
    });
  }, [turns, selectedRoom?.id, activeRoom?.movie_id, currentMovie?.id]);

  const handleSelectRoom = (roomId: string) => {
    setSelectedRoomId(roomId);
  };

  // Edit Crew Room title state
  const [isEditRoomTitleModalOpen, setIsEditRoomTitleModalOpen] =
    useState(false);
  const [roomToEdit, setRoomToEdit] = useState<StoryRoom | null>(null);
  const [editRoomTitleText, setEditRoomTitleText] = useState("");

  // Edit or Delete Crew Room on Long Press with action alert (restricted by role)
  const handleLongPressRoom = (room: StoryRoom) => {
    const isHost = Boolean(
      currentUser?.id && room.created_by === currentUser.id,
    );

    if (isHost) {
      // Host / Admin: Can Edit Title or Delete Room
      Alert.alert(
        room.title,
        "Choose an action for this crew room (Host / Admin):",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Edit Title",
            onPress: () => {
              setRoomToEdit(room);
              setEditRoomTitleText(room.title);
              setIsEditRoomTitleModalOpen(true);
            },
          },
          {
            text: "Delete Room",
            style: "destructive",
            onPress: () => handleDeleteRoom(room),
          },
        ],
      );
    } else {
      // Non-Admin Director: Can only Leave Room (cannot edit title or delete)
      Alert.alert(
        room.title,
        "Choose an action for this crew room (Director):",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Leave Room",
            style: "destructive",
            onPress: () => handleLeaveRoom(room),
          },
        ],
      );
    }
  };

  const handleSaveEditedRoomTitle = async () => {
    if (!roomToEdit || !editRoomTitleText.trim()) return;
    const newTitle = editRoomTitleText.trim();
    try {
      await updateRoom(roomToEdit.id, { title: newTitle });
    } catch (err: any) {
      console.warn("Failed to update room title in DB:", err);
    }
    useRoomStore.setState((state) => ({
      userRooms: state.userRooms.map((r) =>
        r.id === roomToEdit.id ? { ...r, title: newTitle } : r,
      ),
      activeRoom:
        state.activeRoom?.id === roomToEdit.id
          ? { ...state.activeRoom, title: newTitle }
          : state.activeRoom,
    }));
    setIsEditRoomTitleModalOpen(false);
    setRoomToEdit(null);
  };

  // Leave Crew Room for non-admin members with confirmation alert
  const handleLeaveRoom = (room: StoryRoom) => {
    Alert.alert(
      "Leave Crew Room",
      `Are you sure you want to leave "${room.title}"? You will be removed from this crew.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Leave Room",
          style: "destructive",
          onPress: async () => {
            try {
              if (selectedRoomId === room.id) {
                const remaining = userRooms.filter((r) => r.id !== room.id);
                setSelectedRoomId(
                  remaining.length > 0 ? remaining[0].id : null,
                );
              }
              await leaveRoom(room.id);
            } catch (err: any) {
              Alert.alert(
                "Error",
                err?.message || "Failed to leave crew room.",
              );
            }
          },
        },
      ],
    );
  };

  // Delete Crew Room on Long Press with confirmation alert (for Host/Admin)
  const handleDeleteRoom = (room: StoryRoom) => {
    if (deletingRoomId) return;
    if (
      (isGenerating && activeRoom?.id === room.id) ||
      (isStitching && selectedRoomId === room.id)
    ) {
      Alert.alert(
        "Please wait",
        "Finish the current video render before deleting this crew room.",
      );
      return;
    }
    Alert.alert(
      "Delete Crew Room",
      `Are you sure you want to delete "${room.title}"? This permanently deletes its short movies, videos, scenes, and members.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeletingRoomId(room.id);
            try {
              await deleteRoom(room.id);
              if (selectedRoomId === room.id) {
                const remaining = userRooms.filter((r) => r.id !== room.id);
                setSelectedRoomId(
                  remaining.length > 0 ? remaining[0].id : null,
                );
              }
            } catch (err: any) {
              Alert.alert(
                "Error",
                err?.message || "Failed to delete crew room.",
              );
            } finally {
              setDeletingRoomId(null);
            }
          },
        },
      ],
    );
  };

  // Edit Short Movie title state
  const [isEditMovieTitleModalOpen, setIsEditMovieTitleModalOpen] =
    useState(false);
  const [movieToEdit, setMovieToEdit] = useState<ShortMovieItem | null>(null);
  const [editMovieTitleText, setEditMovieTitleText] = useState("");

  // Edit or Delete Short Movie on Long Press with action alert
  const handleLongPressShortMovie = (movie: ShortMovieItem) => {
    if (!selectedRoom || deletingMovieId) return;

    Alert.alert(movie.title, "Choose an action for this short movie:", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Edit Title",
        onPress: () => {
          setMovieToEdit(movie);
          setEditMovieTitleText(movie.title);
          setIsEditMovieTitleModalOpen(true);
        },
      },
      {
        text: "Delete Movie",
        style: "destructive",
        onPress: () => handleDeleteShortMovie(movie),
      },
    ]);
  };

  const handleSaveEditedMovieTitle = async () => {
    if (!movieToEdit || !editMovieTitleText.trim() || !selectedRoom) return;
    const newTitle = editMovieTitleText.trim();
    const updated = shortMovies.map((m) =>
      m.id === movieToEdit.id ? { ...m, title: newTitle } : m,
    );
    setShortMovies(updated);

    if (selectedMovieId === movieToEdit.id) {
      updateRoom(selectedRoom.id, { current_scene_title: newTitle }).catch(
        () => {},
      );
    }

    try {
      await AsyncStorage.setItem(
        `@cinerelay_short_movies_${selectedRoom.id}`,
        JSON.stringify(updated),
      );
    } catch (e) {
      console.warn("Failed to save edited movie title:", e);
    }

    setIsEditMovieTitleModalOpen(false);
    setMovieToEdit(null);
  };

  // Delete Short Movie on Long Press with confirmation alert
  const handleDeleteShortMovie = (movie: ShortMovieItem) => {
    if (!selectedRoom) return;

    const storeState = useRoomStore.getState();
    const movieIsGenerating =
      storeState.isGenerating &&
      (!storeState.generatingMovieId ||
        storeState.generatingMovieId === movie.id);
    const movieIsStitching = isStitching && currentMovie.id === movie.id;
    const movieHasActiveJob = activeBackgroundJobs.some(
      (job) => job.movie_id === movie.id,
    );
    if (
      movieIsGenerating ||
      movieIsStitching ||
      movieHasActiveJob ||
      deletingMovieId
    ) {
      Alert.alert(
        "Movie Busy",
        "Wait for this movie's render or stitch to finish before deleting it.",
      );
      return;
    }

    const sceneOneTurns = [
      ...(movie.turns || []),
      ...Object.values(movie.story?.scene_clips || {}),
      ...(currentMovie.id === movie.id ? activeTurns : []),
    ];
    if (
      !hasRenderedMovieScene(
        { ...movie, turns: sceneOneTurns },
        selectedRoom.id,
      )
    ) {
      Alert.alert(
        "Finish Scene 1 First",
        "You can delete this movie after Scene 1 has finished rendering.",
      );
      return;
    }

    const isLastMovie = shortMovies.length <= 1;
    const isPrimaryMovie = movie.id === selectedRoom.id;

    Alert.alert(
      isLastMovie ? "Delete Last Short Movie?" : "Delete Short Movie",
      isLastMovie
        ? `Are you sure you want to delete "${movie.title}"? This will clear all scenes in this movie and allow you to direct a fresh short movie.`
        : `Are you sure you want to delete "${movie.title}"?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setDeletingMovieId(movie.id);
            try {
              const isRemoteRoom =
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                  selectedRoom.id,
                );
              if (isRemoteRoom) {
                await deleteShortMovieVideos(selectedRoom.id, movie.id);
              }

              const updated = shortMovies.filter((m) => m.id !== movie.id);
              const deletedIds =
                deletedShortMovieIdsRef.current.get(selectedRoom.id) ||
                new Set<string>();
              deletedIds.add(movie.id);
              deletedShortMovieIdsRef.current.set(selectedRoom.id, deletedIds);
              setShortMovies(updated);
              if (updated.length === 0) setIsShortMoviesDropdownOpen(false);
              // Persist removal before room/store updates trigger a reload from cache.
              try {
                await AsyncStorage.setItem(
                  `@cinerelay_short_movies_${selectedRoom.id}`,
                  JSON.stringify(updated),
                );
              } catch (cacheError) {
                console.warn(
                  "Failed to save deleted short movie list:",
                  cacheError,
                );
              }

              const deletedMovieWasSelected = selectedMovieId === movie.id;
              const isActiveRoomMovie =
                selectedRoom.movie_id === movie.id ||
                (!selectedRoom.movie_id && movie.id === selectedRoom.id);
              const clearedSceneClaim = isActiveRoomMovie
                ? {
                    active_claim_scene_index: null,
                    active_claim_user_id: null,
                    active_claim_username: null,
                    active_claim_expires_at: null,
                  }
                : {};
              if (
                (isLastMovie || updated.length === 0) &&
                deletedMovieWasSelected
              ) {
                setSelectedMovieId(null);
              } else if (deletedMovieWasSelected) {
                const nextMovie = updated[0];
                setSelectedMovieId(nextMovie?.id || null);
              }

              const clearedRoomMedia: Partial<StoryRoom> = {
                block_video_urls: [],
                final_video_url: null,
                master_video_url: null,
                master_watermarked_url: null,
                final_stitch_at: null,
                final_stitch_scene_indices: null,
                final_stitch_includes_story_cards: null,
                last_scene_rendered_at: null,
                video_expires_at: null,
                video_expired: false,
                ...clearedSceneClaim,
                ...(isLastMovie || updated.length === 0
                  ? { status: "lobby" as const, current_scene_title: null }
                  : {}),
              };
              if (isPrimaryMovie) {
                await updateRoom(selectedRoom.id, clearedRoomMedia);
              }

              const nextMovie = deletedMovieWasSelected ? updated[0] : null;
              const latestState = useRoomStore.getState();
              const currentActiveRoom = latestState.activeRoom;
              if (currentActiveRoom?.id === selectedRoom.id) {
                const nextRoom = nextMovie
                  ? {
                      ...currentActiveRoom,
                      movie_id: nextMovie.id,
                      project_type: nextMovie.project_type,
                      current_scene_title: nextMovie.title,
                      block_video_urls: nextMovie.block_video_urls || [],
                      final_video_url: nextMovie.final_video_url || null,
                      master_video_url: nextMovie.master_video_url || null,
                      master_watermarked_url:
                        nextMovie.master_watermarked_url || null,
                      final_stitch_at: nextMovie.final_stitch_at || null,
                      final_stitch_scene_indices:
                        nextMovie.final_stitch_scene_indices || null,
                      final_stitch_includes_story_cards:
                        nextMovie.final_stitch_includes_story_cards ?? null,
                      ...clearedSceneClaim,
                    }
                  : isPrimaryMovie
                    ? {
                        ...currentActiveRoom,
                        ...clearedRoomMedia,
                        movie_id: selectedRoom.id,
                      }
                    : {
                        ...currentActiveRoom,
                        movie_id: selectedRoom.id,
                        ...clearedSceneClaim,
                      };
                useRoomStore.setState({
                  activeRoom: nextRoom,
                  userRooms: latestState.userRooms.map((room) =>
                    room.id === selectedRoom.id
                      ? { ...room, ...nextRoom }
                      : room,
                  ),
                  turns:
                    nextMovie && Array.isArray(nextMovie.turns)
                      ? nextMovie.turns
                      : [],
                  extractedFrames: [],
                });
              }

              const cacheKeys = await AsyncStorage.getAllKeys();
              const sceneCharacterPrefix = `@cinerelay_scene_char_${selectedRoom.id}_${movie.id}_`;
              await AsyncStorage.multiRemove([
                `@cinerelay_movie_chars_${selectedRoom.id}_${movie.id}`,
                ...cacheKeys.filter((key) =>
                  key.startsWith(sceneCharacterPrefix),
                ),
              ]);
            } catch (err: any) {
              Alert.alert(
                "Error",
                err?.message || "Failed to delete short movie.",
              );
            } finally {
              setDeletingMovieId(null);
            }
          },
        },
      ],
    );
  };

  // Open the room form for each new request from Home.
  const lastCreateRequestRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      route?.params?.openCreate &&
      route.params.createRequestId &&
      route.params.createRequestId !== lastCreateRequestRef.current
    ) {
      lastCreateRequestRef.current = route.params.createRequestId;
      setIsCreateModalOpen(true);
    }
  }, [route?.params?.createRequestId, route?.params?.openCreate]);

  // Stitch any available scenes into a free, watermark-free final cut.
  const handleTriggerManualStitch = async () => {
    if (!selectedRoom || isStitching || isGenerating) return;
    if (!reportedMembersReady) {
      Alert.alert(
        "Checking content",
        "Please wait while crew content visibility is checked.",
      );
      return;
    }
    if (
      hasFinalStitch(currentMovie) &&
      (currentMovie.restitches_used ?? 0) >= 5
    ) {
      Alert.alert(
        "Re-stitch Limit Reached",
        "This short movie has used all 5 free re-stitches.",
      );
      return;
    }

    const hiddenIds = new Set(hiddenMemberIds);
    const clipsToStitch = [...activeTurns]
      .sort((a, b) => a.turn_index - b.turn_index)
      .filter(
        (turn) => turn.turn_index >= 1 && turn.turn_index <= requiredScenes,
      )
      .filter((turn) =>
        turn.user_id ? !hiddenIds.has(turn.user_id) : hiddenIds.size === 0,
      )
      .map((turn) => turn.clip_video_url)
      .filter((url): url is string => Boolean(url));

    if (clipsToStitch.length === 0) {
      Alert.alert(
        "No visible scenes",
        "Render at least one visible scene before stitching.",
      );
      return;
    }

    const isWatermarkedCut = false;
    // Keep empty scene slots so a Scene 4-only cut cannot become Scene 1 on reload.
    const sceneBlocks = Array.from(
      { length: requiredScenes },
      (_, index) =>
        activeTurns.find((turn) => turn.turn_index === index + 1)
          ?.clip_video_url || "",
    );

    try {
      setIsStitching(true);

      let storyCardImages:
        | { introJpegBase64: string; outroJpegBase64: string }
        | undefined;
      const shouldCaptureStoryCards = Boolean(
        !isFriendsHighlights &&
        currentMovie.story?.intro_image_url &&
        currentMovie.story?.outro_image_url &&
        !hiddenIds.has(introAuthorId || "") &&
        !hiddenIds.has(epilogueAuthorId || ""),
      );
      if (shouldCaptureStoryCards) {
        const introCard = introStitchCardRef.current;
        const outroCard = outroStitchCardRef.current;
        if (!introCard || !outroCard) {
          throw new Error(
            "Could not prepare the intro and outro cards. Please reopen the movie and try again.",
          );
        }

        let introCaptureUri: string | undefined;
        let outroCaptureUri: string | undefined;
        setIsCapturingStoryCards(true);
        try {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
          introCaptureUri = await captureRef(introCard, {
            format: "jpg",
            quality: 0.92,
            result: "tmpfile",
          });
          outroCaptureUri = await captureRef(outroCard, {
            format: "jpg",
            quality: 0.92,
            result: "tmpfile",
          });
          const [introJpegBase64, outroJpegBase64] = await Promise.all([
            FileSystem.readAsStringAsync(introCaptureUri, {
              encoding: "base64",
            }),
            FileSystem.readAsStringAsync(outroCaptureUri, {
              encoding: "base64",
            }),
          ]);
          if (
            introJpegBase64.length > 2_000_000 ||
            outroJpegBase64.length > 2_000_000
          ) {
            throw new Error(
              "The intro or outro card screenshot is too large. Please try stitching again.",
            );
          }
          storyCardImages = { introJpegBase64, outroJpegBase64 };
        } finally {
          setIsCapturingStoryCards(false);
          if (introCaptureUri) releaseCapture(introCaptureUri);
          if (outroCaptureUri) releaseCapture(outroCaptureUri);
        }
      }

      const targetMovieId = currentMovie.id;
      const isPrimaryMovie = targetMovieId === selectedRoom.id;

      const roomPayload = {
        ...selectedRoom,
        movie_id: targetMovieId,
        project_type: currentMovie.project_type,
        scene_count: requiredScenes,
        block_video_urls: sceneBlocks,
        is_watermarked: isWatermarkedCut,
      };

      // Invoke orchestrate-media with isFinal = true to trigger FFmpeg master stitch
      const edgeData = await invokeOrchestrateMedia(
        selectedRoom.id,
        Math.ceil(requiredScenes / 3),
        false,
        requiredScenes,
        roomPayload,
        activeTurns,
        true,
        targetMovieId,
        storyCardImages,
      );

      const stitchedUrl = edgeData?.masterVideoUrl;
      if (
        edgeData?.success !== true ||
        !isPlayableMasterUrl(stitchedUrl) ||
        clipsToStitch.includes(stitchedUrl)
      ) {
        throw new Error(
          edgeData?.error || "The video stitch failed. Please try again.",
        );
      }

      if (stitchedUrl) {
        const stitchedAt = new Date().toISOString();
        const sourceVideoExpiresAt =
          edgeData.videoExpiresAt ||
          currentMovie.video_expires_at ||
          selectedRoom.video_expires_at ||
          new Date(Date.now() + 7 * DAY_MS).toISOString();
        // 1. Immediately update Zustand activeRoom and userRooms synchronously ONLY if this is the primary room movie
        if (isPrimaryMovie) {
          const stateActiveRoom = useRoomStore.getState().activeRoom;
          if (stateActiveRoom && stateActiveRoom.id === selectedRoom.id) {
            const completedRoom = {
              ...stateActiveRoom,
              block_video_urls: sceneBlocks,
              master_video_url: stitchedUrl,
              final_video_url: stitchedUrl,
              master_watermarked_url: isWatermarkedCut ? stitchedUrl : null,
              is_watermarked: isWatermarkedCut,
              final_stitch_at: stitchedAt,
              final_stitch_scene_indices: edgeData.includedSceneIndices ?? [],
              final_stitch_includes_story_cards:
                edgeData.finalStitchIncludesStoryCards === true,
              restitches_used: edgeData.restitchesUsed ?? 0,
              final_stitch_skipped: false,
              video_expires_at: sourceVideoExpiresAt,
              video_expired: false,
              status: "completed" as const,
            };
            useRoomStore.setState({
              activeRoom: completedRoom,
              userRooms: useRoomStore
                .getState()
                .userRooms.map((r) =>
                  r.id === selectedRoom.id ? completedRoom : r,
                ),
            });
          }
        }

        // 2. Update short movie item in storage and state for targetMovieId ONLY
        const currentList =
          shortMovies.length > 0 ? shortMovies : [currentMovie];
        const updatedMovies = currentList.map((m) => {
          if (m.id === targetMovieId) {
            return {
              ...m,
              turns: activeTurns,
              block_video_urls: sceneBlocks,
              master_video_url: stitchedUrl,
              final_video_url: stitchedUrl,
              master_watermarked_url: isWatermarkedCut ? stitchedUrl : null,
              is_watermarked: isWatermarkedCut,
              final_stitch_at: stitchedAt,
              final_stitch_scene_indices: edgeData.includedSceneIndices ?? [],
              final_stitch_includes_story_cards:
                edgeData.finalStitchIncludesStoryCards === true,
              restitches_used: edgeData.restitchesUsed ?? 0,
              video_expires_at: sourceVideoExpiresAt,
              empty_since_at: null,
            };
          }
          return m;
        });

        // Immediately update state so carousel renders "Ready" and playable video without delay
        setShortMovies(updatedMovies);

        // Await writing to AsyncStorage so disk state is fully persisted
        const shortMovieKey = `@cinerelay_short_movies_${selectedRoom.id}`;
        try {
          await AsyncStorage.setItem(
            shortMovieKey,
            JSON.stringify(updatedMovies),
          );
        } catch (storageErr) {
          console.warn(
            "Failed to persist stitched movie to storage:",
            storageErr,
          );
        }

        // 3. Await database update in story_rooms ONLY if primary movie
        if (isPrimaryMovie) {
          try {
            await updateRoom(selectedRoom.id, {
              block_video_urls: sceneBlocks,
              master_video_url: stitchedUrl,
              final_video_url: stitchedUrl,
              master_watermarked_url: isWatermarkedCut ? stitchedUrl : null,
              is_watermarked: isWatermarkedCut,
              final_stitch_at: stitchedAt,
              final_stitch_scene_indices: edgeData.includedSceneIndices ?? [],
              final_stitch_includes_story_cards:
                edgeData.finalStitchIncludesStoryCards === true,
              video_expires_at: sourceVideoExpiresAt,
              video_expired: false,
              status: "completed",
            });
          } catch (updateErr) {
            console.warn("Update room completed error:", updateErr);
          }
        }
      }

      if (isPrimaryMovie) {
        await loadRoomDetails(selectedRoom.id);
      }
      await loadShortMoviesForRoom();
    } catch (err: any) {
      console.warn("Manual stitch error:", err);
      try {
        await useAuthStore.getState().refreshProfile();
      } catch (profileError) {
        console.warn(
          "Could not refresh credits after stitch failure:",
          profileError,
        );
      }
      Alert.alert(
        err?.keepPending
          ? "Stitch Status Pending"
          : err?.isGenerationTimeout
            ? "Stitch Timed Out"
            : "Stitch Error",
        err?.keepPending
          ? "We could not confirm this stitch yet. Reopen this room shortly to check the same job."
          : err?.message || "Could not complete master stitch.",
      );
    } finally {
      setIsStitching(false);
    }
  };

  const handleSkipFinalStitch = async () => {
    if (
      !selectedRoom ||
      !isFriendsHighlights ||
      !allScenesCompleted ||
      isGenerating ||
      isStitching ||
      isSkippingFinalStitch
    )
      return;

    const currentList = shortMovies.length > 0 ? shortMovies : [currentMovie];
    const updatedMovies = currentList.map((movie) =>
      movie.id === currentMovie.id
        ? { ...movie, final_stitch_skipped: true }
        : movie,
    );
    setIsSkippingFinalStitch(true);
    try {
      await AsyncStorage.setItem(
        `@cinerelay_short_movies_${selectedRoom.id}`,
        JSON.stringify(updatedMovies),
      );
      setShortMovies(updatedMovies);
    } catch (error) {
      console.warn("Failed to save Friends Highlights stitch skip:", error);
      Alert.alert("Could Not Continue", "Please try again.");
    } finally {
      setIsSkippingFinalStitch(false);
    }
  };

  // Direct video clip download handler for individual 5s scene clips and master stitch
  const handleDownloadMovieClip = (
    videoUrl: string,
    clipTitle: string,
    isWatermarked?: boolean,
    watermarkedUrl?: string | null,
    clipUrls?: string[],
    audioUrl?: string | null,
    autoWatermarked = false,
    isFinalStitch = false,
    exportAction: "save" | "share" = "save",
  ) => {
    if (
      !videoUrl ||
      (!videoUrl.startsWith("http://") &&
        !videoUrl.startsWith("https://") &&
        videoUrl !== "master_stitched_playlist")
    ) {
      Alert.alert(
        "Download Unavailable",
        "No playable video URL is available to download.",
      );
      return;
    }

    const sourceClipUrls =
      clipUrls && clipUrls.length > 0 ? clipUrls : currentMovieClips;

    promptAndSaveVideo({
      videoUrl,
      watermarkedUrl,
      title: clipTitle,
      isWatermarked,
      exportAction,
      roomId: selectedRoom?.id,
      movieId: currentMovie?.id,
      projectType: currentMovie?.project_type,
      clipUrls: sourceClipUrls,
      audioUrl: audioUrl || activeFinalSong,
      autoWatermarked,
      isFinalStitch,
      onStartSaving: () =>
        setDownloadingClipMap((prev) => ({ ...prev, [videoUrl]: true })),
      onFinishSaving: () =>
        setDownloadingClipMap((prev) => ({ ...prev, [videoUrl]: false })),
      onSuccess: () => {
        if (exportAction === "share") return;
        setDownloadedClipMap((prev) => ({ ...prev, [videoUrl]: true }));
        setTimeout(() => {
          setDownloadedClipMap((prev) => ({ ...prev, [videoUrl]: false }));
        }, 3500);
      },
    });
  };

  // Open modal to insert/edit scene title before directing
  const handleOpenDirectFirstSceneModal = () => {
    if (!selectedRoom) return;
    if (!canCreateNewMovie) {
      Alert.alert(
        activeSetupJob
          ? "Movie Setup in Progress"
          : isGenerating || isStitching
            ? "Movie Still Rendering"
            : "Finish Scene 1 First",
        activeSetupJob
          ? "Your short movie is being prepared. Its scenes and pictures will appear here when ready."
          : isGenerating || isStitching
            ? "Please wait for the current render or stitch to finish."
            : "Finish rendering Scene 1 of the current short movie before creating a new movie.",
        [{ text: "Got it" }],
      );
      return;
    }
    // A crew room title describes the room; let each movie title start blank.
    setSceneTitleInput("");
    setIsSceneTitleModalOpen(true);
  };

  // Close modal and clear text box
  const handleCloseSceneTitleModal = () => {
    if (isDirectingScene) return;
    setSceneTitleInput("");
    setIsSceneTitleModalOpen(false);
  };

  // Submit once; the persisted server job owns all subsequent generation.
  const handleConfirmDirectFirstScene = async () => {
    if (!selectedRoom || isDirectingScene || !canCreateNewMovie) return;
    const storyPlot = sceneTitleInput.trim();
    if (!storyPlot) {
      Alert.alert(
        "Plot Needed",
        "Describe the story you want your friends to bring to life.",
      );
      return;
    }
    setIsDirectingScene(true);
    setDirectingProgress("Starting your movie…");
    const movieId =
      shortMovies.length === 0 ? selectedRoom.id : "movie_" + Date.now();
    try {
      await enqueueBackgroundJob("story", {
        roomId: selectedRoom.id,
        movieId,
        storyPlot,
        projectType: "friend_scene",
      });
      deletedShortMovieIdsRef.current.get(selectedRoom.id)?.delete(movieId);
      creatingMovieSelectionRef.current = movieId;
      setSelectedMovieId(movieId);
      setIsSceneTitleModalOpen(false);
      setSceneTitleInput("");
      scenesCarouselScrollRef.current?.scrollTo({ x: 0, animated: false });
    } catch (error) {
      Alert.alert(
        "Could Not Start Movie",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setIsDirectingScene(false);
      setDirectingProgress("");
    }
  };

  // Create room with Admin as only member
  const handleCreateRoomSubmit = async () => {
    if (!newRoomTitle.trim()) {
      Alert.alert(
        "Room Title Required",
        "Please enter a name for your crew room.",
      );
      return;
    }

    try {
      setIsSubmittingNewRoom(true);
      const created = await createRoom(
        newRoomTitle.trim(),
        "Cinematic",
        120,
        "C Major",
        [],
        undefined,
        undefined,
      );

      if (created) {
        setIsCreateModalOpen(false);
        setNewRoomTitle("");
        setSelectedRoomId(created.id);
        await loadRoomDetails(created.id);
      }
    } catch (err: any) {
      Alert.alert(
        "Create Error",
        err?.message || "Failed to create crew room.",
      );
    } finally {
      setIsSubmittingNewRoom(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Bar */}
      <View
        style={[styles.topBar, { paddingTop: Math.max(insets.top + 8, 54) }]}
      >
        <TouchableOpacity
          style={styles.headerTitleRow}
          onPress={onOpenProfileModal}
          activeOpacity={0.7}
        >
          <View style={styles.crewIconBadge}>
            <Image
              source={{
                uri:
                  currentUser?.avatar_url ||
                  defaultDirectorAvatarUrl(currentUser?.id),
              }}
              style={styles.crewTopBarAvatar}
            />
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.headerTitle}>Film Crew</Text>
            <Text style={styles.headerSubtitle}>
              Direct together in real-time
            </Text>
          </View>
        </TouchableOpacity>
        <CreditBadge />
      </View>

      {/* Horizontal Crew Rooms Bar (Sticky and cannot scroll vertically) */}
      <View style={styles.crewBarSection}>
        <View style={styles.crewBarHeaderRow}>
          <Text style={styles.crewBarTitle}>CREW ROOMS</Text>
          <Text style={styles.crewBarSubtitle}>
            Select a room or start a new set
          </Text>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled={true}
          contentContainerStyle={styles.horizontalRoomsList}
        >
          {/* Horizontal Crew Room Cards (Rendered on the left) */}
          {userRooms.map((room) => {
            const isSelected = selectedRoom?.id === room.id;

            return (
              <TouchableOpacity
                key={room.id}
                style={[
                  styles.roomChipCard,
                  isSelected && styles.roomChipCardSelected,
                ]}
                onPress={() => !deletingRoomId && handleSelectRoom(room.id)}
                onLongPress={() => !deletingRoomId && handleLongPressRoom(room)}
                delayLongPress={500}
                disabled={Boolean(deletingRoomId)}
                activeOpacity={0.8}
              >
                {deletingRoomId === room.id ? (
                  <View style={styles.deletingRoomChipContent}>
                    <ActivityIndicator
                      size="small"
                      color={THEME.colors.primary}
                    />
                    <Text style={styles.deletingRoomChipText}>Deleting</Text>
                  </View>
                ) : (
                  <Text style={styles.roomChipTitle} numberOfLines={2}>
                    {room.title}
                  </Text>
                )}
                {isSelected && <View style={styles.activeDotBadge} />}
              </TouchableOpacity>
            );
          })}

          {completedFilms.map((room) => {
            const isSelected = selectedRoom?.id === room.id;

            return (
              <TouchableOpacity
                key={`completed-${room.id}`}
                style={[
                  styles.roomChipCard,
                  isSelected && styles.roomChipCardSelected,
                ]}
                onPress={() => !deletingRoomId && handleSelectRoom(room.id)}
                onLongPress={() => !deletingRoomId && handleLongPressRoom(room)}
                delayLongPress={500}
                disabled={Boolean(deletingRoomId)}
                activeOpacity={0.8}
              >
                {deletingRoomId === room.id ? (
                  <View style={styles.deletingRoomChipContent}>
                    <ActivityIndicator
                      size="small"
                      color={THEME.colors.primary}
                    />
                    <Text style={styles.deletingRoomChipText}>Deleting</Text>
                  </View>
                ) : (
                  <Text style={styles.roomChipTitle} numberOfLines={2}>
                    {room.title}
                  </Text>
                )}
                {isSelected && <View style={styles.activeDotBadge} />}
              </TouchableOpacity>
            );
          })}

          {/* Start New Crew Room Button (Rendered on the right of rooms) */}
          <TouchableOpacity
            style={styles.addRoomCard}
            onPress={() => setIsCreateModalOpen(true)}
            activeOpacity={0.8}
          >
            <View style={styles.addRoomCircle}>
              <Plus size={20} color="#FFF" />
            </View>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView
        style={styles.verticalScrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
        alwaysBounceVertical={false}
        nestedScrollEnabled={true}
        keyboardShouldPersistTaps="handled"
      >
        {/* Selected Room Content Area (Below Horizontal Crew Rooms Bar) */}
        {!selectedRoom ? (
          <View style={styles.emptyStateCard}>
            <Users
              size={36}
              color={THEME.colors.textDim}
              style={{ marginBottom: 12 }}
            />
            <Text style={styles.emptyStateTitle}>No Crew Room Selected</Text>
            <Text style={styles.emptyStateDesc}>
              Start a new crew room to begin directing with friends as the admin
              and add your collaborators!
            </Text>
            <TouchableOpacity
              style={styles.emptyStartBtn}
              onPress={() => setIsCreateModalOpen(true)}
              activeOpacity={0.8}
            >
              <Plus size={16} color="#FFF" style={{ marginRight: 6 }} />
              <Text style={styles.emptyStartBtnText}>Start New Crew Room</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.roomDetailWorkspace}>
            {/* Unified Big Card: Crew Members & Video Generation */}
            <View style={styles.unifiedWorkspaceCard}>
              {/* Top Section: Crew Members */}
              <View style={styles.membersSectionHeader}>
                <View style={styles.membersHeaderLeft}>
                  <Users
                    size={14}
                    color={THEME.colors.primaryLight}
                    style={{ marginLeft: 3 }}
                  />
                  <Text style={styles.membersSectionTitle}>Crew Members</Text>
                  <View style={styles.memberCountBadge}>
                    <Text style={styles.memberCountText}>
                      {effectiveTotalCrew} / {MAX_CREW_MEMBERS}
                    </Text>
                  </View>
                </View>

                {/* Non-Admin Members can easily Leave Room from header */}
                {!isAdminSelf && selectedRoom && (
                  <TouchableOpacity
                    style={styles.leaveRoomHeaderBtn}
                    onPress={() => handleLeaveRoom(selectedRoom)}
                    activeOpacity={0.7}
                  >
                    <LogOut
                      size={13}
                      color="#EF4444"
                      style={{ marginRight: 4 }}
                    />
                    <Text style={styles.leaveRoomHeaderBtnText}>
                      Leave Room
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Members Avatar Row */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                nestedScrollEnabled={true}
                contentContainerStyle={styles.membersAvatarRow}
              >
                {/* Admin Member (Host, always crowned and shown first) */}
                {adminMember && (
                  <View style={styles.memberAvatarCol}>
                    {isAdminSelf ? (
                      <View style={styles.avatarBorderWrapper}>
                        <Image
                          source={{
                            uri:
                              currentUser?.avatar_url ||
                              `https://api.dicebear.com/7.x/bottts/png?seed=${adminMember.user_id || "admin"}`,
                          }}
                          style={styles.memberAvatarImg}
                        />
                        <View style={styles.adminCrownBadge}>
                          <Crown size={10} color="#000" />
                        </View>
                      </View>
                    ) : (
                      <TouchableOpacity
                        onPress={() => setCreditRecipient(adminMember)}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel={`Share a credit with ${adminProfile?.username || "the host"}`}
                      >
                        <View style={styles.avatarBorderWrapper}>
                          <Image
                            source={{
                              uri:
                                adminProfile?.avatar_url ||
                                `https://api.dicebear.com/7.x/bottts/png?seed=${adminMember.user_id || "admin"}`,
                            }}
                            style={styles.memberAvatarImg}
                          />
                          <View style={styles.adminCrownBadge}>
                            <Crown size={10} color="#000" />
                          </View>
                        </View>
                      </TouchableOpacity>
                    )}
                    <Text style={styles.memberNameText} numberOfLines={1}>
                      {adminProfile?.username ||
                        (isAdminSelf
                          ? currentUser?.username || "Host"
                          : "Admin / Host")}
                    </Text>
                    <Text style={styles.memberRoleTag}>
                      {isAdminSelf ? "Host (You)" : "Admin / Host"}
                    </Text>
                  </View>
                )}

                {/* Director Members (Invited and Joined Crew Members) */}
                {directorMembers.map((m, idx) => {
                  const isDirectorSelf = Boolean(
                    currentUser?.id && m.user_id === currentUser.id,
                  );
                  const directorName =
                    m.profile?.username ||
                    (isDirectorSelf
                      ? currentUser?.username || "Director"
                      : `Director ${idx + 2}`);
                  return (
                    <View key={m.user_id || idx} style={styles.memberAvatarCol}>
                      {isDirectorSelf ? (
                        <View style={styles.avatarBorderWrapperMuted}>
                          <Image
                            source={{
                              uri:
                                currentUser?.avatar_url ||
                                `https://api.dicebear.com/7.x/bottts/png?seed=${m.user_id || idx}`,
                            }}
                            style={styles.memberAvatarImg}
                          />
                        </View>
                      ) : (
                        <TouchableOpacity
                          onPress={() => setCreditRecipient(m)}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityLabel={`Share a credit with ${directorName}`}
                        >
                          <View style={styles.avatarBorderWrapperMuted}>
                            <Image
                              source={{
                                uri:
                                  m.profile?.avatar_url ||
                                  `https://api.dicebear.com/7.x/bottts/png?seed=${m.user_id || idx}`,
                              }}
                              style={styles.memberAvatarImg}
                            />
                          </View>
                        </TouchableOpacity>
                      )}
                      <Text style={styles.memberNameText} numberOfLines={1}>
                        {isDirectorSelf
                          ? `${directorName} (You)`
                          : directorName}
                      </Text>
                      <Text style={styles.memberRoleTag}>
                        {isDirectorSelf ? "Director (You)" : "Director"}
                      </Text>
                    </View>
                  );
                })}

                {/* Pending people sit beside the invite icon until a member approves. */}
                {joinRequests.map((request) => (
                  <View key={request.user_id} style={styles.memberAvatarCol}>
                    <View style={styles.avatarBorderWrapperMuted}>
                      <Image
                        source={{
                          uri:
                            request.avatar_url ||
                            `https://api.dicebear.com/7.x/bottts/png?seed=${request.user_id}`,
                        }}
                        style={styles.memberAvatarImg}
                      />
                    </View>
                    <Text style={styles.memberNameText} numberOfLines={1}>
                      {request.username}
                    </Text>
                    <Text style={styles.memberRoleTag}>Wants to join</Text>
                    <View
                      style={{ flexDirection: "row", gap: 8, marginTop: 6 }}
                    >
                      <TouchableOpacity
                        disabled={!!reviewingJoin}
                        onPress={() =>
                          void reviewJoinRequest(request.user_id, true)
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`Approve ${request.username}'s join request`}
                        style={{
                          padding: 8,
                          backgroundColor: "rgba(16,185,129,0.15)",
                          borderRadius: 10,
                          opacity: reviewingJoin ? 0.5 : 1,
                        }}
                      >
                        <Check size={18} color="#10B981" />
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={!!reviewingJoin}
                        onPress={() =>
                          void reviewJoinRequest(request.user_id, false)
                        }
                        accessibilityRole="button"
                        accessibilityLabel={`Reject ${request.username}'s join request`}
                        style={{
                          padding: 8,
                          backgroundColor: "rgba(239,68,68,0.15)",
                          borderRadius: 10,
                          opacity: reviewingJoin ? 0.5 : 1,
                        }}
                      >
                        <X size={18} color="#EF4444" />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
                {/* Quick Add Member Pill */}
                <TouchableOpacity
                  style={[
                    styles.inviteDashedCard,
                    effectiveTotalCrew >= MAX_CREW_MEMBERS && {
                      opacity: 0.5,
                      borderColor: "rgba(255, 255, 255, 0.2)",
                    },
                  ]}
                  onPress={() => {
                    if (effectiveTotalCrew >= MAX_CREW_MEMBERS) {
                      Alert.alert(
                        "Crew Limit Reached",
                        `This crew room has reached the maximum capacity of ${MAX_CREW_MEMBERS} members.`,
                      );
                      return;
                    }
                    setIsInviteModalVisible(true);
                  }}
                  activeOpacity={0.8}
                >
                  <View
                    style={[
                      styles.inviteDashedCircle,
                      effectiveTotalCrew >= MAX_CREW_MEMBERS && {
                        backgroundColor: "rgba(255, 255, 255, 0.05)",
                      },
                    ]}
                  >
                    <UserPlus
                      size={16}
                      color={
                        effectiveTotalCrew >= MAX_CREW_MEMBERS
                          ? "#9CA3AF"
                          : "#A78BFA"
                      }
                    />
                  </View>
                  <Text
                    style={[
                      styles.inviteDashedText,
                      effectiveTotalCrew >= MAX_CREW_MEMBERS && {
                        color: "#9CA3AF",
                      },
                    ]}
                  >
                    {effectiveTotalCrew >= MAX_CREW_MEMBERS
                      ? `Full (${MAX_CREW_MEMBERS}/${MAX_CREW_MEMBERS})`
                      : "Invite"}
                  </Text>
                </TouchableOpacity>
              </ScrollView>

              {/* Divider between Crew Members and Member Video Generation */}
              <View style={styles.workspaceCardDivider} />

              {/* Short Movies Section */}
              <View style={styles.shortMoviesSection}>
                <View style={styles.shortMoviesHeaderRow}>
                  <View style={styles.shortMoviesTitleWrap}>
                    <Film size={17} color="#8B5CF6" />
                    <Text style={styles.shortMoviesTitle}>Short Movies</Text>
                    {shortMovies.length > 0 && (
                      <View style={styles.shortMoviesCountBadge}>
                        <Text style={styles.shortMoviesCountText}>
                          {shortMovies.length}
                        </Text>
                      </View>
                    )}
                  </View>
                  <TouchableOpacity
                    style={
                      canCreateNewMovie
                        ? styles.addShortMovieBtn
                        : styles.addShortMovieBtnLocked
                    }
                    onPress={handleOpenDirectFirstSceneModal}
                    activeOpacity={0.8}
                  >
                    {canCreateNewMovie ? (
                      <>
                        <Plus size={14} color="#FFF" />
                        <Text style={styles.addShortMovieBtnText}>
                          New Movie
                        </Text>
                      </>
                    ) : (
                      <>
                        <Lock size={12} color="#9CA3AF" />
                        <Text style={styles.addShortMovieBtnTextLocked}>
                          {isGenerating || isStitching
                            ? "Rendering..."
                            : activeSetupJob
                              ? "Setting up..."
                              : isFriendsHighlights
                                ? "Finish Scenes"
                                : "Finish Final Cut"}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>

                {pendingMovieSetupJob && shortMovies.length > 0 && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      marginBottom: 12,
                    }}
                  >
                    <ActivityIndicator
                      size="small"
                      color={THEME.colors.primaryLight}
                    />
                    <Text style={styles.shortMovieDropdownHint}>
                      {pendingMovieSetupJob.message ||
                        "Preparing your next short movie…"}
                    </Text>
                  </View>
                )}

                {/* Fixed selected movie with an expandable movie list */}
                {shortMovies.length > 0 ? (
                  <View style={styles.shortMoviesPickerContainer}>
                    <TouchableOpacity
                      style={styles.shortMovieDropdownButton}
                      onPress={() =>
                        setIsShortMoviesDropdownOpen((isOpen) => !isOpen)
                      }
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel={`Selected short movie: ${currentMovie.title}. ${isShortMoviesDropdownOpen ? "Hide" : "Show"} movie list.`}
                    >
                      <View style={styles.shortMovieDropdownLabel}>
                        <Text
                          style={styles.shortMovieDropdownTitle}
                          numberOfLines={1}
                        >
                          {currentMovie.title || "Untitled Short Movie"}
                        </Text>
                        <Text style={styles.shortMovieDropdownHint}>
                          {shortMovies.length} short movies
                        </Text>
                      </View>
                      <ChevronDown
                        size={19}
                        color="#C4B5FD"
                        style={{
                          transform: [
                            {
                              rotate: isShortMoviesDropdownOpen
                                ? "180deg"
                                : "0deg",
                            },
                          ],
                        }}
                      />
                    </TouchableOpacity>

                    {isShortMoviesDropdownOpen && (
                      <View style={styles.shortMovieDropdownMenu}>
                        <ScrollView
                          nestedScrollEnabled
                          showsVerticalScrollIndicator={shortMovies.length > 5}
                          style={{ maxHeight: 240 }}
                        >
                          {shortMovies.map((movie) => {
                            const isSelected = currentMovie.id === movie.id;
                            const isMovieHighlights =
                              (movie.project_type ||
                                selectedRoom?.project_type) ===
                              "friends_highlights";
                            const isCompleted = hasFinalStitch(movie);

                            return (
                              <TouchableOpacity
                                key={movie.id}
                                style={[
                                  styles.shortMovieDropdownItem,
                                  isSelected &&
                                    styles.shortMovieDropdownItemSelected,
                                ]}
                                onPress={() => {
                                  if (deletingMovieId) return;
                                  setSelectedMovieId(movie.id);
                                  setIsShortMoviesDropdownOpen(false);
                                }}
                                onLongPress={() =>
                                  !deletingMovieId &&
                                  handleLongPressShortMovie(movie)
                                }
                                delayLongPress={500}
                                disabled={Boolean(deletingMovieId)}
                                activeOpacity={0.8}
                              >
                                <View style={styles.shortMovieDropdownLabel}>
                                  <Text
                                    style={[
                                      styles.shortMovieDropdownItemTitle,
                                      isSelected &&
                                        (isMovieHighlights
                                          ? styles.shortMovieDropdownItemTitleYellow
                                          : styles.shortMovieDropdownItemTitleSelected),
                                    ]}
                                    numberOfLines={1}
                                  >
                                    {movie.title || "Untitled Short Movie"}
                                  </Text>
                                  {deletingMovieId === movie.id && (
                                    <Text style={styles.shortMovieDropdownHint}>
                                      Deleting…
                                    </Text>
                                  )}
                                </View>
                                {deletingMovieId === movie.id ? (
                                  <ActivityIndicator
                                    size="small"
                                    color={
                                      isMovieHighlights ? "#FDE047" : "#FFF"
                                    }
                                  />
                                ) : isCompleted ? (
                                  <CheckCircle size={15} color="#10B981" />
                                ) : isSelected ? (
                                  <CheckCircle2
                                    size={15}
                                    color={
                                      isMovieHighlights ? "#FBBF24" : "#67E8F9"
                                    }
                                  />
                                ) : null}
                              </TouchableOpacity>
                            );
                          })}
                        </ScrollView>
                      </View>
                    )}
                  </View>
                ) : (
                  <View style={styles.emptyShortMoviesContainer}>
                    <Text style={styles.emptyShortMoviesText}>
                      {pendingMovieSetupJob
                        ? "Your short movie is being prepared."
                        : 'No short movies in this crew room yet. Tap "+ New Movie" to direct your first film!'}
                    </Text>
                  </View>
                )}
              </View>

              {/* Bottom Section: Members video generation */}
              <View style={styles.videoGenSection}>
                <View style={styles.videoGenSectionHeader}>
                  <View style={styles.videoGenTitleWrap}>
                    <Sparkles size={17} color="#8B5CF6" />
                    <Text style={styles.videoGenTitle}>
                      Members Video Generation
                    </Text>
                  </View>
                </View>

                {shortMovies.length === 0 ||
                (pendingMovieSetupJob?.movie_id === currentMovie.id &&
                  !currentMovie.story) ? (
                  <View style={styles.emptyVideoGenPlaceholder}>
                    {pendingMovieSetupJob ? (
                      <ActivityIndicator
                        size="large"
                        color="#F59E0B"
                        style={{ marginBottom: 8 }}
                      />
                    ) : (
                      <Sparkles
                        size={26}
                        color="#F59E0B"
                        style={{ marginBottom: 8 }}
                      />
                    )}
                    <Text style={styles.emptyVideoGenPlaceholderTitle}>
                      {pendingMovieSetupJob
                        ? "Preparing Your Short Movie"
                        : "No Active Short Movie"}
                    </Text>
                    <Text style={styles.emptyVideoGenPlaceholderSub}>
                      {pendingMovieSetupJob
                        ? pendingMovieSetupJob.message ||
                          "Writing the story and preparing your scenes…"
                        : "Start a short movie with your crew to begin turn-based scene generation!"}
                    </Text>
                    {!pendingMovieSetupJob && (
                      <TouchableOpacity
                        style={styles.emptyVideoGenStartBtn}
                        onPress={handleOpenDirectFirstSceneModal}
                        activeOpacity={0.8}
                      >
                        <Plus
                          size={16}
                          color="#FFF"
                          style={{ marginRight: 6 }}
                        />
                        <Text style={styles.emptyVideoGenStartBtnText}>
                          Create Short Movie
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  <ScrollView
                    ref={scenesCarouselScrollRef}
                    horizontal
                    removeClippedSubviews={false}
                    showsHorizontalScrollIndicator={false}
                    nestedScrollEnabled={true}
                    contentContainerStyle={styles.carouselContainer}
                    decelerationRate="fast"
                    snapToInterval={CAROUSEL_CARD_WIDTH + CAROUSEL_CARD_GAP}
                    snapToAlignment="start"
                  >
                    {!isFriendsHighlights &&
                      reportedMembersReady &&
                      !hiddenMemberIds.includes(introAuthorId || "") &&
                      currentMovie.story && (
                        <View
                          style={[
                            styles.carouselSceneCard,
                            {
                              justifyContent: "flex-start",
                              paddingTop: 0,
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.carouselCardHeader,
                              { marginBottom: 0 },
                            ]}
                          >
                            <View style={styles.sceneNumberBadge}>
                              <Text style={styles.sceneNumberText}>INTRO</Text>
                            </View>
                            {selectedRoom &&
                              currentMovie.story.intro_image_url &&
                              introAuthorId && (
                                <ReportButton
                                  label="Report"
                                  target={{
                                    roomId: selectedRoom.id,
                                    movieId: currentMovie.id,
                                    type: "photo",
                                    userId: introAuthorId,
                                    photoSlot: "intro",
                                    label: `${currentMovie.title} — Intro picture`,
                                  }}
                                />
                              )}
                          </View>
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              marginTop: 0,
                              marginBottom: 4,
                              transform: [{ translateY: 12 }],
                            }}
                          >
                            <Text
                              style={[
                                styles.carouselSceneTitle,
                                { marginBottom: 0 },
                              ]}
                              numberOfLines={1}
                            >
                              Intro
                            </Text>
                            {!hasFinalStitch(currentMovie) && !isStitching && (
                              <TouchableOpacity
                                onPress={() => {
                                  setIntroTitleInput(
                                    movieIntroTitle(currentMovie.story) ||
                                      currentMovie.title,
                                  );
                                  setEditingIntroTitleMovieId(currentMovie.id);
                                }}
                                disabled={isSavingIntroTitle}
                                accessibilityRole="button"
                                accessibilityLabel="Edit intro picture title"
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: 4,
                                  paddingHorizontal: 7,
                                  paddingVertical: 5,
                                }}
                              >
                                <Pencil size={12} color="#A5F3FC" />
                                <Text
                                  style={{
                                    color: "#A5F3FC",
                                    fontSize: 11,
                                    fontWeight: "700",
                                  }}
                                >
                                  Edit title
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          {editingIntroTitleMovieId === currentMovie.id && (
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 6,
                                marginBottom: 6,
                              }}
                            >
                              <TextInput
                                value={introTitleInput}
                                onChangeText={setIntroTitleInput}
                                maxLength={80}
                                placeholder="Intro picture title"
                                placeholderTextColor={THEME.colors.textMuted}
                                returnKeyType="done"
                                onSubmitEditing={() =>
                                  void handleSaveIntroTitle()
                                }
                                editable={!isSavingIntroTitle}
                                accessibilityLabel="Intro picture title"
                                style={{
                                  flex: 1,
                                  minHeight: 38,
                                  borderWidth: 1,
                                  borderColor: THEME.colors.border,
                                  borderRadius: THEME.radius.sm,
                                  paddingHorizontal: 9,
                                  color: THEME.colors.text,
                                  backgroundColor: THEME.colors.surfaceSubtle,
                                  fontSize: 13,
                                }}
                              />
                              <TouchableOpacity
                                onPress={() => void handleSaveIntroTitle()}
                                disabled={isSavingIntroTitle}
                                accessibilityRole="button"
                                accessibilityLabel="Save intro picture title"
                                style={{
                                  minHeight: 36,
                                  paddingHorizontal: 10,
                                  borderRadius: THEME.radius.sm,
                                  backgroundColor: "#0891B2",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                {isSavingIntroTitle ? (
                                  <ActivityIndicator
                                    size="small"
                                    color="#FFFFFF"
                                  />
                                ) : (
                                  <Text
                                    style={{
                                      color: "#FFFFFF",
                                      fontSize: 12,
                                      fontWeight: "700",
                                    }}
                                  >
                                    Save
                                  </Text>
                                )}
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() =>
                                  setEditingIntroTitleMovieId(null)
                                }
                                disabled={isSavingIntroTitle}
                                accessibilityRole="button"
                                accessibilityLabel="Cancel title edit"
                                style={{ padding: 7 }}
                              >
                                <X size={16} color={THEME.colors.textMuted} />
                              </TouchableOpacity>
                            </View>
                          )}
                          {introAuthorId && (
                            <Text
                              style={[
                                styles.carouselSceneAuthor,
                                {
                                  marginBottom: 6,
                                  transform: [{ translateY: 12 }],
                                },
                              ]}
                            >
                              {currentMovie.story?.intro_title_edited_by
                                ? "Edited by"
                                : "Generated by"}{" "}
                              {introAuthorUsername}
                            </Text>
                          )}
                          <View
                            style={{
                              flex: 1,
                              width: "100%",
                              justifyContent: "center",
                            }}
                          >
                            {isIntroImageGenerating ? (
                              <View style={styles.carouselRenderingBox}>
                                <ActivityIndicator
                                  size="large"
                                  color="#F59E0B"
                                />
                                <Text style={styles.carouselRenderingTitle}>
                                  Generating intro picture…
                                </Text>
                              </View>
                            ) : currentMovie.story.intro_image_url ? (
                              <TouchableOpacity
                                ref={introStitchCardRef}
                                style={{
                                  width: "100%",
                                  aspectRatio: 16 / 9,
                                  borderRadius: isCapturingStoryCards
                                    ? 0
                                    : THEME.radius.md,
                                  borderWidth: isCapturingStoryCards ? 0 : 1,
                                  borderColor: THEME.colors.border,
                                  overflow: "hidden",
                                  marginVertical: 8,
                                }}
                                activeOpacity={0.9}
                                accessibilityRole="button"
                                accessibilityLabel="View intro picture"
                                onPress={() =>
                                  setPreviewStoryImage({
                                    imageUrl:
                                      currentMovie.story!.intro_image_url!,
                                    title: `${currentMovie.title} — Intro picture`,
                                    prompt:
                                      currentMovie.story?.seed_text?.trim() ||
                                      "",
                                    promptLabel: "PLOT PROMPT",
                                    overlayText:
                                      movieIntroTitle(currentMovie.story) ||
                                      currentMovie.title,
                                  })
                                }
                              >
                                <Image
                                  source={{
                                    uri: currentMovie.story.intro_image_url,
                                  }}
                                  style={StyleSheet.absoluteFill}
                                  resizeMode="contain"
                                />
                                <View
                                  pointerEvents="none"
                                  style={{
                                    position: "absolute",
                                    left: 0,
                                    right: 0,
                                    top: 0,
                                    bottom: 0,
                                    backgroundColor: "rgba(0,0,0,0.32)",
                                    justifyContent: "center",
                                    padding: 12,
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: storyCardTypography.color,
                                      fontSize: 20,
                                      fontWeight: "700",
                                      fontFamily:
                                        storyCardTypography.fontFamily,
                                      letterSpacing:
                                        storyCardTypography.letterSpacing,
                                      textAlign: "center",
                                    }}
                                  >
                                    {movieIntroTitle(currentMovie.story) ||
                                      currentMovie.title}
                                  </Text>
                                </View>
                              </TouchableOpacity>
                            ) : (
                              <View
                                style={{
                                  width: "100%",
                                  aspectRatio: 16 / 9,
                                  borderRadius: THEME.radius.md,
                                  borderWidth: 1,
                                  borderColor: THEME.colors.border,
                                  backgroundColor: THEME.colors.surfaceSubtle,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  padding: 14,
                                }}
                              >
                                <Text style={styles.carouselLockedText}>
                                  The intro picture is missing.
                                </Text>
                                <TouchableOpacity
                                  onPress={() =>
                                    void handleGenerateIntroImage()
                                  }
                                  disabled={
                                    Boolean(generatingIntroMovieId) ||
                                    isGenerating ||
                                    isStitching
                                  }
                                  activeOpacity={0.8}
                                  accessibilityRole="button"
                                  accessibilityLabel="Retry intro picture generation"
                                  style={[
                                    styles.storyImageRetryButton,
                                    (isGenerating || isStitching) && {
                                      opacity: 0.55,
                                    },
                                  ]}
                                >
                                  {generatingIntroMovieId ===
                                  currentMovie.id ? (
                                    <ActivityIndicator
                                      size="small"
                                      color="#10B981"
                                    />
                                  ) : (
                                    <RefreshCw size={14} color="#10B981" />
                                  )}
                                  <Text style={styles.storyImageRetryText}>
                                    {generatingIntroMovieId === currentMovie.id
                                      ? "Generating intro…"
                                      : "Retry intro picture"}
                                  </Text>
                                </TouchableOpacity>
                              </View>
                            )}
                          </View>
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                              marginTop: 6,
                              paddingHorizontal: 4,
                              transform: [{ translateY: -10 }],
                            }}
                          >
                            <Cloud size={12} color="#94A3B8" />
                            <Text
                              style={{
                                fontSize: 11.5,
                                fontWeight: "500",
                                color: "#94A3B8",
                              }}
                            >
                              Cloud Storage • {storyCardExpiryBadgeText}
                            </Text>
                          </View>
                        </View>
                      )}
                    {/* Render the scenes frozen at movie creation. */}
                    {Array.from(
                      { length: totalScenesInCarousel },
                      (_, i) => i + 1,
                    ).map((sceneNum) => {
                      const turn = activeTurns.find(
                        (t) => t.turn_index === sceneNum,
                      );
                      const block0 =
                        movieSceneBlockUrl(
                          currentMovie?.block_video_urls || [],
                          selectedRoom.id,
                          currentMovie.id,
                          1,
                        ) ||
                        (isSelectedMovieActiveRoom
                          ? movieSceneBlockUrl(
                              selectedRoom?.block_video_urls || [],
                              selectedRoom.id,
                              currentMovie.id,
                              1,
                            )
                          : null);
                      const rawBlockFallback =
                        movieSceneBlockUrl(
                          currentMovie?.block_video_urls || [],
                          selectedRoom.id,
                          currentMovie.id,
                          sceneNum,
                        ) ||
                        (isSelectedMovieActiveRoom
                          ? movieSceneBlockUrl(
                              selectedRoom?.block_video_urls || [],
                              selectedRoom.id,
                              currentMovie.id,
                              sceneNum,
                            )
                          : null);
                      const blockFallback =
                        sceneNum > 1 &&
                        rawBlockFallback &&
                        rawBlockFallback === block0
                          ? null
                          : rawBlockFallback;

                      const rawTurnClip = movieClipUrlForScene(
                        turn?.clip_video_url,
                        selectedRoom.id,
                        currentMovie.id,
                        sceneNum,
                      );
                      const sanitizedTurnClip =
                        sceneNum > 1 && rawTurnClip && rawTurnClip === block0
                          ? null
                          : rawTurnClip;

                      const isGeneratingMovie =
                        generatingMovieId === currentMovie.id;

                      // Detect if this scene is currently being rendered
                      const isThisSceneGenerating =
                        isGenerating &&
                        isGeneratingMovie &&
                        (generatingSceneIndex === sceneNum ||
                          activeRoom?.current_block_index === sceneNum ||
                          activeRoom?.target_scene_index === sceneNum);

                      // During active generation, resolvedClip MUST be null so the card displays the rendering spinner!
                      const resolvedClip = isThisSceneGenerating
                        ? null
                        : sanitizedTurnClip || blockFallback || null;
                      const hasClipVideo = Boolean(resolvedClip);
                      const movieCharA =
                        currentMovie.character_a_url !== undefined
                          ? currentMovie.character_a_url
                          : currentMovie.id === selectedRoom.id
                            ? selectedRoom.character_a_url
                            : null;
                      const movieRef0 =
                        (currentMovie.reference_images &&
                          currentMovie.reference_images[0]) ||
                        (currentMovie.id === selectedRoom.id
                          ? selectedRoom.reference_images?.[0]
                          : null);
                      const rawTurnFrame = turn?.last_frame_url;
                      const hasRealTurnFrame =
                        rawTurnFrame && !rawTurnFrame.includes("unsplash.com");
                      const prevTurnForChaining = activeTurns.find(
                        (t) => t.turn_index === sceneNum - 1,
                      );
                      const chainedRefThumb =
                        !isFriendsHighlights &&
                        !isFriendScene &&
                        sceneNum > 1 &&
                        prevTurnForChaining?.last_frame_url
                          ? prevTurnForChaining.last_frame_url
                          : null;
                      const sceneFallbackPhoto = isFriendScene
                        ? currentMovie.story?.intro_image_url
                        : isFriendsHighlights && sceneNum > 1
                          ? null
                          : movieCharA || movieRef0;
                      const thumbUrl = hasRealTurnFrame
                        ? rawTurnFrame
                        : chainedRefThumb || sceneFallbackPhoto || null;
                      const isVoiceAttached = Boolean(
                        turn?.shot_1_audio_url || turn?.shot_2_audio_url,
                      );
                      const isCompleted = Boolean(
                        hasClipVideo || isThisSceneGenerating,
                      );

                      // Different assigned directors may work on different scenes concurrently.
                      const isCurrentActiveTurn = !isCompleted;
                      const moviePrefix =
                        shortMovies.length > 0 && currentMovie.title
                          ? `${currentMovie.title.trim()} `
                          : "";
                      const sceneBreakdown = isFriendScene
                        ? null
                        : movieAnalysisScene(currentMovie.story, sceneNum);
                      const sceneTitleDisplay = `Scene ${sceneNum}${sceneBreakdown ? `: ${sceneBreakdown.title}` : ""}`;

                      const sceneExpiryBadgeText = sceneStorageLabel({
                        videoExpiresAt: currentMovie.video_expires_at,
                        lastSceneRenderedAt:
                          currentMovie.last_scene_rendered_at,
                        createdAt: currentMovie.created_at,
                        now: expirationNow,
                      });

                      const handlePreviewScene = () => {
                        if (!hasClipVideo) return;
                        setPreviewSceneIndex(sceneNum);
                        const savedSceneClip =
                          currentMovie.story?.scene_clips?.[String(sceneNum)];
                        setPreviewTargetUserId(
                          savedSceneClip
                            ? savedSceneClip.user_id || null
                            : currentMovie.id === selectedRoom.id
                              ? turn?.user_id || null
                              : null,
                        );
                        const audio =
                          turn?.audio_segment_url ||
                          turn?.shot_1_audio_url ||
                          activeFinalSong ||
                          null;
                        setPreviewVideoUrl(resolvedClip);
                        setPreviewShot1Url(
                          turn?.shot_1_video_url || resolvedClip || null,
                        );
                        setPreviewShot2Url(turn?.shot_2_video_url || null);
                        setPreviewAudioUrl(audio);
                        setPreviewTitle(
                          `${moviePrefix}Scene ${sceneNum} (${sceneSeconds}s Cut)`,
                        );
                        setPreviewPrompt(
                          currentMovie.story?.scene_inputs?.[
                            String(sceneNum)
                          ]?.trim() ||
                            sceneBreakdown?.video_prompt?.trim() ||
                            "",
                        );
                        setPreviewWatermarked(false);
                        setPreviewIsMasterCut(false);
                      };

                      const handleDirectThisScene = async (
                        isExplicitRetake?: boolean,
                      ) => {
                        const isFriendsMode =
                          (currentMovie.project_type ||
                            selectedRoom.project_type) === "friends_highlights";
                        if (isFriendsMode) {
                          Alert.alert(
                            "Friends Highlights Is Paused",
                            "Video generation is currently available for Micro-Scene and Friend-Scene movies. Existing clips remain available to watch and export.",
                          );
                          return;
                        }

                        if (
                          sceneNum === 1 &&
                          (shortMovies.length === 0 || !currentMovie.title)
                        ) {
                          handleOpenDirectFirstSceneModal();
                          return;
                        }

                        const existingTurnForScene =
                          activeTurns.find((t) => t.turn_index === sceneNum) ||
                          (Array.isArray(currentMovie.turns)
                            ? currentMovie.turns.find(
                                (t: any) => t.turn_index === sceneNum,
                              )
                            : null);
                        const isRetake =
                          isExplicitRetake !== undefined
                            ? isExplicitRetake
                            : Boolean(
                                hasClipVideo ||
                                existingTurnForScene?.clip_video_url,
                              );

                        // Friends Highlights are one-take contributions. A
                        // completed highlight can be watched, but not reopened
                        // through a stale retake route.
                        if (isFriendsMode && (isRetake || hasClipVideo)) return;

                        const currentCredits =
                          useAuthStore.getState().user?.credits_balance ?? 0;
                        if (isRetake && currentCredits < 1) {
                          Alert.alert(
                            "🎬 1 Credit Needed for Retake",
                            `Retaking Scene ${sceneNum} requires 1 credit.`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Get Credits",
                                style: "default",
                                onPress: () =>
                                  usePaywallStore.getState().openPaywall(),
                              },
                            ],
                          );
                          return;
                        }

                        if (!selectedRoom?.id) {
                          Alert.alert(
                            "Claim Failed",
                            "Could not find this crew room. Please reopen it and try again.",
                          );
                          return;
                        }

                        const claimResult = await useRoomStore
                          .getState()
                          .claimScene(
                            selectedRoom.id,
                            sceneNum,
                            currentUser?.username || "Director",
                            currentMovie.id,
                          );
                        if (!claimResult.success) {
                          Alert.alert(
                            claimResult.claimed_by
                              ? "Scene Already Claimed"
                              : "Claim Failed",
                            claimResult.claimed_by
                              ? `Scene ${sceneNum} is currently reserved by @${claimResult.claimed_by}. Only one member can reserve a given scene at a time.`
                              : claimResult.error ||
                                  "Could not reserve this scene. Please try again.",
                          );
                          return;
                        }

                        const isFriendsScene2PlusNew =
                          isFriendsMode && sceneNum > 1;

                        // Original Lead Character Photo strictly for THIS movie (never bleed from Movie 1 or parent room)
                        const targetCharA = isFriendsScene2PlusNew
                          ? null
                          : currentMovie.original_character_a_url ||
                            (!isFrameScreenshot(currentMovie.character_a_url)
                              ? currentMovie.character_a_url
                              : null) ||
                            null;
                        const targetCharB = isFriendScene
                          ? null
                          : isFriendsScene2PlusNew
                            ? null
                            : currentMovie.character_b_url || null;
                        const targetDescA = isFriendsScene2PlusNew
                          ? ""
                          : currentMovie.character_a_desc || "";
                        const targetDescB = isFriendsScene2PlusNew
                          ? ""
                          : currentMovie.character_b_desc || "";

                        // For Scene > 1, chained frame strictly belongs to Scene (sceneNum - 1)
                        const prevTurnIndex = sceneNum - 1;
                        const prevTurnObj =
                          activeTurns.find(
                            (t) => t.turn_index === prevTurnIndex,
                          ) ||
                          (Array.isArray(currentMovie.turns)
                            ? currentMovie.turns.find(
                                (t: any) => t.turn_index === prevTurnIndex,
                              )
                            : null);
                        const chainedLastFrame =
                          prevTurnObj?.last_frame_url &&
                          isFrameScreenshot(prevTurnObj.last_frame_url)
                            ? prevTurnObj.last_frame_url
                            : null;

                        // Scene 1 ALWAYS strictly uses user-uploaded lead character photo
                        // Scene 2 and 3 strictly prioritize the previous scene's extracted last second frame
                        // For Friends Highlights:
                        // - Directing new Scene 2+: starts EMPTY (null)
                        const effectiveSceneCharA = isFriendScene
                          ? currentMovie.story?.intro_image_url || null
                          : isFriendsMode
                            ? sceneNum === 1
                              ? targetCharA
                              : null
                            : sceneNum > 1
                              ? chainedLastFrame || targetCharA || null
                              : targetCharA || null;

                        const targetRefs = isFriendsScene2PlusNew
                          ? []
                          : effectiveSceneCharA
                            ? [effectiveSceneCharA]
                            : currentMovie.reference_images &&
                                currentMovie.reference_images.length > 0
                              ? currentMovie.reference_images
                              : ([effectiveSceneCharA, targetCharB].filter(
                                  Boolean,
                                ) as string[]);

                        // Preserve original_character_a_url and do not overwrite selectedRoom.character_a_url with screenshot
                        if (!isFriendsScene2PlusNew) {
                          updateRoom(selectedRoom.id, {
                            original_character_a_url:
                              isFriendsMode && sceneNum > 1
                                ? selectedRoom.original_character_a_url
                                : targetCharA,
                            character_a_url:
                              sceneNum === 1
                                ? effectiveSceneCharA
                                : targetCharA || selectedRoom.character_a_url,
                            character_b_url: targetCharB,
                            character_a_desc: targetDescA,
                            character_b_desc: targetDescB,
                            reference_images: targetRefs,
                            current_scene_title: currentMovie.title,
                          }).catch((err) =>
                            console.warn("Sync room chars error:", err),
                          );
                        }

                        const movieTurns = Array.isArray(currentMovie.turns)
                          ? currentMovie.turns
                          : [];
                        const roomStoreState = useRoomStore.getState();
                        const storeMovieId =
                          roomStoreState.activeRoom?.movie_id ||
                          roomStoreState.activeRoom?.id;
                        // The room store is shared by every short movie in a
                        // crew room. Never merge its turns into a different
                        // Every later scene continues from the previous scene's last frame.
                        const storeTurns =
                          roomStoreState.activeRoom?.id === selectedRoom.id &&
                          storeMovieId === currentMovie.id
                            ? roomStoreState.turns || []
                            : [];
                        const turnMap = new Map<number, StoryTurn>();
                        for (const st of storeTurns) {
                          if (st?.turn_index) turnMap.set(st.turn_index, st);
                        }
                        for (const mt of movieTurns) {
                          if (mt?.turn_index) {
                            const existing = turnMap.get(mt.turn_index);
                            turnMap.set(mt.turn_index, {
                              ...(existing || {}),
                              ...mt,
                              clip_video_url:
                                mt.clip_video_url ||
                                existing?.clip_video_url ||
                                null,
                              last_frame_url:
                                mt.last_frame_url ||
                                existing?.last_frame_url ||
                                null,
                            });
                          }
                        }
                        const turnsToSet = Array.from(turnMap.values()).sort(
                          (a, b) => a.turn_index - b.turn_index,
                        );
                        if (turnsToSet.length > 0) {
                          useRoomStore.setState({ turns: turnsToSet });
                        }

                        const currentMovieBlocks = Array.isArray(
                          currentMovie.block_video_urls,
                        )
                          ? currentMovie.block_video_urls
                          : [];
                        const currentRoomBlocks = Array.isArray(
                          selectedRoom.block_video_urls,
                        )
                          ? selectedRoom.block_video_urls
                          : [];
                        const mergedBlocks: string[] = [];
                        const maxBlocks = Math.max(
                          currentMovieBlocks.length,
                          currentRoomBlocks.length,
                          sceneNum,
                          requiredScenes,
                        );
                        for (let bi = 0; bi < maxBlocks; bi++) {
                          const mBlock = currentMovieBlocks[bi];
                          const rBlock = currentRoomBlocks[bi];
                          const isMDup =
                            bi > 0 &&
                            mBlock &&
                            mBlock === currentMovieBlocks[0];
                          const isRDup =
                            bi > 0 && rBlock && rBlock === currentRoomBlocks[0];
                          mergedBlocks[bi] =
                            (!isMDup && mBlock) || (!isRDup && rBlock) || "";
                        }

                        onOpenRoom(
                          {
                            ...selectedRoom,
                            movie_id: currentMovie.id,
                            story: currentMovie.story || null,
                            target_scene_index: sceneNum,
                            current_scene_title: currentMovie.title,
                            project_type:
                              currentMovie.project_type ||
                              selectedRoom.project_type,
                            scene_count: requiredScenes,
                            duration_mode:
                              currentMovie.duration_mode ||
                              selectedRoom.duration_mode,
                            genre: currentMovie.genre || selectedRoom.genre,
                            original_character_a_url:
                              isFriendsMode && sceneNum > 1
                                ? null
                                : targetCharA,
                            character_a_url: effectiveSceneCharA,
                            character_b_url: targetCharB,
                            character_a_desc: targetDescA,
                            character_b_desc: targetDescB,
                            reference_images: targetRefs,
                            block_video_urls: mergedBlocks,
                            active_claim_scene_index: sceneNum,
                            active_claim_user_id: currentUser?.id || null,
                            active_claim_username:
                              currentUser?.username || "Director",
                            active_claim_expires_at:
                              claimResult.expires_at || null,
                            is_retake: isRetake,
                          } as any,
                          true,
                          "CrewTab",
                        );
                      };

                      const sceneClaimKey = `${currentMovie.id}:${sceneNum}`;
                      const sceneReservation =
                        selectedRoom?.scene_claims?.[sceneClaimKey];
                      const hasLegacyRoomClaim =
                        currentMovie.id === selectedRoom?.id &&
                        Boolean(
                          selectedRoom?.active_claim_user_id &&
                          (!selectedRoom.active_claim_expires_at ||
                            new Date(
                              selectedRoom.active_claim_expires_at,
                            ).getTime() > Date.now()) &&
                          selectedRoom.active_claim_scene_index === sceneNum,
                        );
                      const reservedUserId =
                        sceneReservation?.user_id ||
                        (hasLegacyRoomClaim
                          ? selectedRoom?.active_claim_user_id
                          : null);
                      const reservedMemberUsername = reservedUserId
                        ? members.find(
                            (member) => member.user_id === reservedUserId,
                          )?.profile?.username
                        : null;
                      const legacyClaimUsername =
                        selectedRoom?.active_claim_user_id === reservedUserId
                          ? selectedRoom?.active_claim_username
                          : null;
                      const turnAuthorUsername =
                        turn?.user_id === reservedUserId
                          ? turn?.author_profile?.username
                          : null;
                      const reservedUsername =
                        reservedMemberUsername ||
                        (reservedUserId === currentUser?.id
                          ? currentUser?.username
                          : null) ||
                        turnAuthorUsername ||
                        sceneReservation?.username ||
                        legacyClaimUsername ||
                        "crew member";
                      const isClaimedByMe = reservedUserId === currentUser?.id;
                      const isClaimedByOther = Boolean(
                        reservedUserId && reservedUserId !== currentUser?.id,
                      );
                      const isThisSceneReserved = Boolean(reservedUserId);
                      const savedSceneClip =
                        currentMovie.story?.scene_clips?.[String(sceneNum)];
                      const sceneOwnerId =
                        turn?.user_id ||
                        savedSceneClip?.user_id ||
                        (currentMovie.id === selectedRoom?.id
                          ? reservedUserId
                          : null);
                      const sceneReportUserId = savedSceneClip
                        ? savedSceneClip.user_id || null
                        : currentMovie.id === selectedRoom?.id
                          ? turn?.user_id || null
                          : null;
                      const referencePhotoReportUserId = savedSceneClip
                        ? savedSceneClip.user_id ||
                          selectedRoom?.created_by ||
                          null
                        : currentMovie.id === selectedRoom?.id
                          ? turn?.user_id || selectedRoom?.created_by || null
                          : null;
                      if (
                        !reportedMembersReady ||
                        (sceneOwnerId && hiddenMemberIds.includes(sceneOwnerId))
                      ) {
                        const sceneOwnerWasReported = Boolean(
                          sceneOwnerId &&
                          reportedMemberIds.includes(sceneOwnerId),
                        );
                        return (
                          <View key={sceneNum} style={styles.carouselSceneCard}>
                            <Text style={styles.sceneNumberText}>
                              SCENE {sceneNum}
                            </Text>
                            <Text style={styles.carouselSceneTitle}>
                              {reportedMembersReady
                                ? "Content hidden"
                                : "Checking content"}
                            </Text>
                            <Text style={{ color: THEME.colors.textMuted }}>
                              {!reportedMembersReady
                                ? "Checking crew content visibility…"
                                : sceneOwnerWasReported
                                  ? "This member's content is hidden for this crew."
                                  : "You blocked this scene's director. Manage blocks in Profile."}
                            </Text>
                          </View>
                        );
                      }
                      return (
                        <View
                          key={sceneNum}
                          style={[
                            styles.carouselSceneCard,
                            { justifyContent: "flex-start" },
                          ]}
                        >
                          {/* Top Header */}
                          <View
                            style={[
                              styles.carouselCardHeader,
                              isCompleted && styles.carouselCardHeaderAtCardTop,
                            ]}
                          >
                            <View style={styles.sceneNumberBadge}>
                              <Text style={styles.sceneNumberText}>
                                SCENE {sceneNum} ({sceneSeconds}s)
                              </Text>
                            </View>
                            {isCompleted ? (
                              hasClipVideo ? null : (
                                <View style={styles.generatingClipBadge}>
                                  <ActivityIndicator
                                    size="small"
                                    color="#F59E0B"
                                  />
                                  <Text style={styles.generatingClipText}>
                                    Rendering
                                  </Text>
                                </View>
                              )
                            ) : isCurrentActiveTurn ? (
                              isClaimedByOther ? (
                                <View
                                  style={[
                                    styles.lockedBadge,
                                    {
                                      backgroundColor:
                                        "rgba(245, 158, 11, 0.2)",
                                      borderColor: "rgba(245, 158, 11, 0.4)",
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.lockedBadgeText,
                                      { color: "#F59E0B" },
                                    ]}
                                  >
                                    RESERVED
                                  </Text>
                                </View>
                              ) : isClaimedByMe ? (
                                <View
                                  style={[
                                    styles.currentTurnBadge,
                                    {
                                      backgroundColor:
                                        "rgba(16, 185, 129, 0.2)",
                                      borderColor: "rgba(16, 185, 129, 0.4)",
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.currentTurnBadgeText,
                                      { color: "#10B981" },
                                    ]}
                                  >
                                    RESERVED BY YOU
                                  </Text>
                                </View>
                              ) : (
                                <View style={styles.currentTurnBadge}>
                                  <Text style={styles.currentTurnBadgeText}>
                                    ON DECK
                                  </Text>
                                </View>
                              )
                            ) : (
                              <View style={styles.lockedBadge}>
                                <Text style={styles.lockedBadgeText}>
                                  LOCKED
                                </Text>
                              </View>
                            )}
                            {selectedRoom && sceneReportUserId && (
                              <ReportButton
                                target={{
                                  roomId: selectedRoom.id,
                                  movieId: currentMovie.id,
                                  type: "scene",
                                  sceneIndex: sceneNum,
                                  userId: sceneReportUserId,
                                  label: sceneTitleDisplay,
                                }}
                                additionalTargets={
                                  turn?.reference_image_urls?.length &&
                                  referencePhotoReportUserId
                                    ? [
                                        {
                                          roomId: selectedRoom.id,
                                          movieId: currentMovie.id,
                                          type: "photo",
                                          sceneIndex: sceneNum,
                                          userId: referencePhotoReportUserId,
                                          photoSlot: "reference",
                                          label: `${sceneTitleDisplay} — Reference picture`,
                                        },
                                      ]
                                    : []
                                }
                              />
                            )}
                            {selectedRoom &&
                              !sceneReportUserId &&
                              turn?.reference_image_urls?.length &&
                              referencePhotoReportUserId && (
                                <ReportButton
                                  target={{
                                    roomId: selectedRoom.id,
                                    movieId: currentMovie.id,
                                    type: "photo",
                                    sceneIndex: sceneNum,
                                    userId: referencePhotoReportUserId,
                                    photoSlot: "reference",
                                    label: `${sceneTitleDisplay} — Reference picture`,
                                  }}
                                />
                              )}
                          </View>

                          <View style={styles.sceneContentGroup}>
                            {/* Current Scene Title */}
                            <View
                              style={[
                                styles.sceneTitleRow,
                                !hasClipVideo &&
                                  styles.sceneTitlePendingSpacing,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.carouselSceneTitle,
                                  styles.sceneTitleRowText,
                                ]}
                                numberOfLines={1}
                              >
                                {sceneTitleDisplay}
                              </Text>
                              {hasClipVideo && resolvedClip ? (
                                <TouchableOpacity
                                  style={styles.sceneTitleExportButton}
                                  activeOpacity={0.8}
                                  disabled={Boolean(
                                    downloadingClipMap[resolvedClip],
                                  )}
                                  onPress={() =>
                                    Alert.alert(
                                      "Export Scene",
                                      "Would you like to share or save this scene?",
                                      [
                                        { text: "Cancel", style: "cancel" },
                                        {
                                          text: "Share",
                                          onPress: () =>
                                            handleDownloadMovieClip(
                                              resolvedClip,
                                              `${moviePrefix}Scene ${sceneNum}`,
                                              Boolean(
                                                turn?.watermarked_clip_url ===
                                                  resolvedClip ||
                                                resolvedClip.includes(
                                                  "_watermarked",
                                                ),
                                              ),
                                              turn?.watermarked_clip_url ||
                                                null,
                                              [resolvedClip],
                                              turn?.audio_segment_url ||
                                                turn?.shot_1_audio_url ||
                                                activeFinalSong ||
                                                null,
                                              true,
                                              false,
                                              "share",
                                            ),
                                        },
                                        {
                                          text: "Save",
                                          onPress: () =>
                                            handleDownloadMovieClip(
                                              resolvedClip,
                                              `${moviePrefix}Scene ${sceneNum}`,
                                              Boolean(
                                                turn?.watermarked_clip_url ===
                                                  resolvedClip ||
                                                resolvedClip.includes(
                                                  "_watermarked",
                                                ),
                                              ),
                                              turn?.watermarked_clip_url ||
                                                null,
                                              [resolvedClip],
                                              turn?.audio_segment_url ||
                                                turn?.shot_1_audio_url ||
                                                activeFinalSong ||
                                                null,
                                              true,
                                            ),
                                        },
                                      ],
                                    )
                                  }
                                >
                                  {downloadingClipMap[resolvedClip] ? (
                                    <ActivityIndicator
                                      size="small"
                                      color="#FFF"
                                    />
                                  ) : (
                                    <Download size={13} color="#FFF" />
                                  )}
                                  <Text style={styles.sceneTitleExportText}>
                                    Export
                                  </Text>
                                </TouchableOpacity>
                              ) : null}
                            </View>
                            {isThisSceneReserved ? (
                              <View style={styles.carouselReservationRow}>
                                <Text
                                  style={styles.carouselReservationLabel}
                                  numberOfLines={1}
                                >
                                  Reserved to{" "}
                                  {reservedUserId === currentUser?.id
                                    ? "you"
                                    : `@${reservedUsername}`}
                                </Text>
                                {reservedUserId !== currentUser?.id &&
                                selectedRoom ? (
                                  <TouchableOpacity
                                    style={styles.nudgeCardHeaderBtn}
                                    activeOpacity={0.75}
                                    onPress={() =>
                                      Alert.alert(
                                        `Nudge @${reservedUsername}`,
                                        "Choose how to send the scene reminder.",
                                        [
                                          { text: "Cancel", style: "cancel" },
                                          {
                                            text: "WhatsApp",
                                            onPress: () =>
                                              void nudgeViaWhatsApp(
                                                selectedRoom,
                                                sceneNum,
                                                reservedUsername,
                                                currentUser?.username,
                                                currentMovie.title,
                                                currentMovie.project_type ||
                                                  selectedRoom.project_type,
                                              ),
                                          },
                                          {
                                            text: "iMessage",
                                            onPress: () =>
                                              void nudgeViaIMessage(
                                                selectedRoom,
                                                sceneNum,
                                                reservedUsername,
                                                currentUser?.username,
                                                currentMovie.title,
                                                currentMovie.project_type ||
                                                  selectedRoom.project_type,
                                              ),
                                          },
                                        ],
                                      )
                                    }
                                  >
                                    <Bell size={11} color="#F59E0B" />
                                    <Text style={styles.nudgeCardHeaderBtnText}>
                                      Nudge
                                    </Text>
                                  </TouchableOpacity>
                                ) : null}
                              </View>
                            ) : null}
                            {/* Video Generated Area Below Scene Title */}
                            {hasClipVideo ? (
                              <>
                                <TouchableOpacity
                                  style={[
                                    styles.carouselThumbWrap,
                                    styles.sceneMediaTopSpacing,
                                  ]}
                                  activeOpacity={0.9}
                                  onPress={handlePreviewScene}
                                >
                                  {thumbUrl ? (
                                    <Image
                                      source={{ uri: thumbUrl }}
                                      style={styles.carouselThumbImg}
                                    />
                                  ) : (
                                    <View style={styles.carouselPlaceholderImg}>
                                      <Film
                                        size={22}
                                        color={THEME.colors.primaryLight}
                                      />
                                    </View>
                                  )}
                                  <View style={styles.thumbOverlay}>
                                    <View style={styles.thumbPlayCircle}>
                                      <Play
                                        size={13}
                                        color="#FFF"
                                        fill="#FFF"
                                      />
                                    </View>
                                    <Text style={styles.thumbText}>
                                      Play {sceneSeconds}s Scene Video
                                    </Text>
                                  </View>
                                </TouchableOpacity>
                              </>
                            ) : isCompleted ? (
                              <View
                                style={[
                                  styles.carouselRenderingBox,
                                  styles.sceneMediaTopSpacing,
                                ]}
                              >
                                <ActivityIndicator
                                  size="small"
                                  color="#F59E0B"
                                />
                                <Text style={styles.carouselRenderingTitle}>
                                  Rendering {sceneSeconds}s Video Cut...
                                </Text>
                              </View>
                            ) : isCurrentActiveTurn ? (
                              isClaimedByOther ? (
                                <>
                                  <View
                                    style={[
                                      styles.sceneMediaTopSpacing,
                                      styles.carouselLockedBox,
                                      {
                                        borderColor: "rgba(245, 158, 11, 0.4)",
                                        backgroundColor:
                                          "rgba(245, 158, 11, 0.08)",
                                        paddingVertical: 16,
                                      },
                                    ]}
                                  >
                                    <View
                                      style={[
                                        styles.carouselLockedIconWrap,
                                        {
                                          backgroundColor:
                                            "rgba(245, 158, 11, 0.2)",
                                        },
                                      ]}
                                    >
                                      <Lock size={16} color="#F59E0B" />
                                    </View>
                                    <Text
                                      style={[
                                        styles.carouselLockedText,
                                        { color: "#F59E0B", fontWeight: "700" },
                                      ]}
                                    >
                                      {`@${reservedUsername} reserved Scene ${sceneNum}`}
                                    </Text>
                                    <Text
                                      style={{
                                        fontSize: 11,
                                        color: "#CBD5E1",
                                        textAlign: "center",
                                        marginTop: 4,
                                        paddingHorizontal: 8,
                                        lineHeight: 15,
                                      }}
                                    >
                                      This crew member is directing this scene.
                                    </Text>
                                  </View>
                                </>
                              ) : isClaimedByMe ? (
                                <>
                                  <TouchableOpacity
                                    style={[
                                      styles.sceneMediaTopSpacing,
                                      styles.carouselDirectActionBox,
                                      {
                                        borderColor: "#10B981",
                                        backgroundColor:
                                          "rgba(16, 185, 129, 0.12)",
                                      },
                                    ]}
                                    activeOpacity={0.85}
                                    onPress={() => handleDirectThisScene(false)}
                                  >
                                    <View
                                      style={[
                                        styles.carouselDirectIconCircle,
                                        {
                                          backgroundColor:
                                            "rgba(16, 185, 129, 0.2)",
                                        },
                                      ]}
                                    >
                                      <Clapperboard size={20} color="#10B981" />
                                    </View>
                                    <Text
                                      style={[
                                        styles.carouselDirectPromptTitle,
                                        { color: "#10B981" },
                                      ]}
                                    >
                                      🎯 Director's Chair Reserved!
                                    </Text>
                                    <Text
                                      style={styles.carouselDirectPromptSub}
                                    >
                                      This scene is assigned to you. Tap to
                                      write script & render {sceneSeconds}s
                                      video.
                                    </Text>
                                  </TouchableOpacity>
                                </>
                              ) : (
                                <>
                                  <TouchableOpacity
                                    style={[
                                      styles.carouselDirectActionBox,
                                      styles.sceneMediaTopSpacing,
                                    ]}
                                    activeOpacity={0.85}
                                    onPress={async () => {
                                      if (
                                        sceneNum === 1 &&
                                        (shortMovies.length === 0 ||
                                          !currentMovie.title)
                                      ) {
                                        handleOpenDirectFirstSceneModal();
                                        return;
                                      }

                                      handleDirectThisScene(false);
                                    }}
                                  >
                                    <View
                                      style={styles.carouselDirectIconCircle}
                                    >
                                      {sceneNum === 1 &&
                                      (shortMovies.length === 0 ||
                                        !currentMovie.title) ? (
                                        <Plus size={22} color="#06B6D4" />
                                      ) : (
                                        <Clapperboard
                                          size={20}
                                          color="#06B6D4"
                                        />
                                      )}
                                    </View>
                                    <Text
                                      style={styles.carouselDirectPromptTitle}
                                    >
                                      {sceneNum === 1 &&
                                      (shortMovies.length === 0 ||
                                        !currentMovie.title)
                                        ? "Tap + New Movie to start"
                                        : `🎬 Direct Scene ${sceneNum}`}
                                    </Text>
                                    <Text
                                      style={styles.carouselDirectPromptSub}
                                    >
                                      {sceneNum === 1 &&
                                      (shortMovies.length === 0 ||
                                        !currentMovie.title)
                                        ? "Tap to name your movie and direct Scene 1"
                                        : `Tap to write and render your ${sceneSeconds}s scene`}
                                    </Text>
                                  </TouchableOpacity>
                                </>
                              )
                            ) : null}
                          </View>

                          {/* Show storage duration only after this scene has a generated clip. */}
                          {hasClipVideo ? (
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 6,
                                marginTop: 6,
                                paddingHorizontal: 4,
                              }}
                            >
                              <Cloud size={12} color="#94A3B8" />
                              <Text
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: "500",
                                  color: "#94A3B8",
                                }}
                              >
                                Cloud Storage • {sceneExpiryBadgeText}
                              </Text>
                            </View>
                          ) : null}

                          {isVoiceAttached && (
                            <View style={styles.voiceAttachedTag}>
                              <Volume2 size={11} color="#10B981" />
                              <Text style={styles.voiceAttachedTagText}>
                                Actor Voice Attached
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })}

                    {!isFriendsHighlights &&
                      reportedMembersReady &&
                      !hiddenMemberIds.includes(epilogueAuthorId || "") &&
                      (Boolean(currentMovie.story?.outro_image_url) ||
                        !sourceScenesExpired ||
                        endingSceneHasVideo) && (
                        <View
                          style={[
                            styles.carouselSceneCard,
                            {
                              justifyContent: "flex-start",
                              paddingTop: 0,
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.carouselCardHeader,
                              { marginBottom: 0 },
                            ]}
                          >
                            <View style={styles.sceneNumberBadge}>
                              <Text style={styles.sceneNumberText}>OUTRO</Text>
                            </View>
                            {currentMovie.story?.outro_image_url &&
                              selectedRoom &&
                              epilogueAuthorId && (
                                <ReportButton
                                  label="Report"
                                  target={{
                                    roomId: selectedRoom.id,
                                    movieId: currentMovie.id,
                                    type: "photo",
                                    userId: epilogueAuthorId,
                                    photoSlot: "outro",
                                    label: `${currentMovie.title} — Outro picture`,
                                  }}
                                />
                              )}
                          </View>
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              marginTop: 0,
                              marginBottom: 4,
                              transform: [{ translateY: 12 }],
                            }}
                          >
                            <Text
                              style={[
                                styles.carouselSceneTitle,
                                { marginBottom: 0 },
                              ]}
                              numberOfLines={1}
                            >
                              Outro
                            </Text>
                            {currentMovie.story &&
                              !hasFinalStitch(currentMovie) &&
                              !isStitching && (
                                <TouchableOpacity
                                  onPress={() => {
                                    setEpilogueInput(
                                      currentMovie.story?.movie_analysis
                                        ?.outro_moral ||
                                        currentMovie.story?.epilogue ||
                                        "",
                                    );
                                    setEditingEpilogueMovieId(currentMovie.id);
                                  }}
                                  disabled={isSavingEpilogue}
                                  accessibilityRole="button"
                                  accessibilityLabel="Edit epilogue before final stitch"
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: 4,
                                    paddingHorizontal: 7,
                                    paddingVertical: 5,
                                  }}
                                >
                                  <Pencil size={12} color="#A5F3FC" />
                                  <Text
                                    style={{
                                      color: "#A5F3FC",
                                      fontSize: 11,
                                      fontWeight: "700",
                                    }}
                                  >
                                    Edit epilogue
                                  </Text>
                                </TouchableOpacity>
                              )}
                          </View>
                          {epilogueAuthorId && (
                            <Text
                              style={[
                                styles.carouselSceneAuthor,
                                {
                                  marginBottom: 6,
                                  transform: [{ translateY: 12 }],
                                },
                              ]}
                            >
                              {currentMovie.story?.epilogue_edited_by
                                ? "Edited by"
                                : "Generated by"}{" "}
                              {epilogueAuthorUsername}
                            </Text>
                          )}
                          {editingEpilogueMovieId === currentMovie.id && (
                            <View style={{ marginBottom: 8, gap: 6 }}>
                              <TextInput
                                value={epilogueInput}
                                onChangeText={setEpilogueInput}
                                maxLength={240}
                                multiline
                                placeholder="Write the lesson for the outro card"
                                placeholderTextColor={THEME.colors.textMuted}
                                editable={!isSavingEpilogue}
                                accessibilityLabel="Outro epilogue text"
                                style={{
                                  minHeight: 62,
                                  borderWidth: 1,
                                  borderColor: THEME.colors.border,
                                  borderRadius: THEME.radius.sm,
                                  paddingHorizontal: 9,
                                  paddingVertical: 8,
                                  color: THEME.colors.text,
                                  backgroundColor: THEME.colors.surfaceSubtle,
                                  fontSize: 13,
                                  textAlignVertical: "top",
                                }}
                              />
                              <View
                                style={{
                                  flexDirection: "row",
                                  justifyContent: "flex-end",
                                  alignItems: "center",
                                  gap: 8,
                                }}
                              >
                                <TouchableOpacity
                                  onPress={() =>
                                    setEditingEpilogueMovieId(null)
                                  }
                                  disabled={isSavingEpilogue}
                                  accessibilityRole="button"
                                  accessibilityLabel="Cancel epilogue edit"
                                  style={{ padding: 7 }}
                                >
                                  <X size={16} color={THEME.colors.textMuted} />
                                </TouchableOpacity>
                                <TouchableOpacity
                                  onPress={() => void handleSaveEpilogue()}
                                  disabled={isSavingEpilogue}
                                  accessibilityRole="button"
                                  accessibilityLabel="Save epilogue"
                                  style={{
                                    minHeight: 34,
                                    paddingHorizontal: 10,
                                    borderRadius: THEME.radius.sm,
                                    backgroundColor: "#0891B2",
                                    alignItems: "center",
                                    justifyContent: "center",
                                  }}
                                >
                                  {isSavingEpilogue ? (
                                    <ActivityIndicator
                                      size="small"
                                      color="#FFFFFF"
                                    />
                                  ) : (
                                    <Text
                                      style={{
                                        color: "#FFFFFF",
                                        fontSize: 12,
                                        fontWeight: "700",
                                      }}
                                    >
                                      Save
                                    </Text>
                                  )}
                                </TouchableOpacity>
                              </View>
                            </View>
                          )}
                          <View
                            style={{
                              flex: 1,
                              width: "100%",
                              justifyContent: "center",
                            }}
                          >
                            {isOutroImageGenerating ? (
                              <View style={styles.carouselRenderingBox}>
                                <ActivityIndicator
                                  size="large"
                                  color="#10B981"
                                />
                                <Text style={styles.carouselRenderingTitle}>
                                  Generating outro picture…
                                </Text>
                              </View>
                            ) : currentMovie.story?.outro_image_url ? (
                              <TouchableOpacity
                                ref={outroStitchCardRef}
                                style={{
                                  width: "100%",
                                  aspectRatio: 16 / 9,
                                  borderRadius: isCapturingStoryCards
                                    ? 0
                                    : THEME.radius.md,
                                  borderWidth: isCapturingStoryCards ? 0 : 1,
                                  borderColor: THEME.colors.border,
                                  overflow: "hidden",
                                  marginVertical: 8,
                                }}
                                activeOpacity={0.9}
                                accessibilityRole="button"
                                accessibilityLabel="View outro picture"
                                onPress={() =>
                                  setPreviewStoryImage({
                                    imageUrl:
                                      currentMovie.story!.outro_image_url!,
                                    title: `${currentMovie.title} — Outro picture`,
                                    overlayText:
                                      currentMovie.story?.epilogue || "",
                                  })
                                }
                              >
                                <Image
                                  source={{
                                    uri: currentMovie.story.outro_image_url,
                                  }}
                                  style={StyleSheet.absoluteFill}
                                  resizeMode="contain"
                                />
                                <View
                                  style={{
                                    position: "absolute",
                                    left: 0,
                                    right: 0,
                                    top: 0,
                                    bottom: 0,
                                    backgroundColor: "rgba(0,0,0,0.4)",
                                    justifyContent: "center",
                                    padding: 12,
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: storyCardTypography.color,
                                      fontSize: 12,
                                      fontWeight: "700",
                                      fontFamily:
                                        storyCardTypography.fontFamily,
                                      letterSpacing:
                                        storyCardTypography.letterSpacing + 1,
                                      textAlign: "center",
                                    }}
                                  >
                                    EPILOGUE
                                  </Text>
                                  <Text
                                    style={{
                                      color: storyCardTypography.color,
                                      fontSize: 18,
                                      fontWeight: "700",
                                      fontFamily:
                                        storyCardTypography.fontFamily,
                                      letterSpacing:
                                        storyCardTypography.letterSpacing,
                                      textAlign: "center",
                                      marginTop: 12,
                                    }}
                                  >
                                    {currentMovie.story.epilogue}
                                  </Text>
                                </View>
                              </TouchableOpacity>
                            ) : (
                              <View
                                style={{
                                  width: "100%",
                                  aspectRatio: 16 / 9,
                                  borderRadius: THEME.radius.md,
                                  borderWidth: 1,
                                  borderColor: THEME.colors.border,
                                  backgroundColor: THEME.colors.surfaceSubtle,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  padding: 14,
                                }}
                              >
                                <Text
                                  style={{
                                    color: THEME.colors.textDim,
                                    fontSize: 12,
                                    textAlign: "center",
                                    marginTop: 8,
                                  }}
                                >
                                  The outro picture could not be generated.
                                  Please retry.
                                </Text>
                                {currentMovie.story && (
                                  <TouchableOpacity
                                    onPress={() =>
                                      void handleGenerateOutroImage()
                                    }
                                    disabled={Boolean(generatingOutroMovieId)}
                                    activeOpacity={0.8}
                                    style={{
                                      marginTop: 12,
                                      paddingHorizontal: 12,
                                      paddingVertical: 9,
                                      borderRadius: 10,
                                      borderWidth: 1,
                                      borderColor: "#10B981",
                                      flexDirection: "row",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      gap: 8,
                                      opacity: generatingOutroMovieId
                                        ? 0.65
                                        : 1,
                                    }}
                                  >
                                    {generatingOutroMovieId ===
                                    currentMovie.id ? (
                                      <ActivityIndicator
                                        size="small"
                                        color="#10B981"
                                      />
                                    ) : (
                                      <Sparkles size={14} color="#10B981" />
                                    )}
                                    <Text
                                      style={{
                                        color: "#10B981",
                                        fontSize: 12,
                                        fontWeight: "700",
                                      }}
                                    >
                                      {generatingOutroMovieId ===
                                      currentMovie.id
                                        ? "Generating outro…"
                                        : "Retry outro picture"}
                                    </Text>
                                  </TouchableOpacity>
                                )}
                              </View>
                            )}
                          </View>
                          {currentMovie.story?.outro_image_url && (
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 6,
                                marginTop: 6,
                                paddingHorizontal: 4,
                                  transform: [{ translateY: -10 }],
                              }}
                            >
                              <Cloud size={12} color="#94A3B8" />
                              <Text
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: "500",
                                  color: "#94A3B8",
                                }}
                              >
                                Cloud Storage • {storyCardExpiryBadgeText}
                              </Text>
                            </View>
                          )}
                        </View>
                      )}

                    {/* Final Stitch Card is not shown for Friends Highlights. */}
                    {!isFriendsHighlights &&
                      (() => {
                        const introTitle =
                          movieIntroTitle(currentMovie.story) ||
                          currentMovie.title;
                        const watermarkedVideo = activeFinalVideo
                          ? [
                              currentMovie.master_watermarked_url,
                              isPrimaryOnlyMovie
                                ? selectedRoom?.master_watermarked_url
                                : null,
                              activeFinalVideo?.includes("_watermarked")
                                ? activeFinalVideo
                                : null,
                            ].find(isPlayableMasterUrl)
                          : null;
                        const candidateVideo = activeFinalVideo || null;

                        const handlePreviewMasterCut = () => {
                          if (!activeFinalVideo) return;
                          if (!isPlayableMasterUrl(candidateVideo)) {
                            Alert.alert(
                              "Stitch Error",
                              "The final video is unavailable. Please stitch the scenes again.",
                            );
                            return;
                          }

                          setPreviewVideoUrl(candidateVideo);

                          setPreviewAudioUrl(activeFinalSong || null);
                          setPreviewTitle(
                            `${introTitle} (Final ${masterCutLabel})`,
                          );
                          const scenePrompts = Array.from(
                            { length: totalScenesInCarousel },
                            (_, index) => {
                              const sceneIndex = index + 1;
                              const prompt =
                                currentMovie.story?.scene_inputs?.[
                                  String(sceneIndex)
                                ]?.trim() ||
                                movieAnalysisScene(
                                  currentMovie.story,
                                  sceneIndex,
                                )?.video_prompt?.trim();
                              return prompt
                                ? `Scene ${sceneIndex}: ${prompt}`
                                : "";
                            },
                          ).filter(Boolean);
                          setPreviewPrompt(
                            scenePrompts.join("\n\n") ||
                              currentMovie.story?.seed_text?.trim() ||
                              "",
                          );
                          setPreviewWatermarked(
                            Boolean(currentMovie.is_watermarked),
                          );
                          setPreviewIsMasterCut(true);
                          setPreviewTargetUserId(null);
                        };

                        const handleSaveMasterCut = () => {
                          const videoUrl = candidateVideo;
                          if (!videoUrl || !isPlayableMasterUrl(videoUrl))
                            return;
                          const finalStitchClips =
                            currentMovie.block_video_urls?.filter(Boolean) ||
                            currentMovieClips;
                          handleDownloadMovieClip(
                            videoUrl,
                            `${introTitle} (Final ${masterCutLabel})`,
                            Boolean(watermarkedVideo),
                            watermarkedVideo || null,
                            finalStitchClips,
                            activeFinalSong,
                            false,
                            true,
                          );
                        };

                        return (
                          <View style={styles.carouselFinalStitchCard}>
                            <View style={styles.carouselCardHeader}>
                              <View style={styles.finalStitchBadge}>
                                <Film size={10} color="#10B981" />
                                <Text style={styles.finalStitchBadgeText}>
                                  FINAL STITCH
                                </Text>
                              </View>
                              {hiddenFinalCut ? (
                                <View style={styles.lockedBadge}>
                                  <Text style={styles.lockedBadgeText}>
                                    Checking
                                  </Text>
                                </View>
                              ) : storedStitchIncludesHiddenContent ? (
                                <View style={styles.lockedBadge}>
                                  <Text style={styles.lockedBadgeText}>
                                    Hidden content
                                  </Text>
                                </View>
                              ) : isStitching ? (
                                <View style={styles.generatingClipBadge}>
                                  <ActivityIndicator
                                    size="small"
                                    color="#F59E0B"
                                  />
                                  <Text style={styles.generatingClipText}>
                                    Stitching...
                                  </Text>
                                </View>
                              ) : activeFinalVideo ? (
                                <View
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: 4,
                                  }}
                                >
                                  <View style={styles.completedPill}>
                                    <CheckCircle size={10} color="#10B981" />
                                    <Text style={styles.completedPillText}>
                                      Ready
                                    </Text>
                                  </View>
                                </View>
                              ) : (
                                <View style={styles.lockedBadge}>
                                  <Text style={styles.lockedBadgeText}>
                                    {completedSceneCount}/{requiredScenes}{" "}
                                    Scenes
                                  </Text>
                                </View>
                              )}
                            </View>

                            <Text
                              style={styles.carouselSceneTitle}
                              numberOfLines={1}
                            >
                              Final Stitch
                              {shortMovies.length > 0 && currentMovie.title
                                ? `: ${introTitle}`
                                : ""}
                            </Text>
                            {(hiddenFinalCut ||
                              storedStitchIncludesHiddenContent ||
                              isStitching ||
                              activeFinalVideo ||
                              stitchableSceneCount === 0) && (
                              <Text
                                style={styles.carouselSceneAuthor}
                                numberOfLines={1}
                              >
                                {hiddenFinalCut
                                  ? "Checking crew content visibility…"
                                  : storedStitchIncludesHiddenContent
                                    ? "This saved film includes content hidden for this crew and can't be played."
                                    : isStitching
                                      ? `Stitching ${stitchableSceneCount} scenes into master film...`
                                      : activeFinalVideo
                                        ? `${masterCutLabel} ready to watch`
                                        : "Render any scene to unlock stitching"}
                              </Text>
                            )}

                            {hiddenFinalCut ? (
                              <View style={styles.carouselStitchPendingBox}>
                                <Text style={styles.stitchPendingTitle}>
                                  Checking film visibility
                                </Text>
                                <Text style={styles.stitchPendingSub}>
                                  Please wait while crew content visibility is
                                  checked.
                                </Text>
                              </View>
                            ) : storedStitchIncludesHiddenContent ? (
                              <View style={styles.carouselStitchPendingBox}>
                                <Text style={styles.stitchPendingTitle}>
                                  Final film unavailable
                                </Text>
                                <Text style={styles.stitchPendingSub}>
                                  This saved film contains crew content that is
                                  currently hidden.
                                </Text>
                              </View>
                            ) : isStitching ? (
                              <View style={styles.carouselStitchPendingBox}>
                                <ActivityIndicator
                                  size="large"
                                  color="#10B981"
                                  style={{ marginBottom: 6 }}
                                />
                                <Text
                                  style={[
                                    styles.stitchPendingTitle,
                                    { color: "#10B981" },
                                  ]}
                                >
                                  {activeFinalVideo
                                    ? "Re-stitching Master Film..."
                                    : "Stitching in Progress..."}
                                </Text>
                                <Text style={styles.stitchPendingSub}>
                                  Combining {stitchableSceneCount} scenes with
                                  dialogue, music & audio into a master cut
                                </Text>
                              </View>
                            ) : activeFinalVideo ? (
                              <>
                                <TouchableOpacity
                                  style={styles.carouselThumbWrap}
                                  activeOpacity={0.9}
                                  onPress={handlePreviewMasterCut}
                                >
                                  <Image
                                    source={{
                                      uri:
                                        activeTurns[0]?.last_frame_url ||
                                        activeTurns[1]?.last_frame_url ||
                                        activeTurns[3]?.last_frame_url ||
                                        activeTurns[2]?.last_frame_url ||
                                        currentMovie.character_a_url ||
                                        (isPrimaryOnlyMovie
                                          ? selectedRoom.character_a_url
                                          : null) ||
                                        "https://images.unsplash.com/photo-1485846234645-a62644f84728?w=800&auto=format&fit=crop&q=80",
                                    }}
                                    style={styles.carouselThumbImg}
                                  />
                                  <View style={styles.thumbOverlay}>
                                    <View style={styles.thumbPlayCircleGreen}>
                                      <Play
                                        size={14}
                                        color="#FFF"
                                        fill="#FFF"
                                      />
                                    </View>
                                    <Text style={styles.thumbText}>
                                      Play {masterCutLabel}
                                    </Text>
                                  </View>
                                </TouchableOpacity>
                              </>
                            ) : stitchableSceneCount > 0 ? (
                              <View
                                style={[
                                  styles.carouselStitchPendingBox,
                                  styles.scenesReadyContainer,
                                ]}
                              >
                                <Film
                                  size={26}
                                  color="#10B981"
                                  style={{ marginBottom: 4 }}
                                />
                                <Text style={styles.stitchPendingTitle}>
                                  {stitchableSceneCount} Scene
                                  {stitchableSceneCount === 1 ? "" : "s"} Ready
                                </Text>
                                <Text style={styles.stitchPendingSub}>
                                  Stitch your rendered scenes now, or generate
                                  more scenes first.
                                </Text>
                                <TouchableOpacity
                                  style={styles.startStitchBtn}
                                  activeOpacity={0.85}
                                  disabled={isGenerating}
                                  onPress={handleTriggerManualStitch}
                                >
                                  <Sparkles size={14} color="#FFF" />
                                  <Text style={styles.startStitchBtnText}>
                                    {isFriendsHighlights
                                      ? "Stitch Final Cut"
                                      : `Stitch Final Cut (${pendingMasterCutDuration}s)`}
                                  </Text>
                                </TouchableOpacity>
                                {isFriendsHighlights &&
                                  !currentMovie.final_stitch_skipped && (
                                    <TouchableOpacity
                                      style={styles.skipStitchBtn}
                                      activeOpacity={0.85}
                                      disabled={isSkippingFinalStitch}
                                      onPress={handleSkipFinalStitch}
                                    >
                                      {isSkippingFinalStitch ? (
                                        <ActivityIndicator
                                          size="small"
                                          color="#CBD5E1"
                                        />
                                      ) : (
                                        <Text style={styles.skipStitchBtnText}>
                                          No Need Stitch
                                        </Text>
                                      )}
                                    </TouchableOpacity>
                                  )}
                              </View>
                            ) : (
                              <View style={styles.carouselStitchPendingBox}>
                                <Film
                                  size={28}
                                  color="rgba(16, 185, 129, 0.4)"
                                />
                                <Text style={styles.stitchPendingTitle}>
                                  Final Stitch Empty
                                </Text>
                                <Text style={styles.stitchPendingSub}>
                                  Render any scene to unlock final stitching
                                </Text>
                              </View>
                            )}

                            {activeFinalVideo && (
                              <TouchableOpacity
                                style={[
                                  styles.carouselMasterSaveButton,
                                  downloadedClipMap[candidateVideo || ""] &&
                                    styles.carouselMasterSaveButtonSuccess,
                                ]}
                                activeOpacity={0.8}
                                disabled={Boolean(
                                  downloadingClipMap[candidateVideo || ""],
                                )}
                                onPress={handleSaveMasterCut}
                              >
                                {downloadingClipMap[candidateVideo || ""] ? (
                                  <ActivityIndicator
                                    size="small"
                                    color="#FFF"
                                  />
                                ) : downloadedClipMap[candidateVideo || ""] ? (
                                  <CheckCircle2 size={15} color="#10B981" />
                                ) : (
                                  <Download size={15} color="#FFF" />
                                )}
                                <Text
                                  style={styles.carouselMasterSaveButtonText}
                                >
                                  {downloadingClipMap[candidateVideo || ""]
                                    ? "Saving..."
                                    : downloadedClipMap[candidateVideo || ""]
                                      ? "Saved"
                                      : "Export Final Stitch"}
                                </Text>
                              </TouchableOpacity>
                            )}

                            {(activeFinalVideo ||
                              storedStitchIncludesHiddenContent) &&
                              stitchableSceneCount > 0 &&
                              !isStitching && (
                                <TouchableOpacity
                                  style={styles.startStitchBtn}
                                  activeOpacity={0.85}
                                  disabled={isGenerating}
                                  onPress={handleTriggerManualStitch}
                                >
                                  <Sparkles size={14} color="#FFF" />
                                  <Text style={styles.startStitchBtnText}>
                                    Re-stitch Available Scenes
                                  </Text>
                                </TouchableOpacity>
                              )}

                            {/* Final stitches expire 90 days after stitching. */}
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 4,
                                marginTop: 8,
                                paddingHorizontal: 2,
                                justifyContent: "center",
                              }}
                            >
                              <ShieldCheck size={10} color="#10B981" />
                              <Text style={{ fontSize: 9.5, color: "#94A3B8" }}>
                                {activeFinalVideo
                                  ? `Master cut • ${masterStorageLabel(currentMovie.final_stitch_at, expirationNow)}`
                                  : "Final stitch stored for 90 days after stitching"}
                              </Text>
                            </View>
                          </View>
                        );
                      })()}
                  </ScrollView>
                )}
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      {/* Admin "Start New Crew Room" Modal */}
      <Modal
        visible={isCreateModalOpen}
        transparent
        animationType="none"
        onRequestClose={() => animateDismiss()}
      >
        <View style={styles.modalOverlay}>
          <Animated.View
            style={[styles.backdropBackground, { opacity: backdropOpacity }]}
          >
            <TouchableOpacity
              style={styles.dismissArea}
              activeOpacity={1}
              onPress={() => animateDismiss()}
            />
          </Animated.View>
          <Animated.View
            style={[
              styles.modalCard,
              {
                transform: [{ translateY }],
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <Users size={18} color="#8B5CF6" />
                <Text style={styles.modalTitle}>Start New Crew Room</Text>
              </View>
              <TouchableOpacity
                onPress={() => animateDismiss()}
                style={styles.modalCloseBtn}
                activeOpacity={0.8}
              >
                <X size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              You will start as the sole Admin / Host, and you can invite your
              film crew right inside the room.
            </Text>

            {/* Room Title */}
            <Text style={styles.inputLabel}>Crew Room Title</Text>
            <TextInput
              style={styles.textInput}
              placeholder="e.g. Chill Guys"
              placeholderTextColor={THEME.colors.textDim}
              value={newRoomTitle}
              onChangeText={setNewRoomTitle}
            />

            {/* Submit Button */}
            <TouchableOpacity
              style={styles.modalSubmitBtn}
              onPress={handleCreateRoomSubmit}
              disabled={isSubmittingNewRoom}
              activeOpacity={0.8}
            >
              {isSubmittingNewRoom ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <>
                  <Plus size={18} color="#FFF" style={{ marginRight: 6 }} />
                  <Text style={styles.modalSubmitBtnText}>
                    Create Crew Room
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </Animated.View>
        </View>
      </Modal>

      {/* Choose Production Format Modal (with Scene Title above Direct First Scene button) */}
      <Modal
        visible={isSceneTitleModalOpen}
        transparent
        animationType="fade"
        onRequestClose={handleCloseSceneTitleModal}
      >
        <View style={styles.formatModalBackdrop}>
          <TouchableOpacity
            style={styles.backdropBackground}
            activeOpacity={1}
            onPress={handleCloseSceneTitleModal}
          />
          <KeyboardAvoidingView
            style={[
              styles.formatModalKAV,
              {
                justifyContent: isKeyboardVisible ? "flex-end" : "center",
              },
            ]}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            pointerEvents="box-none"
          >
            <ScrollView
              style={{
                width: "100%",
                maxWidth: 400,
                maxHeight: Math.max(
                  1,
                  windowHeight - insets.top - insets.bottom - 24,
                ),
                flexShrink: 1,
              }}
              keyboardShouldPersistTaps="handled"
              contentInsetAdjustmentBehavior="never"
              contentContainerStyle={{
                flexGrow: 1,
                justifyContent: isKeyboardVisible ? "flex-end" : "center",
                paddingBottom: 0,
              }}
            >
              <View style={styles.formatModalCard}>
                <View style={styles.modalHeader}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <Sparkles size={18} color="#06B6D4" />
                    <Text style={styles.modalTitle}>New Movie</Text>
                  </View>
                  <TouchableOpacity
                    onPress={handleCloseSceneTitleModal}
                    style={styles.modalCloseBtn}
                    activeOpacity={0.8}
                    disabled={isDirectingScene}
                  >
                    <X size={20} color="#FFF" />
                  </TouchableOpacity>
                </View>

                <View
                  style={[
                    styles.newMovieFormatOption,
                    styles.newMovieFormatOptionActive,
                  ]}
                >
                  <Text style={styles.newMovieFormatTitle}>
                    Friend-Scene · 25s
                  </Text>
                  <Text style={styles.newMovieFormatDescription}>
                    Four 5-second scenes. One simple prompt per scene.
                  </Text>
                </View>
                <Text style={styles.modalSub}>
                  Describe a story idea. AI will draft four scene prompts, intro
                  and outro. You and your friends decide the scenes based on the
                  intro and epilogue.
                </Text>

                {/* Plot input appears above the story generation button. */}
                <View style={styles.sceneTitleLabelRow}>
                  <Text style={[styles.inputLabel, { marginBottom: 0 }]}>
                    Your Plot
                  </Text>
                  <TouchableOpacity
                    style={styles.fillHintsButton}
                    onPress={() => {
                      setSceneTitleInput(NEW_MOVIE_PLOT_HINTS[plotHintIndex]);
                      setPlotHintIndex(
                        (current) =>
                          (current + 1) % NEW_MOVIE_PLOT_HINTS.length,
                      );
                    }}
                    disabled={isDirectingScene}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel="Fill Your Plot with the next story idea"
                  >
                    <Sparkles size={12} color="#67E8F9" />
                    <Text style={styles.fillHintsButtonText}>Next hint</Text>
                  </TouchableOpacity>
                </View>
                <TextInput
                  style={[
                    styles.textInput,
                    styles.textInputFocusCyan,
                    styles.newMovieTitleInput,
                    { minHeight: 100, textAlignVertical: "top" },
                  ]}
                  placeholder="e.g. Four friends take a wrong turn and discover a seaside town."
                  placeholderTextColor={THEME.colors.textDim}
                  value={sceneTitleInput}
                  onChangeText={setSceneTitleInput}
                  autoFocus
                  selectTextOnFocus
                  maxLength={1000}
                  multiline
                  numberOfLines={4}
                  returnKeyType="done"
                  onSubmitEditing={handleConfirmDirectFirstScene}
                  editable={!isDirectingScene}
                  keyboardAppearance="dark"
                />
                {/* Generate the story and intro image without opening the director. */}
                <TouchableOpacity
                  style={[
                    styles.modalDirectFirstSceneBtn,
                    styles.modalDirectFirstSceneBtnCyan,
                  ]}
                  onPress={handleConfirmDirectFirstScene}
                  disabled={isDirectingScene}
                  activeOpacity={0.8}
                >
                  {isDirectingScene ? (
                    <>
                      <ActivityIndicator size="small" color="#FFF" />
                      <Text
                        style={[
                          styles.modalDirectFirstSceneBtnText,
                          { fontSize: 12, flexShrink: 1 },
                        ]}
                        numberOfLines={1}
                      >
                        {directingProgress || "Creating short movie..."}
                      </Text>
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} color="#FFF" />
                      <Text style={styles.modalDirectFirstSceneBtnText}>
                        Generate Story & Intro
                      </Text>
                      <ArrowRight size={16} color="#FFF" />
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      {/* Edit Short Movie Title Modal */}
      <Modal
        visible={isEditMovieTitleModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsEditMovieTitleModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.dismissArea}
            activeOpacity={1}
            onPress={() => setIsEditMovieTitleModalOpen(false)}
          />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.modalCard}
          >
            <View style={styles.modalHeader}>
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <Film size={18} color="#F59E0B" />
                <Text style={styles.modalTitle}>Edit Movie Title</Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsEditMovieTitleModalOpen(false)}
                style={styles.modalCloseBtn}
                activeOpacity={0.8}
              >
                <X size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              Update the title for this short movie:
            </Text>

            <Text style={styles.inputLabel}>Movie Title</Text>
            <TextInput
              style={styles.textInput}
              placeholder="e.g. Neon Streets"
              placeholderTextColor={THEME.colors.textDim}
              value={editMovieTitleText}
              onChangeText={setEditMovieTitleText}
              autoFocus
              selectTextOnFocus
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={handleSaveEditedMovieTitle}
            />

            <View style={styles.modalButtonsRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setIsEditMovieTitleModalOpen(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalConfirmBtn,
                  styles.modalConfirmBtnPink,
                  { backgroundColor: "#F59E0B" },
                ]}
                onPress={handleSaveEditedMovieTitle}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.modalConfirmBtnText,
                    { color: "#000", fontWeight: "800" },
                  ]}
                >
                  Save Title
                </Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      {/* Edit Crew Room Title Modal */}
      <Modal
        visible={isEditRoomTitleModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsEditRoomTitleModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.dismissArea}
            activeOpacity={1}
            onPress={() => setIsEditRoomTitleModalOpen(false)}
          />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.modalCard}
          >
            <View style={styles.modalHeader}>
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <Users size={18} color={THEME.colors.primaryLight} />
                <Text style={styles.modalTitle}>Edit Crew Room Title</Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsEditRoomTitleModalOpen(false)}
                style={styles.modalCloseBtn}
                activeOpacity={0.8}
              >
                <X size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              Update the name for this crew room:
            </Text>

            <Text style={styles.inputLabel}>Crew Room Title</Text>
            <TextInput
              style={styles.textInput}
              placeholder="e.g. Writers Room Alpha"
              placeholderTextColor={THEME.colors.textDim}
              value={editRoomTitleText}
              onChangeText={setEditRoomTitleText}
              autoFocus
              selectTextOnFocus
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={handleSaveEditedRoomTitle}
            />

            <View style={styles.modalButtonsRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setIsEditRoomTitleModalOpen(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalConfirmBtn,
                  { backgroundColor: THEME.colors.primary },
                ]}
                onPress={handleSaveEditedRoomTitle}
                disabled={!editRoomTitleText.trim()}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.modalConfirmBtnText,
                    { color: "#FFF", fontWeight: "800" },
                  ]}
                >
                  Save Title
                </Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      {/* WhatsApp, iMessage & Link Invite Modal */}
      {selectedRoom && (
        <InviteModal
          visible={isInviteModalVisible}
          room={selectedRoom}
          memberCount={effectiveTotalCrew}
          onClose={() => setIsInviteModalVisible(false)}
        />
      )}

      {selectedRoom && (
        <ShareCreditModal
          visible={creditRecipient !== null}
          recipient={creditRecipient}
          roomId={selectedRoom.id}
          hostUserId={selectedRoom.created_by || null}
          onClose={() => {
            setCreditRecipient(null);
          }}
        />
      )}

      {/* Scene Video Preview Modal & Micro-Scene Master Cut */}
      {previewVideoUrl && (
        <ScenePreviewModal
          key={previewVideoUrl}
          videoUrl={previewVideoUrl}
          shot1VideoUrl={previewShot1Url}
          shot2VideoUrl={previewShot2Url}
          audioUrl={previewAudioUrl}
          clipUrls={currentMovieClips}
          title={previewTitle}
          prompt={previewPrompt}
          watermarked={previewWatermarked}
          canSave={true}
          isFinalStitch={previewIsMasterCut}
          showSaveButton={true}
          roomId={selectedRoom?.id}
          movieId={currentMovie?.id}
          projectType={currentMovie?.project_type}
          reportTarget={
            selectedRoom &&
            !previewIsMasterCut &&
            previewSceneIndex &&
            previewTargetUserId
              ? {
                  roomId: selectedRoom.id,
                  movieId: currentMovie?.id,
                  type: "video",
                  sceneIndex: previewSceneIndex,
                  userId: previewTargetUserId,
                  label: previewTitle,
                }
              : undefined
          }
          onClose={() => {
            setPreviewVideoUrl(null);
            setPreviewShot1Url(null);
            setPreviewShot2Url(null);
            setPreviewAudioUrl(null);
            setPreviewPrompt("");
            setPreviewWatermarked(false);
            setPreviewIsMasterCut(false);
            setPreviewSceneIndex(undefined);
            setPreviewTargetUserId(null);
          }}
        />
      )}
      {previewStoryImage && (
        <StoryImagePreviewModal
          imageUrl={previewStoryImage.imageUrl}
          title={previewStoryImage.title}
          prompt={previewStoryImage.prompt}
          promptLabel={previewStoryImage.promptLabel}
          overlayText={previewStoryImage.overlayText}
          onClose={() => setPreviewStoryImage(null)}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 12,
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    zIndex: 100,
    elevation: 10,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexShrink: 1,
    marginRight: 10,
  },
  crewIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.3)",
  },
  crewTopBarAvatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
  },
  headerTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
  },
  headerSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  verticalScrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 40,
    flexGrow: 1,
  },

  /* Horizontal Crew Rooms Bar (Sticky) */
  crewBarSection: {
    paddingTop: 6,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
    zIndex: 10,
  },
  crewBarHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingLeft: 24,
    paddingRight: 12,
    marginBottom: 8,
  },
  crewBarTitle: {
    color: "#8B5CF6",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  crewBarSubtitle: {
    color: THEME.colors.textDim,
    fontSize: 12,
  },
  horizontalRoomsList: {
    paddingLeft: 24,
    paddingRight: 12,
    gap: 8,
  },
  addRoomCard: {
    width: 40,
    height: 40,
    borderRadius: THEME.radius.md,
    backgroundColor: "rgba(139, 92, 246, 0.08)",
    borderWidth: 1.5,
    borderColor: "rgba(139, 92, 246, 0.4)",
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
  },
  addRoomCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: THEME.colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  addRoomText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  roomChipCard: {
    minWidth: 60,
    maxWidth: 140,
    height: 40,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 10,
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
  },
  deletingRoomChipContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  deletingRoomChipText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "700",
  },
  roomChipCardSelected: {
    borderColor: "#8B5CF6",
    borderWidth: 1.5,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
  },
  activeDotBadge: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: "#A78BFA",
  },
  roomChipTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "800",
    textAlign: "center",
  },

  /* Empty State */
  emptyStateCard: {
    margin: 12,
    padding: 18,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    alignItems: "center",
  },
  emptyStateTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "800",
    marginBottom: 4,
  },
  emptyStateDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 12,
  },
  emptyStartBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: THEME.radius.full,
  },
  emptyStartBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
  },

  /* Selected Room Detail Workspace */
  roomDetailWorkspace: {
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 0,
  },

  /* Big Unified Card (Crew Members + Member Video Generation) */
  unifiedWorkspaceCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    paddingHorizontal: 8,
    paddingTop: 0,
    paddingBottom: 4,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  workspaceCardDivider: {
    height: 1,
    backgroundColor: THEME.colors.border,
    marginHorizontal: -4,
    marginTop: 6,
    marginBottom: 8,
    opacity: 0.75,
  },
  membersSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 6,
    marginBottom: 4,
  },
  leaveRoomHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4,
    backgroundColor: "rgba(239, 68, 68, 0.12)",
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.28)",
  },
  leaveRoomHeaderBtnText: {
    color: "#EF4444",
    fontSize: 11,
    fontWeight: "700",
  },

  /* Members Section */
  membersSectionCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  membersHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  membersHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  membersSectionTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
  },
  memberCountBadge: {
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: THEME.radius.full,
  },
  memberCountText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: "800",
  },
  addMemberBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.radius.full,
    gap: 4,
  },
  addMemberBtnText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  membersAvatarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 2,
  },
  memberAvatarCol: {
    alignItems: "center",
    width: 68,
  },
  avatarBorderWrapper: {
    position: "relative",
    borderWidth: 2,
    borderColor: "#8B5CF6",
    borderRadius: 24,
    padding: 2,
    marginBottom: 4,
  },
  avatarBorderWrapperMuted: {
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    borderRadius: 24,
    padding: 2,
    marginBottom: 4,
  },
  memberAvatarImg: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#334155",
  },
  adminCrownBadge: {
    position: "absolute",
    bottom: -2,
    right: -2,
    backgroundColor: "#F59E0B",
    borderRadius: 8,
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  memberNameText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  memberRoleTag: {
    color: THEME.colors.textMuted,
    fontSize: 9,
    marginTop: 1,
  },
  inviteDashedCard: {
    alignItems: "center",
    width: 60,
  },
  inviteDashedCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: "#8B5CF6",
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  inviteDashedText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: "700",
  },

  /* Room Banner */
  roomBannerCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  roomBannerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 8,
  },
  roomBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 6,
  },
  projectModePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  projectModeScene: {
    backgroundColor: "rgba(6, 182, 212, 0.15)",
  },
  projectModeMv: {
    backgroundColor: "rgba(236, 72, 153, 0.15)",
  },
  projectModePillText: {
    fontSize: 10,
    fontWeight: "800",
  },
  genreBadge: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  genreBadgeText: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: "600",
  },
  roomDetailTitle: {
    color: "#FFF",
    fontSize: 19,
    fontWeight: "800",
  },
  enterStudioBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: THEME.radius.md,
    gap: 4,
  },
  enterStudioBtnText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
  },
  roomBannerSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },

  /* Video Generation Section */
  videoGenSection: {
    gap: 4,
    paddingBottom: 10,
  },
  videoGenSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  videoGenTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  videoGenTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  videoGenSub: {
    color: "#8B5CF6",
    fontSize: 12,
    fontWeight: "700",
  },
  masterVideoCard: {
    backgroundColor: "rgba(16, 185, 129, 0.1)",
    borderRadius: THEME.radius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.3)",
  },
  masterVideoHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  completedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  completedBadgeText: {
    color: "#10B981",
    fontSize: 11,
    fontWeight: "800",
  },
  watchPremiereBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#10B981",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  watchPremiereBtnText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  masterVideoDesc: {
    color: THEME.colors.textMuted,
    fontSize: 11,
  },
  noScenesCard: {
    gap: 8,
  },
  directSceneBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  directSceneBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: THEME.radius.full,
    gap: 4,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
  },
  directSceneBadgeText: {
    color: "#F59E0B",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  sceneCounterPill: {
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: THEME.radius.full,
  },
  sceneCounterPillText: {
    color: "#A78BFA",
    fontSize: 10,
    fontWeight: "700",
  },
  noScenesTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
  },
  noScenesDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 17,
    marginBottom: 6,
  },
  directChoiceRow: {
    gap: 6,
  },
  directChoiceTab: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderRadius: THEME.radius.md,
    padding: 8,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    gap: 10,
  },
  directChoiceTabActive: {
    borderColor: "#06B6D4",
    backgroundColor: "rgba(6, 182, 212, 0.1)",
  },
  directChoiceTabActivePink: {
    borderColor: "#EC4899",
    backgroundColor: "rgba(236, 72, 153, 0.1)",
  },
  directChoiceIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  directChoiceIconBoxActive: {
    backgroundColor: "rgba(6, 182, 212, 0.2)",
  },
  directChoiceIconBoxActivePink: {
    backgroundColor: "rgba(236, 72, 153, 0.2)",
  },
  directChoiceTitle: {
    color: THEME.colors.textMuted,
    fontSize: 16,
    fontWeight: "700",
  },
  directChoiceTitleActive: {
    color: "#22D3EE",
  },
  directChoiceTitleActivePink: {
    color: "#F472B6",
  },
  durationChipPink: {
    backgroundColor: "rgba(236, 72, 153, 0.2)",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  durationChipTextPink: {
    color: "#F472B6",
    fontSize: 9,
    fontWeight: "800",
  },
  directChoiceSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginTop: 5,
  },
  directGenreSection: {
    marginTop: 1,
    gap: 4,
  },
  directGenreLabel: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  directGenreScroll: {
    flexDirection: "row",
    gap: 6,
    paddingVertical: 1,
  },
  directGenreChip: {
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  directGenreChipSelected: {
    backgroundColor: "rgba(236, 72, 153, 0.2)",
    borderColor: "#EC4899",
  },
  directGenreChipTextSelected: {
    color: "#F472B6",
    fontWeight: "700",
  },
  directFirstSceneBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: 16,
    minHeight: 52,
    borderRadius: THEME.radius.md,
    marginTop: 6,
    marginBottom: 2,
  },
  directFirstSceneBtnCyan: {
    backgroundColor: "#0891B2",
  },
  directFirstSceneBtnPink: {
    backgroundColor: "#DB2777",
  },
  directFirstSceneBtnText: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "800",
    textAlign: "center",
    flex: 1,
    marginHorizontal: 8,
    lineHeight: 19,
  },
  turnsList: {
    gap: 8,
  },
  sceneTurnCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  sceneTurnHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  sceneTurnLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sceneNumberBadge: {
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sceneNumberText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: "800",
  },
  sceneAuthorText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  playClipBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#8B5CF6",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  playClipBtnText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  downloadClipBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.15)",
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 6,
  },
  downloadClipBtnSuccess: {
    backgroundColor: "rgba(16, 185, 129, 0.2)",
    borderColor: "#10B981",
  },
  generatingClipBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    gap: 6,
  },
  generatingClipText: {
    color: "#F59E0B",
    fontSize: 10,
    fontWeight: "700",
  },
  voiceAttachedTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(16, 185, 129, 0.1)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    marginBottom: 6,
    alignSelf: "flex-start",
  },
  voiceAttachedTagText: {
    color: "#10B981",
    fontSize: 11,
    fontWeight: "600",
  },
  sceneScriptText: {
    color: "#FFF",
    fontSize: 12,
    lineHeight: 18,
  },
  thumbWrap: {
    marginTop: 8,
    height: 95,
    borderRadius: 8,
    overflow: "hidden",
    position: "relative",
    backgroundColor: "#000",
  },
  thumbImg: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  thumbOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.35)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  thumbPlayCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(139, 92, 246, 0.9)",
    alignItems: "center",
    justifyContent: "center",
  },
  thumbText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "600",
  },
  nextTurnCard: {
    backgroundColor: "rgba(139, 92, 246, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.25)",
    borderRadius: THEME.radius.md,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  nextTurnIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  nextTurnTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "700",
    marginBottom: 1,
  },
  nextTurnDesc: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    lineHeight: 14,
  },

  /* Horizontal Carousel Styles */
  carouselContainer: {
    paddingTop: 2,
    paddingBottom: 0,
    gap: CAROUSEL_CARD_GAP,
  },
  carouselSceneCard: {
    width: CAROUSEL_CARD_WIDTH,
    minHeight: 255,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    paddingTop: 10,
    paddingHorizontal: 10,
    paddingBottom: 6,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    justifyContent: "space-between",
  },
  carouselCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  carouselCardHeaderAtCardTop: {
    marginTop: -12,
  },
  carouselSceneTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 0.2,
    marginBottom: 2,
  },
  sceneTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 30,
    marginBottom: 2,
  },
  sceneTitlePendingSpacing: {
    marginTop: 17,
  },
  sceneContentGroup: {
    width: "100%",
  },
  sceneTitleRowText: {
    flex: 1,
    marginBottom: 0,
  },
  sceneTitleExportButton: {
    minHeight: 30,
    paddingHorizontal: 9,
    borderRadius: THEME.radius.full,
    backgroundColor: "rgba(16, 185, 129, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.45)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  sceneTitleExportText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  carouselReservationLabel: {
    color: "#FBBF24",
    fontSize: 10,
    fontWeight: "700",
    flex: 1,
  },
  carouselReservationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sceneMediaTopSpacing: {
    marginTop: 8,
  },
  carouselSceneAuthor: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    marginBottom: 8,
  },
  carouselThumbWrap: {
    height: 154,
    borderRadius: 8,
    overflow: "hidden",
    position: "relative",
    backgroundColor: "#000",
    marginBottom: 6,
  },
  carouselThumbImg: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  carouselPlaceholderImg: {
    width: "100%",
    height: "100%",
    backgroundColor: "rgba(139, 92, 246, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  carouselDirectActionBox: {
    height: 154,
    borderRadius: 8,
    backgroundColor: "rgba(6, 182, 212, 0.08)",
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: "rgba(6, 182, 212, 0.4)",
    alignItems: "center",
    justifyContent: "center",
    padding: 10,
    marginBottom: 6,
  },
  carouselDirectIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(6, 182, 212, 0.2)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  carouselDirectPromptTitle: {
    color: "#22D3EE",
    fontSize: 13,
    fontWeight: "800",
    textAlign: "center",
  },
  carouselDirectPromptSub: {
    color: THEME.colors.textMuted,
    fontSize: 10.5,
    textAlign: "center",
    marginTop: 8,
  },
  carouselRenderingBox: {
    height: 154,
    borderRadius: 8,
    backgroundColor: "rgba(245, 158, 11, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
    alignItems: "center",
    justifyContent: "center",
    padding: 10,
    marginBottom: 6,
    gap: 6,
  },
  carouselRenderingTitle: {
    color: "#F59E0B",
    fontSize: 12.5,
    fontWeight: "800",
  },
  carouselRenderingSub: {
    color: THEME.colors.textDim,
    fontSize: 10.5,
  },
  carouselLockedBox: {
    height: 154,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.07)",
    alignItems: "center",
    justifyContent: "center",
    padding: 10,
    marginBottom: 6,
    gap: 5,
  },
  carouselLockedIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  carouselLockedText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  storyImageRetryButton: {
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.65)",
    backgroundColor: "rgba(16, 185, 129, 0.08)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  storyImageRetryText: {
    color: "#10B981",
    fontSize: 12,
    fontWeight: "700",
  },
  carouselScrollHintBadge: {
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  carouselScrollHintText: {
    color: "#A78BFA",
    fontSize: 10,
    fontWeight: "700",
  },
  currentTurnBadge: {
    backgroundColor: "rgba(6, 182, 212, 0.18)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  currentTurnBadgeText: {
    color: "#22D3EE",
    fontSize: 9,
    fontWeight: "800",
  },
  lockedBadge: {
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  lockedBadgeText: {
    color: THEME.colors.textDim,
    fontSize: 9,
    fontWeight: "800",
  },
  nudgeCardHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3.5,
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.35)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  nudgeCardHeaderBtnText: {
    color: "#F59E0B",
    fontSize: 9.5,
    fontWeight: "800",
  },
  carouselFormatCard: {
    width: 306,
    minHeight: 255,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    paddingTop: 10,
    paddingHorizontal: 10,
    paddingBottom: 6,
    borderWidth: 1.5,
    borderColor: "rgba(139, 92, 246, 0.4)",
    justifyContent: "space-between",
  },
  carouselFormatDesc: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 3,
    marginBottom: 8,
  },
  carouselDirectChoiceCol: {
    gap: 8,
    marginBottom: 8,
  },

  /* Modal */
  modalOverlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  /* Choose Production Format Modal */
  formatModalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
  },
  formatModalKAV: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingBottom: 4,
  },
  formatModalCard: {
    width: "100%",
    maxWidth: 400,
    backgroundColor: THEME.colors.surface,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  newMovieFormatOption: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  newMovieFormatOptionActive: {
    borderColor: "rgba(6, 182, 212, 0.5)",
    backgroundColor: "rgba(6, 182, 212, 0.08)",
  },
  newMovieFormatTitle: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 3,
  },
  newMovieFormatDescription: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 15,
  },
  backdropBackground: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
  },
  dismissArea: {
    flex: 1,
  },
  modalCard: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 22,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  modalTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 16,
  },
  inputLabel: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 6,
  },
  sceneTitleLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
    marginBottom: 8,
  },
  fillHintsButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: "rgba(103, 232, 249, 0.35)",
    backgroundColor: "rgba(8, 145, 178, 0.14)",
  },
  fillHintsButtonText: {
    color: "#67E8F9",
    fontSize: 11,
    fontWeight: "700",
  },
  textInput: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    height: 42,
    color: "#FFF",
    fontSize: 13,
    marginBottom: 14,
  },
  modeToggleRow: {
    gap: 8,
    marginBottom: 14,
  },
  modeOptionBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 10,
  },
  modeOptionBtnActive: {
    borderColor: "#06B6D4",
    backgroundColor: "rgba(6, 182, 212, 0.12)",
  },
  modeOptionBtnActivePink: {
    borderColor: "#EC4899",
    backgroundColor: "rgba(236, 72, 153, 0.12)",
  },
  modeOptionTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  modeOptionDesc: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginTop: 2,
  },
  genreScroll: {
    marginBottom: 18,
  },
  genreChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: THEME.radius.full,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginRight: 8,
  },
  genreChipSelected: {
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    borderColor: "#8B5CF6",
  },
  genreChipText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "600",
  },
  genreChipTextSelected: {
    color: THEME.colors.primaryLight,
    fontWeight: "700",
  },
  modalSubmitBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  modalSubmitBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
  },
  modalButtonsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 6,
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  modalCancelBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: "600",
  },
  modalConfirmBtn: {
    flex: 1.6,
    height: 44,
    borderRadius: THEME.radius.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  modalConfirmBtnCyan: {
    backgroundColor: "#06B6D4",
  },
  modalConfirmBtnPink: {
    backgroundColor: "#EC4899",
  },
  modalConfirmBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
  },
  /* Short Movies Section & Header */
  shortMoviesSection: {
    marginBottom: 8,
    position: "relative",
    zIndex: 20,
    elevation: 20,
  },
  shortMoviesHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  shortMoviesTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  shortMoviesTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  shortMoviesCountBadge: {
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.35)",
  },
  shortMoviesCountText: {
    color: "#A78BFA",
    fontSize: 11,
    fontWeight: "800",
  },
  addShortMovieBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(139, 92, 246, 0.22)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.5)",
  },
  addShortMovieBtnText: {
    color: "#E0E7FF",
    fontSize: 12,
    fontWeight: "700",
  },
  addShortMovieBtnLocked: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(55, 65, 81, 0.35)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: "rgba(107, 114, 128, 0.4)",
  },
  addShortMovieBtnTextLocked: {
    color: "#9CA3AF",
    fontSize: 12,
    fontWeight: "600",
  },

  /* Fixed Short Movie selector and dropdown */
  shortMoviesPickerContainer: {
    marginBottom: 2,
    position: "relative",
    zIndex: 30,
    elevation: 30,
  },
  shortMovieDropdownButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(167, 139, 250, 0.35)",
  },
  shortMovieDropdownLabel: {
    flex: 1,
    minWidth: 0,
  },
  shortMovieDropdownTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  shortMovieDropdownHint: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    marginTop: 2,
  },
  shortMovieDropdownMenu: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    marginTop: 6,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    overflow: "hidden",
    zIndex: 40,
    elevation: 40,
  },
  shortMovieDropdownItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: THEME.colors.border,
  },
  shortMovieDropdownItemSelected: {
    backgroundColor: "rgba(6, 182, 212, 0.10)",
  },
  shortMovieDropdownItemTitle: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: "600",
  },
  shortMovieDropdownItemTitleSelected: {
    color: "#FFF",
    fontWeight: "700",
  },
  shortMovieDropdownItemTitleYellow: {
    color: "#FBBF24",
    fontWeight: "700",
  },

  /* Carousel + Card (Most Left Side) */
  carouselAddCard: {
    width: CAROUSEL_CARD_WIDTH,
    minHeight: 275,
    backgroundColor: "rgba(139, 92, 246, 0.06)",
    borderRadius: THEME.radius.lg,
    padding: 16,
    borderWidth: 1.5,
    borderColor: "rgba(139, 92, 246, 0.35)",
    borderStyle: "dashed",
    justifyContent: "center",
    alignItems: "center",
  },
  carouselAddCardInner: {
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    width: "100%",
  },
  carouselAddIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: THEME.colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
    shadowColor: "#8B5CF6",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 5,
  },
  carouselAddTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "800",
    textAlign: "center",
  },
  carouselAddSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    textAlign: "center",
    lineHeight: 15,
    paddingHorizontal: 8,
  },
  carouselAddPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(139, 92, 246, 0.18)",
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: THEME.radius.full,
    marginTop: 4,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.35)",
  },
  carouselAddPillText: {
    color: "#A78BFA",
    fontSize: 11,
    fontWeight: "700",
  },

  /* Carousel Final Stitch Card */
  carouselFinalStitchCard: {
    width: CAROUSEL_CARD_WIDTH,
    minHeight: 255,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    paddingTop: 10,
    paddingHorizontal: 10,
    paddingBottom: 6,
    borderWidth: 1.5,
    borderColor: "rgba(16, 185, 129, 0.35)",
    justifyContent: "space-between",
  },
  carouselMasterSaveButton: {
    alignSelf: "center",
    minHeight: 36,
    marginTop: 8,
    marginBottom: 2,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: THEME.radius.full,
    backgroundColor: "rgba(16, 185, 129, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.45)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  carouselMasterSaveButtonSuccess: {
    borderColor: "#10B981",
    backgroundColor: "rgba(16, 185, 129, 0.22)",
  },
  carouselMasterSaveButtonText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
  },
  finalStitchBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(16, 185, 129, 0.15)",
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.3)",
  },
  finalStitchBadgeText: {
    color: "#10B981",
    fontSize: 9.5,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  completedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "rgba(16, 185, 129, 0.2)",
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 4,
  },
  completedPillText: {
    color: "#10B981",
    fontSize: 9.5,
    fontWeight: "800",
  },
  thumbPlayCircleGreen: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#10B981",
    alignItems: "center",
    justifyContent: "center",
  },
  carouselStitchPendingBox: {
    height: 154,
    borderRadius: 8,
    backgroundColor: "rgba(16, 185, 129, 0.05)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.2)",
    alignItems: "center",
    justifyContent: "center",
    padding: 10,
    marginBottom: 6,
    gap: 5,
  },
  scenesReadyContainer: {
    height: 190,
    paddingVertical: 16,
    marginBottom: 2,
  },
  stitchProgressRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 4,
  },
  stitchStepDot: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
  },
  stitchStepDotDone: {
    backgroundColor: "rgba(16, 185, 129, 0.2)",
    borderColor: "#10B981",
  },
  stitchStepText: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontWeight: "700",
  },
  stitchStepTextDone: {
    color: "#10B981",
  },
  stitchPendingTitle: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  stitchPendingSub: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    textAlign: "center",
  },
  startStitchBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#10B981",
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
    marginTop: 6,
    shadowColor: "#10B981",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 5,
    elevation: 4,
  },
  startStitchBtnText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  skipStitchBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 8,
    borderWidth: 1,
    borderColor: "#B91C1C",
    backgroundColor: "#DC2626",
  },
  skipStitchBtnText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
  },
  watchMasterBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#10B981",
    paddingVertical: 10,
    borderRadius: THEME.radius.md,
    marginTop: 4,
  },
  watchMasterBtnDisabled: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    opacity: 0.6,
  },
  watchMasterBtnText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
  },

  /* Modal Format Tabs */
  modalDirectFirstSceneBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 46,
    borderRadius: THEME.radius.md,
    gap: 8,
    marginTop: 4,
  },
  modalDirectFirstSceneBtnCyan: {
    backgroundColor: "#0891B2",
  },
  modalDirectFirstSceneBtnText: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  textInputFocusCyan: {
    borderColor: "rgba(6, 182, 212, 0.5)",
  },
  newMovieTitleInput: {
    marginBottom: 18,
  },
  emptyShortMoviesContainer: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: "rgba(255, 255, 255, 0.02)",
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyShortMoviesText: {
    color: THEME.colors.textDim,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 16,
  },
  emptyVideoGenPlaceholder: {
    paddingVertical: 24,
    paddingHorizontal: 20,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 4,
  },
  emptyVideoGenPlaceholderTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 4,
  },
  emptyVideoGenPlaceholderSub: {
    color: THEME.colors.textDim,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 17,
    marginBottom: 14,
    maxWidth: 260,
  },
  emptyVideoGenStartBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: THEME.radius.md,
  },
  emptyVideoGenStartBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
  },
  carouselStorageNoticeCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.08)",
    borderRadius: THEME.radius.md,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginTop: 6,
    marginHorizontal: 4,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.22)",
    gap: 8,
  },
  carouselStorageNoticeText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    flex: 1,
  },
});
