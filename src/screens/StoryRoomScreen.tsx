// StoryRoomScreen: Collaborative Turn-Based Scene Writing Studio with Character Continuity & Swapping
import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Platform,
  ActivityIndicator,
  Image,
  Alert,
  Modal,
  Keyboard,
} from "react-native";
import {
  ArrowLeft,
  Send,
  Sparkles,
  Clock,
  CheckCircle,
  Film,
  Music,
  Edit3,
  UserCheck,
  RefreshCw,
  Scissors,
  Camera,
  Mic,
  Square,
  Volume2,
  Eye,
  Play,
  X,
  ImageIcon,
  ImagePlus,
  AlertCircle,
  ChevronDown,
  ChevronUp,
} from "lucide-react-native";
import {
  useAudioRecorder,
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from "expo-audio";
import { useVideoPlayer, VideoView } from "expo-video";
import { CreditBadge } from "../components/CreditBadge";
import { useAuthStore } from "../stores/authStore";
import { useRoomStore } from "../stores/roomStore";
import { usePaywallStore } from "../stores/paywallStore";
import {
  supabase,
  uploadReferenceImage,
  uploadVoiceAudio,
  transcribeVoiceAudio,
} from "../services/supabase";
import {
  extractLastFrameFromVideo,
  isFrameScreenshot,
} from "../services/videoFrame";
import { StoryRoom, StoryTurn, ProjectType, MicroSceneStory } from "../types";
import { THEME } from "../constants/theme";
import { ScenePreviewModal } from "../components/ScenePreviewModal";
import { useCrewAvailability } from "../hooks/useCrewAvailability";
import { AspectRatioCameraModal } from "../components/AspectRatioCameraModal";
import * as ImagePicker from "expo-image-picker";
import { checkPromptObscenityLocal } from "../services/contentModeration";
import { movieSceneCount } from "../utils/movieScenes";
import { runWhenForeground } from "../utils/runWhenForeground";
import { acquireBackgroundExecution } from "../services/backgroundExecution";
import { buildSceneChecklist } from "../utils/sceneChecklist";
import { useSceneChecklist } from "../hooks/useSceneChecklist";
import { movieAnalysisScene } from "../utils/movieAnalysis";
import {
  createMicroSceneStory,
  refreshSoloFriendScene,
} from "../services/microSceneStory";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { removeDirectorPhoto } from "../services/removeDirectorPhoto";
import { PersonSelectionModal } from "../components/PersonSelectionModal";
import {
  loadLocalScenePicture,
  saveLocalScenePicture,
  removeLocalScenePicture,
  type LocalScenePicture,
} from "../services/localScenePicture";
import type { ExtractedPerson } from "../../modules/scene-reference-composer";
import {
  invalidateSceneReferenceCache,
  prepareSceneReference,
  SceneReferenceError,
  type SceneReferenceStage,
} from "../services/sceneReferenceComposer";

// Rotating cinematic themes for 1-person solo showcase in Friends Highlights
export const FRIENDS_HIGHLIGHT_THEMES = [
  {
    name: "Coastal Promenade (Golden Hour)",
    subject: (name: string) =>
      `${name} walking along a sun-drenched coastal promenade with palm trees and ocean horizon.`,
    camera:
      "Cinematic smooth tracking shot moving backwards, golden hour backlight, 35mm lens, warm lens flare.",
    action: (name: string) =>
      `${name} walks briskly forward with confidence, adjusts sunglasses, turns to flash a radiant smile at the camera.`,
    dialogue: (name: string) =>
      `${name} says: "Best summer yet, let's make it count!"`,
    sound:
      "Gentle ocean breeze, distant seagulls, warm acoustic guitar melody.",
  },
  {
    name: "Urban Rooftop (Twilight)",
    subject: (name: string) =>
      `${name} standing on a scenic urban rooftop overlooking a glowing cityscape at twilight.`,
    camera:
      "Dynamic 360-degree orbiting camera movement around the character, city lights bokeh in background.",
    action: (name: string) =>
      `${name} leans casually against the rooftop railing, sipping a chilled soda, laughing and enjoying the breathtaking view.`,
    dialogue: (name: string) =>
      `${name} cheerfully speaks: "To good times and great memories!"`,
    sound:
      "Lively city ambience, ambient party laughter, uplifting synthwave melody.",
  },
  {
    name: "Beach Bonfire (Night)",
    subject: (name: string) =>
      `${name} sitting beside a warm cozy evening bonfire on the beach.`,
    camera:
      "Intimate close medium shot, soft flickering firelight dancing across face and surroundings.",
    action: (name: string) =>
      `${name} plays acoustic guitar, looks up joyfully toward friends off-camera, singing along to the rhythm.`,
    dialogue: (name: string) => `${name} says: "Here is to never growing up."`,
    sound:
      "Crackling campfire embers, gentle beach waves, resonant acoustic guitar strum.",
  },
  {
    name: "Retro Neon Arcade (Vibrant)",
    subject: (name: string) =>
      `${name} having fun inside a vibrant retro neon arcade illuminated by colorful glowing lights.`,
    camera:
      "Dynamic low-angle slow push-in, rich magenta and cyan neon lighting reflections, 50mm lens.",
    action: (name: string) =>
      `${name} triumphs at an arcade cabinet, punches the air in excitement, and grabs a retro milkshake with a grin.`,
    dialogue: (name: string) =>
      `${name} laughs: "New high score, beat that if you can!"`,
    sound:
      "Retro 8-bit arcade chimes, mechanical coin drops, energetic synthpop groove.",
  },
  {
    name: "Mountain Road Overlook (Sunset)",
    subject: (name: string) =>
      `${name} standing at a scenic mountain overlook beside a classic convertible at golden sunset.`,
    camera:
      "Sweeping cinematic drone pull-out revealing dramatic mountain peaks and glowing horizon.",
    action: (name: string) =>
      `${name} leans against the car hood, wind blowing through hair, looking out over the valley with pure joy.`,
    dialogue: (name: string) =>
      `${name} shouts: "Nothing beats the open road with this crew!"`,
    sound:
      "Whooshing mountain breeze, rustling pines, uplifting indie-folk guitar melody.",
  },
  {
    name: "Music Festival (Electric)",
    subject: (name: string) =>
      `${name} immersed in an energetic outdoor music festival crowd under glowing stage lights.`,
    camera:
      "Kinetic handheld camera weaving rhythmically with the crowd, beams of colorful stage lights.",
    action: (name: string) =>
      `${name} dances freely, jumps to the rhythm with glowsticks, cheering and smiling into the lens.`,
    dialogue: (name: string) =>
      `${name} cheers: "Turn the music up, tonight never ends!"`,
    sound:
      "Pulsing bass beat, festival crowd cheering, sparkling electronic synth lead.",
  },
];

interface StoryRoomScreenProps {
  room: StoryRoom;
  onBack: () => void;
  onSceneSubmitted: () => void;
}

export const StoryRoomScreen: React.FC<StoryRoomScreenProps> = ({
  room,
  onBack,
  onSceneSubmitted,
}) => {
  const currentUser = useAuthStore((s) => s.user);
  const currentAccountId = useAuthStore(
    (s) => s.session?.user?.id as string | undefined,
  );
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const {
    turns,
    members: crewMembers,
    submitTurn,
    updateRoom,
    isLoading,
    subscribeToRoom,
  } = useRoomStore();
  const [sceneText, setSceneText] = useState("");
  const [movieSceneDescription, setMovieSceneDescription] = useState("");
  const [isRefreshingSoloPrompt, setIsRefreshingSoloPrompt] = useState(false);
  const [currentProjectType, setCurrentProjectType] = useState<ProjectType>(
    room.project_type || "micro_scene",
  );
  const [currentGenre, setCurrentGenre] = useState<string>(
    room.genre || "80s Synthwave",
  );

  const isFriendsHighlights =
    (room.project_type || currentProjectType) === "friends_highlights";
  const isFriendScene =
    (room.project_type || currentProjectType) === "friend_scene";
  const sceneSeconds = 5;
  const maxTurns = movieSceneCount(
    room.project_type || currentProjectType,
    room.scene_count,
  );
  const initialTargetIndex = Math.min(
    maxTurns,
    room.target_scene_index && room.target_scene_index >= 1
      ? room.target_scene_index
      : Math.max(1, turns.length + 1),
  );
  const [activeSceneIndex, setActiveSceneIndex] =
    useState<number>(initialTargetIndex);

  const isInitialRetake =
    (room as any).is_retake ??
    turns.some(
      (t) => t.turn_index === initialTargetIndex && Boolean(t.clip_video_url),
    );
  const isFriendsScene2PlusNew =
    isFriendsHighlights && initialTargetIndex > 1 && !isInitialRetake;

  const isInitialPrimaryMovie = !room.movie_id || room.movie_id === room.id;
  const rawInitA = isFriendsScene2PlusNew
    ? null
    : room.character_a_url && !isFrameScreenshot(room.character_a_url)
      ? room.character_a_url
      : null;
  const [charA, setCharA] = useState<string | null>(rawInitA);
  const previousAvatarUrl = React.useRef(currentUser?.avatar_url);
  useEffect(() => {
    const previousUrl = previousAvatarUrl.current;
    const currentUrl = currentUser?.avatar_url;
    if (previousUrl && !currentUrl && charA === previousUrl) {
      setCharA(null);
    }
    previousAvatarUrl.current = currentUrl;
  }, [currentUser?.avatar_url, charA]);
  const [charB, setCharB] = useState<string | null>(
    isFriendsScene2PlusNew ? null : room.character_b_url || null,
  );
  const [descA, setDescA] = useState<string>(
    isFriendsScene2PlusNew ? "" : room.character_a_desc || "",
  );
  const [descB, setDescB] = useState<string>(
    isFriendsScene2PlusNew ? "" : room.character_b_desc || "",
  );
  const [isSavingChar, setIsSavingChar] = useState(false);
  const [isSubmittingRender, setIsSubmittingRender] = useState(false);
  const renderSubmissionRef = React.useRef(false);
  const preparationControllerRef = React.useRef<AbortController | null>(null);
  const mountedRef = React.useRef(true);
  // After character selection, the submission owns its work independently of
  // this screen so returning to Film Crew cannot cancel preparation.
  const submissionHandedOffRef = React.useRef(false);
  const cancelSubmittedRedirectRef = React.useRef<(() => void) | null>(null);
  const personPickerPresentedRef = React.useRef(false);
  const crewRedirectPendingRef = React.useRef(false);
  const [referenceStage, setReferenceStage] =
    useState<SceneReferenceStage | null>(null);
  const [composedReferencePreview, setComposedReferencePreview] = useState<
    string | null
  >(null);
  const [personChoices, setPersonChoices] = useState<ExtractedPerson[]>([]);
  const [referenceUnavailableReason, setReferenceUnavailableReason] = useState<
    string | null
  >(null);
  const personSelectionResolverRef = React.useRef<
    ((id: number | null) => void) | null
  >(null);
  const [isSavingCustomIntroImage, setIsSavingCustomIntroImage] =
    useState(false);
  const [isRemovingVisualPhoto, setIsRemovingVisualPhoto] = useState(false);
  const [isCameraVisible, setIsCameraVisible] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"front" | "back">("front");
  const [isOpeningGallery, setIsOpeningGallery] = useState(false);
  const mediaLibraryPermissionRef = React.useRef<
    ImagePicker.MediaLibraryPermissionResponse | undefined
  >(undefined);

  const activeMovieId = room.movie_id || room.id;
  const [loadedMovieStory, setLoadedMovieStory] =
    useState<MicroSceneStory | null>(room.story || null);
  const [isLoadingMovieStory, setIsLoadingMovieStory] = useState(false);
  const [movieStoryError, setMovieStoryError] = useState<string | null>(null);
  const [movieStoryRetry, setMovieStoryRetry] = useState(0);
  const { snapshot: checklistSnapshot, loading: isLoadingSceneChecklist } =
    useSceneChecklist(room.id, activeMovieId, currentAccountId);
  const sceneChecklist = buildSceneChecklist({
    roomId: room.id,
    movieId: activeMovieId,
    sceneCount: maxTurns,
    room: checklistSnapshot ? checklistSnapshot.room : room,
    story: checklistSnapshot ? checklistSnapshot.story : loadedMovieStory,
    turns: checklistSnapshot?.turns || (room.id.startsWith("room_") ? turns : []),
    members: crewMembers,
    currentUser,
  });
  const generatedIntroImage = loadedMovieStory?.intro_image_url || null;
  const [personalPicture, setPersonalPicture] = useState<{
    ownerId: string;
    movieId: string;
    picture: LocalScenePicture | null;
  } | null>(null);
  const personalPictureRevisionRef = React.useRef(0);
  const ownPicture =
    personalPicture?.ownerId === currentAccountId &&
    personalPicture?.movieId === `${room.id}:${activeMovieId}`
      ? personalPicture.picture
      : null;
  const customIntroImage = ownPicture?.imageUrl || null;
  useEffect(() => {
    let cancelled = false;
    const revision = ++personalPictureRevisionRef.current;
    setPersonalPicture(null);
    if (!currentAccountId) return;
    void loadLocalScenePicture(currentAccountId, room.id, activeMovieId)
      .then((picture) => {
        if (!cancelled && revision === personalPictureRevisionRef.current)
          setPersonalPicture({ ownerId: currentAccountId, movieId: `${room.id}:${activeMovieId}`, picture });
      })
      .catch((error) => console.warn("Could not load local scene picture:", error));
    return () => { cancelled = true; };
  }, [currentAccountId, room.id, activeMovieId]);
  const loadedIntroImage = generatedIntroImage;
  const referenceCacheScope = `${currentAccountId}:${room.id}:${activeMovieId}`;
  useEffect(
    () => () => {
      void invalidateSceneReferenceCache(referenceCacheScope);
    },
    [referenceCacheScope],
  );
  const previousReferenceSourcesRef = React.useRef({
    scope: referenceCacheScope,
    intro: generatedIntroImage,
    person: ownPicture?.referenceId || null,
  });

  const redirectToCrew = () => {
    if (!mountedRef.current) return;
    crewRedirectPendingRef.current = true;
    // iOS must dismiss the native character picker before a stack transition.
    if (personPickerPresentedRef.current) return;
    crewRedirectPendingRef.current = false;
    cancelSubmittedRedirectRef.current?.();
    cancelSubmittedRedirectRef.current = runWhenForeground(onSceneSubmitted);
  };

  const finishPersonSelection = (id: number | null) => {
    const resolve = personSelectionResolverRef.current;
    personSelectionResolverRef.current = null;
    setPersonChoices([]);
    resolve?.(id);
  };

  const cancelReferencePreparation = () => {
    preparationControllerRef.current?.abort();
    finishPersonSelection(null);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      crewRedirectPendingRef.current = false;
      cancelSubmittedRedirectRef.current?.();
      if (!submissionHandedOffRef.current)
        preparationControllerRef.current?.abort();
      personSelectionResolverRef.current?.(null);
      personSelectionResolverRef.current = null;
    };
  }, []);

  useEffect(() => {
    const previous = previousReferenceSourcesRef.current;
    if (
      !submissionHandedOffRef.current &&
      (previous.scope !== referenceCacheScope ||
        previous.intro !== generatedIntroImage ||
        previous.person !== (ownPicture?.referenceId || null))
    ) {
      preparationControllerRef.current?.abort();
      finishPersonSelection(null);
      setComposedReferencePreview(null);
      void invalidateSceneReferenceCache(previous.scope);
    }
    previousReferenceSourcesRef.current = {
      scope: referenceCacheScope,
      intro: generatedIntroImage,
      person: ownPicture?.referenceId || null,
    };
  }, [referenceCacheScope, generatedIntroImage, ownPicture?.referenceId]);

  useEffect(() => {
    setLoadedMovieStory(room.story || null);
    setMovieStoryError(null);
    setIsLoadingMovieStory(false);
    if (
      isFriendsHighlights ||
      (room.story && !isFriendScene) ||
      room.id.startsWith("room_")
    )
      return;
    let cancelled = false;
    setIsLoadingMovieStory(true);
    const loadStory = async () => {
      try {
        const { data, error } = await supabase
          .from("micro_scene_stories")
          .select("*")
          .eq("room_id", room.id)
          .eq("movie_id", activeMovieId)
          .maybeSingle();
        if (error) throw error;
        const story =
          data ||
          (await createMicroSceneStory(
            room.id,
            activeMovieId,
            room.current_scene_title || room.title,
            isFriendScene ? "friend_scene" : "micro_scene",
          ));
        if (!cancelled) setLoadedMovieStory(story as MicroSceneStory);
      } catch (error) {
        if (!cancelled)
          setMovieStoryError(
            error instanceof Error
              ? error.message
              : "Unable to load movie scenes",
          );
      } finally {
        if (!cancelled) setIsLoadingMovieStory(false);
      }
    };
    void loadStory();
    return () => {
      cancelled = true;
    };
  }, [
    room.id,
    activeMovieId,
    isFriendsHighlights,
    isFriendScene,
    room.story,
    movieStoryRetry,
  ]);

  React.useEffect(() => {
    let isMounted = true;

    // Ensure current room is synced as activeRoom in roomStore & subscribed to real-time events
    if (room?.id) {
      useRoomStore.setState({ activeRoom: room });
      subscribeToRoom(room.id);
    }

    const loadMovieSpecificChars = async () => {
      let loadedFromStorage = false;
      const targetSceneIdx =
        room.target_scene_index && room.target_scene_index >= 1
          ? Math.min(maxTurns, room.target_scene_index)
          : initialTargetIndex;
      const currentStoreTurns = useRoomStore.getState().turns;
      const existingTurn = currentStoreTurns.find(
        (t) => t.turn_index === targetSceneIdx,
      );
      const isTargetRetake =
        (room as any).is_retake ?? Boolean(existingTurn?.clip_video_url);
      const isTargetFriendsScene2PlusNew =
        isFriendsHighlights && targetSceneIdx > 1 && !isTargetRetake;

      if (isTargetFriendsScene2PlusNew) {
        setCharA(null);
        setCharB(null);
        setDescA("");
        setDescB("");
      } else if (isFriendsHighlights && isTargetRetake) {
        // For Retake in Friends Highlights: retrieve the past picture for this scene!
        try {
          const sceneCharKey = `@cinerelay_scene_char_${currentAccountId}_${room.id}_${activeMovieId}_${targetSceneIdx}`;
          const rawScene = await AsyncStorage.getItem(sceneCharKey);
          if (rawScene && isMounted) {
            const parsed = JSON.parse(rawScene);
            if ("character_a_url" in parsed) {
              setCharA(parsed.character_a_url || null);
              loadedFromStorage = true;
            }
            if (parsed.character_a_desc) {
              setDescA(parsed.character_a_desc);
            }
          }
        } catch (_e) {}

        if (!loadedFromStorage && isMounted) {
          const pastTurnPic =
            existingTurn?.reference_image_urls?.[0] ||
            (existingTurn as any)?.character_a_url;
          if (pastTurnPic) {
            setCharA(pastTurnPic || null);
            loadedFromStorage = true;
          } else if (room.character_a_url) {
            setCharA(room.character_a_url || null);
            loadedFromStorage = true;
          } else if (
            targetSceneIdx === 1 &&
            (room.original_character_a_url ||
              (!isFrameScreenshot(room.character_a_url)
                ? room.character_a_url
                : null))
          ) {
            setCharA(
              room.original_character_a_url || room.character_a_url || null,
            );
            loadedFromStorage = true;
          }
          if (room.character_a_desc) {
            setDescA(room.character_a_desc);
          }
        }
      } else {
        try {
          const movieCharKey = `@cinerelay_movie_chars_${currentAccountId}_${room.id}_${activeMovieId}`;
          const stored = await AsyncStorage.getItem(movieCharKey);
          if (stored && isMounted) {
            const parsed = JSON.parse(stored);
            const resolvedA =
              parsed.original_character_a_url ||
              (!isFrameScreenshot(parsed.character_a_url)
                ? parsed.character_a_url
                : null);
            if (isFriendsHighlights && "character_a_url" in parsed) {
              setCharA(resolvedA || null);
            }
            if (resolvedA) {
              setCharA(resolvedA);
              loadedFromStorage = true;
            }
            if (
              parsed.character_b_url !== undefined &&
              parsed.character_b_url !== null
            ) {
              setCharB(parsed.character_b_url);
              loadedFromStorage = true;
            }
            if (parsed.character_a_desc !== undefined) {
              setDescA(parsed.character_a_desc);
            }
            if (parsed.character_b_desc !== undefined) {
              setDescB(parsed.character_b_desc);
            }
          }
        } catch (e) {
          console.warn("Failed to load movie chars from async storage:", e);
        }
      }

      try {
        // Ensure activeRoom has movie_id set properly
        useRoomStore.setState((s) => ({
          activeRoom: s.activeRoom
            ? { ...s.activeRoom, movie_id: activeMovieId }
            : s.activeRoom,
        }));

        const currentStoreTurns = useRoomStore.getState().turns;
        const shortMovieKey = `@cinerelay_short_movies_${room.id}`;
        const storedMovies = await AsyncStorage.getItem(shortMovieKey);

        if (storedMovies && isMounted) {
          const movies: any[] = JSON.parse(storedMovies);
          const targetMovie = movies.find((m) => m.id === activeMovieId);

          if (targetMovie) {
            if (!loadedFromStorage && !isTargetFriendsScene2PlusNew) {
              const targetA = isFriendsHighlights
                ? isTargetRetake
                  ? existingTurn?.reference_image_urls?.[0] ||
                    (existingTurn as any)?.character_a_url
                  : null
                : targetMovie.original_character_a_url ||
                  (!isFrameScreenshot(targetMovie.character_a_url)
                    ? targetMovie.character_a_url
                    : null);
              if (targetA) setCharA(targetA);
              if (targetMovie.character_b_url && !isFriendsHighlights)
                setCharB(targetMovie.character_b_url);
              if (targetMovie.character_a_desc && !isFriendsHighlights)
                setDescA(targetMovie.character_a_desc);
              if (targetMovie.character_b_desc && !isFriendsHighlights)
                setDescB(targetMovie.character_b_desc);
              if (targetA || targetMovie.character_b_url) {
                loadedFromStorage = true;
              }
            }

            const movieTurns = Array.isArray(targetMovie.turns)
              ? targetMovie.turns
              : [];
            const turnMap = new Map<number, StoryTurn>();
            // Add turns from targetMovie
            for (const mt of movieTurns) {
              if (mt && mt.turn_index) {
                turnMap.set(mt.turn_index, mt);
              }
            }
            // Merge with currentStoreTurns ONLY if store turns belong to THIS activeMovieId
            const isStoreMatchingThisMovie =
              useRoomStore.getState().activeRoom?.movie_id === activeMovieId;
            if (isStoreMatchingThisMovie) {
              for (const st of currentStoreTurns) {
                if (st && st.turn_index) {
                  const existing = turnMap.get(st.turn_index);
                  turnMap.set(st.turn_index, {
                    ...(existing || {}),
                    ...st,
                    clip_video_url:
                      st.clip_video_url || existing?.clip_video_url || null,
                    last_frame_url:
                      st.last_frame_url || existing?.last_frame_url || null,
                  });
                }
              }
            }
            // For any turn that already had last_frame_url in targetMovie, ensure it wasn't overwritten by a turn with null
            for (const mt of movieTurns) {
              if (mt && mt.turn_index && mt.last_frame_url) {
                const current = turnMap.get(mt.turn_index);
                if (current && !current.last_frame_url) {
                  turnMap.set(mt.turn_index, {
                    ...current,
                    last_frame_url: mt.last_frame_url,
                  });
                }
              }
            }
            const merged = Array.from(turnMap.values()).sort(
              (a, b) => (a.turn_index || 0) - (b.turn_index || 0),
            );
            useRoomStore.setState({ turns: merged });
          }
        }
      } catch (movieErr) {
        console.warn("Failed to load movie turns:", movieErr);
      }

      if (isMounted && !loadedFromStorage && !isTargetFriendsScene2PlusNew) {
        const isPrimaryRoomMovie = activeMovieId === room.id;
        const rawA = isPrimaryRoomMovie
          ? room.character_a_url || room.original_character_a_url || null
          : room.character_a_url || null;
        const validA =
          (!isFrameScreenshot(rawA) && rawA && rawA.trim()) || null;
        const validB =
          (room.character_b_url && room.character_b_url.trim()) || null;
        setCharA(validA);
        setCharB(validB);
        setDescA(room.character_a_desc || "");
        setDescB(room.character_b_desc || "");
      }
    };

    loadMovieSpecificChars();
    return () => {
      isMounted = false;
    };
  }, [
    room.id,
    activeMovieId,
    room.character_a_url,
    room.character_b_url,
    room.character_a_desc,
    room.character_b_desc,
    room.reference_images,
    room.original_character_a_url,
  ]);

  // Shot 1 Directed Inputs (00:00 - 00:05)
  const [shot1Subject, setShot1Subject] = useState("");
  const [shot1Camera, setShot1Camera] = useState("");
  const [shot1Action, setShot1Action] = useState("");
  const [shot1Dialogue, setShot1Dialogue] = useState("");
  const [shot1Sound, setShot1Sound] = useState("");
  const [shot1AudioUrl, setShot1AudioUrl] = useState<string | null>(null);

  // Voice recording state
  const [recordingField, setRecordingField] = useState<string | null>(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [isUploadingVoice, setIsUploadingVoice] = useState(false);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewShot1Url, setPreviewShot1Url] = useState<string | null>(null);
  const [previewShot2Url, setPreviewShot2Url] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewSceneTitle, setPreviewSceneTitle] = useState<string>("");
  const [isScreenplayExpanded, setIsScreenplayExpanded] = useState(false);

  React.useEffect(() => {
    if (room.target_scene_index && room.target_scene_index >= 1) {
      setActiveSceneIndex(Math.min(maxTurns, room.target_scene_index));
      const isTurnRetake =
        (room as any).is_retake ??
        turns.some(
          (t) =>
            t.turn_index === room.target_scene_index &&
            Boolean(t.clip_video_url),
        );
      if (isFriendsHighlights && room.target_scene_index > 1 && !isTurnRetake) {
        setCharA(null);
        setCharB(null);
        setDescA("");
        setDescB("");
      }
    }
  }, [room.target_scene_index, isFriendsHighlights, turns]);

  const currentTurnIndex = activeSceneIndex;
  const movieScene = movieAnalysisScene(loadedMovieStory, currentTurnIndex);
  const movieScenePrompt = isFriendScene
    ? undefined
    : movieScene
      ? loadedMovieStory?.scene_inputs?.[String(currentTurnIndex)] ||
        movieScene.video_prompt
      : undefined;
  useEffect(() => {
    if (isFriendScene) setSceneText("");
    else if (movieScenePrompt) setSceneText(movieScenePrompt);
  }, [activeMovieId, currentTurnIndex, movieScenePrompt, isFriendScene]);
  useEffect(() => {
    setMovieSceneDescription(movieScene?.visual_description || "");
  }, [activeMovieId, currentTurnIndex, movieScene?.visual_description]);
  const directorPhoto =
    currentUser?.avatar_url?.startsWith("https://") &&
    !currentUser.avatar_url.includes("dicebear.com")
      ? currentUser.avatar_url
      : null;
  const isMicroSceneFirst =
    !isFriendsHighlights && (currentTurnIndex === 1 || isFriendScene);
  const introSceneReference = isMicroSceneFirst ? loadedIntroImage : null;
  const leadPhoto = isMicroSceneFirst
    ? introSceneReference
    : currentTurnIndex === 1 && directorPhoto
      ? directorPhoto
      : charA;
  const hasDirectorPhoto = Boolean(directorPhoto);
  const isMyTurn =
    !room.current_turn_user_id || room.current_turn_user_id === currentUser?.id;
  const activeFriendsTheme = isFriendsHighlights
    ? FRIENDS_HIGHLIGHT_THEMES[
        Math.max(0, (currentTurnIndex - 1) % FRIENDS_HIGHLIGHT_THEMES.length)
      ]
    : null;

  // Fill the prompt from saved movie analysis when available; use legacy hints otherwise.
  const handleFillHint = async () => {
    if (isFriendScene) {
      if (movieScene) {
        if (isRefreshingSoloPrompt) return;
        setIsRefreshingSoloPrompt(true);
        try {
          const refreshedStory = await refreshSoloFriendScene(
            room.id,
            activeMovieId,
            currentTurnIndex,
          );
          const refreshedScene = movieAnalysisScene(
            refreshedStory,
            currentTurnIndex,
          );
          if (refreshedScene) {
            setLoadedMovieStory(refreshedStory);
            setMovieSceneDescription(refreshedScene.visual_description);
            setSceneText(refreshedScene.video_prompt);
          }
        } catch (error) {
          Alert.alert(
            "Prompt Refresh Failed",
            error instanceof Error ? error.message : "Please try again.",
          );
        } finally {
          setIsRefreshingSoloPrompt(false);
        }
        return;
      }
      const hints = [
        'Front-facing, eye-level medium close-up of one friend smiling and saying, "We finally made it!"',
        'Front-facing, eye-level medium close-up of one friend raising a hand and saying, "We did it together!"',
        'Front-facing, eye-level medium close-up of one friend pointing aside and saying, "Look, it is just over there!"',
        'Front-facing, eye-level medium close-up of one friend waving and saying, "See you on our next adventure!"',
      ];
      setSceneText(hints[currentTurnIndex - 1]);
      return;
    }
    if (movieScene) {
      setSceneText(movieScene.video_prompt);
      return;
    }
    if (isFriendsHighlights) {
      // 1-Person Solo Highlight Reel: modulo rotation guarantees unique cinematic theme for any crew size
      const actorName = currentUser?.username || `Friend ${currentTurnIndex}`;
      const themeIndex = Math.max(
        0,
        (currentTurnIndex - 1) % FRIENDS_HIGHLIGHT_THEMES.length,
      );
      const theme = FRIENDS_HIGHLIGHT_THEMES[themeIndex];

      setShot1Subject(theme.subject(actorName));
      setShot1Camera(theme.camera);
      setShot1Action(theme.action(actorName));
      setShot1Dialogue(theme.dialogue(actorName));
      setShot1Sound(theme.sound);
    } else {
      // Micro-Scene hint: 2-Person Standoff (Leo & Mia)
      if (currentTurnIndex === 1) {
        setShot1Subject(
          "Leo and Mia standing at the breakroom, looking and spotting a single glazed doughnut in an open pink pastry box, on a quite far counter at the central kitchen island.",
        );
        setShot1Camera(
          "Dramatic slow push-in alternating between tense extreme close-ups of their widened eyes and a glorious golden close-up of the doughnut.",
        );
        setShot1Action(
          "Leo and Mia freeze mid-step, locking eyes across the breakroom with intense competitive determination.",
        );
        setShot1Dialogue('Leo whispers: "There can only be one."');
        setShot1Sound(
          "Western standoff whistling whistle, ticking clock, subtle dramatic tension drone.",
        );
      } else if (currentTurnIndex === 2) {
        setShot1Subject(
          "Leo and Mia start sprinting towards the counter where the single donut is, across the sleek modern office breakroom.",
        );
        setShot1Camera(
          "Dynamic low-angle tracking shot panning fast with rapid cuts showing sneakers squeaking and chairs being dodged in slow motion.",
        );
        setShot1Action(
          "Both run towards the open pink pastry box,with a single donut in it, dodging the table and chairs. They reach the box at the same time, both lunging for it.",
        );
        setShot1Dialogue('Mia smirks: "Not on my watch, Leo!" while running.');
        setShot1Sound(
          "Fast energetic timpani drum roll, sliding squeak on polished floor, dramatic freeze impact whoosh.",
        );
      } else {
        setShot1Subject(
          "Leo and Mia standing side-by-side at the kitchen counter with a small open pink pastry box with a single doughnut in it.",
        );
        setShot1Camera(
          "Warm, cinematic medium two-shot with soft natural daylight streaming through breakroom windows, 35mm lens.",
        );
        setShot1Action(
          "Leo catches his breath, smiles, pulls out a clean butter knife to slice the doughnut cleanly in half, and hands half to Mia.",
        );
        setShot1Dialogue(
          'Mia laughs: "Truce. But coffee is on you next time."',
        );
        setShot1Sound(
          "Cheerful upbeat jazz piano jingle, gentle knife slice crunch, happy laughter ambience.",
        );
      }
    }
  };

  // Visual Continuity: Chained last second frame from prior scene
  const prevSceneIndex = currentTurnIndex - 1;
  const prevSceneTurn =
    currentTurnIndex > 1
      ? turns.find((t) => t.turn_index === prevSceneIndex)
      : null;
  const prevSceneVideoUrl =
    prevSceneTurn?.clip_video_url ||
    (Array.isArray(room.block_video_urls)
      ? room.block_video_urls[prevSceneIndex - 1]
      : null) ||
    null;

  // Per-scene cache map for chained frame screenshots keyed strictly by previous scene index: { [prevSceneIndex]: url }
  const [cachedChainedFrames, setCachedChainedFrames] = useState<
    Record<number, string>
  >({});

  // Chained previous frame is STRICTLY null for Scene 1!
  // For Scene 2+, it strictly resolves from Scene (currentTurnIndex - 1)'s extracted frame
  const chainedPrevFrame =
    currentTurnIndex > 1
      ? cachedChainedFrames[prevSceneIndex] ||
        (prevSceneTurn?.last_frame_url &&
        isFrameScreenshot(prevSceneTurn.last_frame_url)
          ? prevSceneTurn.last_frame_url
          : null) ||
        null
      : null;

  const [isCapturingPrevFrame, setIsCapturingPrevFrame] = useState(false);
  const [previewFrameModalVisible, setPreviewFrameModalVisible] =
    useState(false);

  // Auto-extract a near-final screenshot (~4.8s) from the previous scene if not yet captured
  React.useEffect(() => {
    if (
      !isFriendsHighlights &&
      !isFriendScene &&
      currentTurnIndex > 1 &&
      !chainedPrevFrame &&
      prevSceneVideoUrl &&
      !isCapturingPrevFrame
    ) {
      let isCancelled = false;
      const captureFrame = async () => {
        setIsCapturingPrevFrame(true);
        try {
          console.log(
            `📸 [StoryRoomScreen] Auto-capturing last second frame for Scene ${prevSceneIndex} from video:`,
            prevSceneVideoUrl,
          );
          const frameUrl = await extractLastFrameFromVideo(
            prevSceneVideoUrl,
            room.id,
            prevSceneIndex,
          );
          if (frameUrl && !isCancelled) {
            console.log(
              `📸 [StoryRoomScreen] Captured last frame for Scene ${prevSceneIndex}:`,
              frameUrl,
            );
            setCachedChainedFrames((prev) => ({
              ...prev,
              [prevSceneIndex]: frameUrl,
            }));
            useRoomStore.setState((state) => ({
              turns: state.turns.map((t) =>
                t.turn_index === prevSceneIndex
                  ? { ...t, last_frame_url: frameUrl }
                  : t,
              ),
            }));
            if (room.id && !room.id.startsWith("room_")) {
              await supabase
                .from("story_turns")
                .update({ last_frame_url: frameUrl })
                .eq("room_id", room.id)
                .eq("turn_index", prevSceneIndex);
            }
          }
        } catch (err) {
          console.warn("[StoryRoomScreen] Auto-capture frame error:", err);
        } finally {
          if (!isCancelled) setIsCapturingPrevFrame(false);
        }
      };
      captureFrame();
      return () => {
        isCancelled = true;
      };
    }
  }, [
    currentTurnIndex,
    chainedPrevFrame,
    isFriendsHighlights,
    prevSceneVideoUrl,
    room.id,
    prevSceneIndex,
  ]);

  const handleRecapturePrevFrame = async () => {
    if (isFriendsHighlights) return;
    if (!prevSceneVideoUrl) {
      Alert.alert(
        "No Video",
        `Scene ${prevSceneIndex} video clip not available to capture.`,
      );
      return;
    }
    setIsCapturingPrevFrame(true);
    try {
      console.log(
        `📸 [handleRecapturePrevFrame] Re-capturing last second frame for Scene ${prevSceneIndex} from video:`,
        prevSceneVideoUrl,
      );
      const frameUrl = await extractLastFrameFromVideo(
        prevSceneVideoUrl,
        room.id,
        prevSceneIndex,
      );
      if (frameUrl) {
        setCachedChainedFrames((prev) => ({
          ...prev,
          [prevSceneIndex]: frameUrl,
        }));
        useRoomStore.setState((state) => ({
          turns: state.turns.map((t) =>
            t.turn_index === prevSceneIndex
              ? { ...t, last_frame_url: frameUrl }
              : t,
          ),
        }));
        if (room.id && !room.id.startsWith("room_")) {
          await supabase
            .from("story_turns")
            .update({ last_frame_url: frameUrl })
            .eq("room_id", room.id)
            .eq("turn_index", prevSceneIndex);
        }
        Alert.alert(
          "Frame Captured",
          `Screenshot of Scene ${prevSceneIndex}'s last second captured and set as reference photo!`,
        );
      }
    } catch (e: any) {
      Alert.alert(
        "Capture Failed",
        e?.message || "Could not capture frame from video.",
      );
    } finally {
      setIsCapturingPrevFrame(false);
    }
  };

  // Toggle production format when directing Scene 1
  const handleToggleProjectType = async (newType: ProjectType) => {
    if (turns.length > 0) return;
    setCurrentProjectType(newType);
    try {
      await updateRoom(room.id, {
        project_type: newType,
        duration_mode: "30s",
      });
    } catch (err) {
      console.warn("Failed to update room project type:", err);
    }
  };

  // Clean up audio recording if component unmounts (safe from iOS gesture pop)
  React.useEffect(() => {
    return () => {
      try {
        if (audioRecorder && typeof audioRecorder.stop === "function") {
          audioRecorder.stop().catch(() => {});
        }
      } catch (_e) {
        // Native shared object may already be deallocated during navigation gesture pop
      }
    };
  }, []);

  const [transcribingField, setTranscribingField] = useState<string | null>(
    null,
  );

  const startVoiceRecording = async (fieldKey: string) => {
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Microphone Access Needed",
          "Please allow microphone access to record voice audio.",
        );
        return;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setRecordingField(fieldKey);
    } catch (err: any) {
      console.warn("Voice recording start error:", err);
      Alert.alert(
        "Recording Error",
        err?.message || "Failed to start voice recording.",
      );
    }
  };

  const stopVoiceRecording = async (fieldKey: string) => {
    try {
      setIsUploadingVoice(true);
      setTranscribingField(fieldKey);
      await audioRecorder.stop();
      const localUri = audioRecorder.uri;
      setRecordingField(null);

      if (localUri) {
        const shotNum = fieldKey.startsWith("s1_") ? 1 : 2;
        const uploadedUrl = await uploadVoiceAudio(room.id, localUri, shotNum);

        // Transcribe voice audio to text
        const promptHint = fieldKey.includes("dialogue")
          ? "Character dialogue in a movie scene"
          : fieldKey.includes("camera")
            ? "Cinematic camera shot direction"
            : fieldKey.includes("action")
              ? "Character action and physical movement"
              : fieldKey.includes("sound")
                ? "Foley sound effects and ambient audio"
                : "Scene direction prompt with subject, camera, action, dialogue, sound";

        const transcribed = await transcribeVoiceAudio(
          uploadedUrl || localUri,
          promptHint,
        );
        const resultText = transcribed || "Voice note recorded.";

        switch (fieldKey) {
          case "s1_subject":
            setShot1Subject((prev) =>
              prev ? `${prev} ${resultText}` : resultText,
            );
            break;
          case "s1_camera":
            setShot1Camera((prev) =>
              prev ? `${prev} ${resultText}` : resultText,
            );
            break;
          case "s1_action":
            setShot1Action((prev) =>
              prev ? `${prev} ${resultText}` : resultText,
            );
            break;
          case "s1_dialogue":
            setShot1AudioUrl(uploadedUrl);
            setShot1Dialogue(resultText);
            break;
          case "s1_sound":
            setShot1Sound((prev) =>
              prev ? `${prev} ${resultText}` : resultText,
            );
            break;
          case "mv_prompt":
            setSceneText((prev) =>
              prev ? `${prev} ${resultText}` : resultText,
            );
            break;
        }
      }
    } catch (err: any) {
      console.warn("Voice recording stop error:", err);
      Alert.alert("Audio Upload Error", "Failed to save voice recording.");
    } finally {
      setIsUploadingVoice(false);
      setTranscribingField(null);
    }
  };

  const renderRecordButton = (fieldKey: string) => {
    const isThisFieldRecording = recordingField === fieldKey;
    const isThisFieldTranscribing =
      transcribingField === fieldKey && isUploadingVoice;

    if (isThisFieldRecording || isThisFieldTranscribing) {
      return (
        <TouchableOpacity
          style={styles.micRecordingBtn}
          onPress={() => stopVoiceRecording(fieldKey)}
          activeOpacity={0.8}
          disabled={isThisFieldTranscribing}
        >
          {isThisFieldTranscribing ? (
            <>
              <ActivityIndicator size="small" color="#FFF" />
              <Text style={styles.micRecordingBtnText}>Transcribing...</Text>
            </>
          ) : (
            <>
              <Square size={12} color="#FFF" fill="#FFF" />
              <Text style={styles.micRecordingBtnText}>Stop</Text>
            </>
          )}
        </TouchableOpacity>
      );
    }

    return (
      <TouchableOpacity
        style={styles.micBtn}
        onPress={() => startVoiceRecording(fieldKey)}
        activeOpacity={0.8}
        disabled={isUploadingVoice || Boolean(recordingField)}
      >
        <Mic size={12} color="#8B5CF6" />
        <Text style={styles.micBtnText}>Record</Text>
      </TouchableOpacity>
    );
  };

  const expandCharacterShorthand = (text: string): string => {
    if (!text) return text;
    return text
      .replace(/\b[Cc]1\b/g, "Character 1")
      .replace(/\b[Cc]2\b/g, "Character 2");
  };

  const format5sPrompt = () => {
    if (isFriendScene) return sceneText.trim();
    if (movieScene) return sceneText.trim() || movieScene.video_prompt;
    const sSubject =
      expandCharacterShorthand(shot1Subject.trim()) ||
      "Lead character in the scene.";
    const sCamera =
      expandCharacterShorthand(shot1Camera.trim()) ||
      "Cinematic tracking shot, 35mm lens, atmospheric lighting.";
    const sAction =
      expandCharacterShorthand(shot1Action.trim()) ||
      "Engages naturally in the scene with expressive movement and presence.";
    const sDialogue = expandCharacterShorthand(shot1Dialogue.trim());
    const sSound = expandCharacterShorthand(shot1Sound.trim());
    return `[5-Second Cinematic Scene Directing]
Show exactly one person; keep everyone else offscreen with no crowds or background people.
Subject: ${sSubject}
Camera: ${sCamera}
Action: One simple, readable action that can complete within five seconds. ${sAction}
${sDialogue ? `Dialogue (English, one speaker; translate if needed): "${sDialogue}"\n` : ""}${sSound ? `Sound: ${sSound}\n` : ""}`.trim();
  };

  const hasReadableImage = (uri: string): Promise<boolean> =>
    new Promise((resolve) => {
      Image.getSize(
        uri,
        (width, height) => resolve(width > 0 && height > 0),
        () => resolve(false),
      );
    });

  const handleSubmit = async (useGeneratedIntroOnly = false) => {
    if (
      renderSubmissionRef.current ||
      isLoading ||
      isSavingChar ||
      isSavingCustomIntroImage ||
      isLoadingMovieStory ||
      movieStoryError
    )
      return;
    if (isFriendScene && !sceneText.trim()) {
      Alert.alert(
        "Scene Prompt Needed",
        "Write a scene prompt or tap Fill Hint.",
      );
      return;
    }
    // 1. Credit Check: Render/retake requires 1 credit
    const currentCredits = useAuthStore.getState().user?.credits_balance ?? 0;
    if (currentCredits < 1) {
      Alert.alert(
        "🎬 1 Credit Needed",
        `You need at least 1 credit to direct and render a ${sceneSeconds}-second scene.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Get Credits",
            style: "default",
            onPress: () => usePaywallStore.getState().openPaywall(),
          },
        ],
      );
      return;
    }

    const isDirectedScene = true;

    let finalPrompt = "";
    let shotData: Partial<StoryTurn> | undefined = undefined;

    if (isFriendScene) {
      finalPrompt = sceneText.trim();
      shotData = { shot_1_action: finalPrompt };
    } else if (movieScene) {
      finalPrompt = format5sPrompt();
      shotData = {
        shot_1_subject:
          movieSceneDescription.trim() || movieScene.visual_description,
        shot_1_action: finalPrompt,
      };
    } else if (isDirectedScene) {
      finalPrompt = format5sPrompt();

      const sSubject =
        expandCharacterShorthand(shot1Subject.trim()) ||
        "Lead character in the scene.";
      const sCamera =
        expandCharacterShorthand(shot1Camera.trim()) ||
        "Cinematic tracking shot, 35mm lens, atmospheric lighting.";
      const sAction =
        expandCharacterShorthand(shot1Action.trim()) ||
        "Engages naturally in the scene with expressive movement and presence.";
      const sDialogue = expandCharacterShorthand(shot1Dialogue.trim());
      const sSound = expandCharacterShorthand(shot1Sound.trim());

      shotData = {
        shot_1_subject: sSubject,
        shot_1_camera: sCamera,
        shot_1_action: sAction,
        shot_1_dialogue: sDialogue || null,
        shot_1_sound: sSound || null,
        shot_1_audio_url: shot1AudioUrl || null,
      };
    } else {
      if (!sceneText.trim()) return;
      let text = expandCharacterShorthand(sceneText.trim());
      const isFinalScene = currentTurnIndex >= maxTurns;
      if (
        !isFriendsHighlights &&
        !isFinalScene &&
        !text.toLowerCase().includes("freeze in place") &&
        !text.toLowerCase().includes("look straight into the camera") &&
        !text.toLowerCase().includes("look directly at the camera")
      ) {
        text = `${text}\nIn the final second, all characters stop moving, freeze in place, and look straight into the camera with full body visible, without any sound.`;
      }
      finalPrompt = text;
    }

    // Layer 1 Filter (Obscenity & Profanity Filter)
    const promptToCheck = [finalPrompt, descA, descB]
      .filter(Boolean)
      .join("\n");
    const localSafetyCheck = checkPromptObscenityLocal(promptToCheck);
    if (!localSafetyCheck.passed) {
      Alert.alert(
        "Content Flagged (Layer 1: Obscenity Filter)",
        localSafetyCheck.reason ||
          "Prohibited language or explicit words detected. Please revise your scene prompt before rendering.",
      );
      return;
    }

    renderSubmissionRef.current = true;
    setIsSubmittingRender(true);
    if (useGeneratedIntroOnly) setComposedReferencePreview(null);
    const controller = new AbortController();
    preparationControllerRef.current = controller;
    let submitted = false;
    let preparedReferenceReady = false;
    const submissionCancelled = () =>
      controller.signal.aborted ||
      (!mountedRef.current && !submissionHandedOffRef.current) ||
      useAuthStore.getState().session?.user?.id !== currentAccountId;
    const releasePreparationTime = await acquireBackgroundExecution();
    try {
      const pictureOwnerId = currentAccountId;
      const renderPicture = isMicroSceneFirst ? ownPicture : null;
      if (
        useAuthStore.getState().session?.user?.id !== pictureOwnerId ||
        controller.signal.aborted
      ) {
        throw new SceneReferenceError(
          "CANCELLED",
          "Picture preparation cancelled.",
        );
      }
      let photoForScene = isMicroSceneFirst
        ? introSceneReference
        : !isFriendsHighlights && currentTurnIndex > 1
          ? chainedPrevFrame || leadPhoto
          : leadPhoto;
      if (!photoForScene) {
        Alert.alert(
          isMicroSceneFirst ? "Intro Image Not Ready" : "Photo Required",
          isMicroSceneFirst
            ? "The generated intro image is still loading. Please wait a moment and try again."
            : "Upload a photo in Visual Character Reference before rendering this scene.",
        );
        return;
      }
      if (
        isMicroSceneFirst &&
        renderPicture &&
        generatedIntroImage &&
        !useGeneratedIntroOnly
      ) {
        const prepared = await prepareSceneReference({
          roomId: room.id,
          scope: referenceCacheScope,
          introImageUrl: generatedIntroImage,
          personImageUrl: renderPicture.imageUrl,
          personReferenceId: renderPicture.referenceId,
          signal: controller.signal,
          onPersonSelected: () => {
            if (submissionCancelled()) return;
            submissionHandedOffRef.current = true;
            useRoomStore.setState({
              isGenerating: true,
              generatingMovieId: activeMovieId,
              generatingSceneIndex: currentTurnIndex,
              generationStage: 1,
              generationProgress: "Preparing your scene…",
              activeRoom: {
                ...room,
                movie_id: activeMovieId,
                target_scene_index: currentTurnIndex,
                current_block_index: currentTurnIndex,
              },
            });
            redirectToCrew();
          },
          selectPerson: (people) =>
            new Promise<number | null>((resolve) => {
              if (controller.signal.aborted || !mountedRef.current) {
                resolve(null);
                return;
              }
              personSelectionResolverRef.current = resolve;
              personPickerPresentedRef.current = Platform.OS === "ios";
              setPersonChoices(people);
            }),
          onStage: (stage) => {
            if (!controller.signal.aborted && mountedRef.current)
              setReferenceStage(stage);
          },
          onPreview: (uri) => {
            if (!controller.signal.aborted && mountedRef.current)
              setComposedReferencePreview(uri);
          },
        });
        if (!(prepared.width > 0 && prepared.height > 0) ||
            !prepared.imageUrl.startsWith("https://") || !prepared.composition.reference_path) {
          throw new Error("The prepared scene picture is unavailable. Please try again.");
        }
        preparedReferenceReady = true;
        photoForScene = prepared.localUri;
        shotData = {
          ...shotData,
          reference_composition: prepared.composition,
        };
      }
      if (submissionCancelled()) return;
      if (!preparedReferenceReady && !(await hasReadableImage(photoForScene))) {
        Alert.alert(
          "Invalid Photo",
          "The selected photo cannot be opened. Choose another photo before rendering.",
        );
        return;
      }

      // Only the generated intro is saved in shared movie/turn caches. The server
      // resolves the private composite from its owner-bound storage path.
      if (
        shotData?.reference_composition?.reference_path &&
        generatedIntroImage
      ) {
        photoForScene = generatedIntroImage;
      }
      let finalCharA = photoForScene;
      if (
        finalCharA &&
        (finalCharA.startsWith("file://") ||
          finalCharA.startsWith("content://") ||
          finalCharA.startsWith("ph://"))
      ) {
        try {
          finalCharA = await uploadReferenceImage(room.id, finalCharA, 10);
          if (mountedRef.current) setCharA(finalCharA);
        } catch (err) {
          console.warn("Failed to upload lead character photo on submit:", err);
          Alert.alert(
            "Photo Upload Failed",
            err instanceof Error
              ? err.message
              : "Please choose the photo again and retry.",
          );
          return;
        }
      }

      if (
        !finalCharA?.startsWith("https://") ||
        (!preparedReferenceReady && !(await hasReadableImage(finalCharA)))
      ) {
        Alert.alert(
          "Invalid Photo",
          "The photo is unavailable. Remove it and take another photo.",
        );
        return;
      }

      let finalCharB = charB;
      if (
        finalCharB &&
        (finalCharB.startsWith("file://") ||
          finalCharB.startsWith("content://") ||
          finalCharB.startsWith("ph://"))
      ) {
        try {
          finalCharB = await uploadReferenceImage(room.id, finalCharB, 11);
          if (mountedRef.current) setCharB(finalCharB);
        } catch (err) {
          console.warn("Failed to upload character B photo on submit:", err);
          Alert.alert(
            "Photo Upload Failed",
            err instanceof Error
              ? err.message
              : "Please choose another photo and retry.",
          );
          return;
        }
      }

      const storeRoom = useRoomStore.getState().activeRoom;
      // For Micro-Scene (Scene 2 & 3): Screenshot of last second of prior scene REPLACES the lead character photo.
      // For Friends Highlights: Every scene uses the character photo reference directly (never chained frames).
      // For Friends Highlights Scene 2+: Empty unless the user explicitly uploaded a photo for this scene!
      const isFriendsScene2PlusDirect =
        isFriendsHighlights && currentTurnIndex > 1;
      const effectiveCharA =
        !isFriendsHighlights &&
        !isFriendScene &&
        currentTurnIndex > 1 &&
        chainedPrevFrame
          ? chainedPrevFrame
          : isFriendsHighlights
            ? finalCharA || null
            : finalCharA ||
              room.original_character_a_url ||
              (!isFrameScreenshot(room.character_a_url)
                ? room.character_a_url
                : null) ||
              storeRoom?.character_a_url ||
              null;
      const effectiveCharB = isFriendScene
        ? null
        : isFriendsScene2PlusDirect
          ? finalCharB || null
          : finalCharB ||
            room.character_b_url ||
            storeRoom?.character_b_url ||
            null;
      const effectiveDescA = isFriendsScene2PlusDirect
        ? descA || ""
        : descA !== undefined
          ? descA
          : room.character_a_desc || storeRoom?.character_a_desc || "";
      const effectiveDescB = isFriendsScene2PlusDirect
        ? descB || ""
        : descB !== undefined
          ? descB
          : room.character_b_desc || storeRoom?.character_b_desc || "";
      const effectiveRefs = [effectiveCharA, effectiveCharB].filter(
        Boolean,
      ) as string[];

      // Save characters to persistent movie storage WITHOUT destroying original lead character photo
      try {
        const movieCharKey = `@cinerelay_movie_chars_${currentAccountId}_${room.id}_${activeMovieId}`;
        const existingRaw = await AsyncStorage.getItem(movieCharKey);
        const existingChars = existingRaw ? JSON.parse(existingRaw) : {};
        const originalA =
          currentTurnIndex === 1
            ? isFriendsHighlights
              ? finalCharA
              : finalCharA ||
                existingChars.original_character_a_url ||
                room.original_character_a_url
            : existingChars.original_character_a_url ||
              room.original_character_a_url ||
              (!isFrameScreenshot(finalCharA) ? finalCharA : null);

        if (!isFriendsHighlights || currentTurnIndex === 1) {
          await AsyncStorage.setItem(
            movieCharKey,
            JSON.stringify({
              ...existingChars,
              original_character_a_url: originalA,
              character_a_url:
                currentTurnIndex === 1
                  ? finalCharA
                  : originalA || existingChars.character_a_url,
              character_b_url: effectiveCharB,
              character_a_desc: effectiveDescA,
              character_b_desc: effectiveDescB,
            }),
          );
        }
      } catch (saveErr) {
        console.warn("Failed to persist movie chars on submit:", saveErr);
      }

      // Save scene-specific character photo for retakes
      try {
        const sceneCharKey = `@cinerelay_scene_char_${currentAccountId}_${room.id}_${activeMovieId}_${currentTurnIndex}`;
        await AsyncStorage.setItem(
          sceneCharKey,
          JSON.stringify({
            character_a_url: effectiveCharA,
            character_b_url: effectiveCharB,
            character_a_desc: effectiveDescA,
            character_b_desc: effectiveDescB,
            reference_images: effectiveRefs,
            reference_composition: shotData?.reference_composition,
          }),
        );
      } catch (err) {
        console.warn("Failed to persist scene char for retake:", err);
      }

      const updatedRoom: StoryRoom = {
        ...room,
        story: loadedMovieStory,
        movie_id: activeMovieId,
        target_scene_index: currentTurnIndex,
        original_character_a_url: isFriendsScene2PlusDirect
          ? room.original_character_a_url
          : currentTurnIndex === 1
            ? finalCharA
            : room.original_character_a_url ||
              (!isFrameScreenshot(finalCharA) ? finalCharA : null),
        character_a_url: effectiveCharA,
        character_b_url: effectiveCharB,
        character_a_desc: effectiveDescA,
        character_b_desc: effectiveDescB,
        reference_images: isFriendsScene2PlusDirect
          ? effectiveRefs
          : effectiveRefs.length > 0
            ? effectiveRefs
            : room.reference_images || [],
      };

      if (submissionCancelled()) return;
      if (mountedRef.current) setReferenceStage(null);
      const ok = await submitTurn(finalPrompt, shotData, updatedRoom);
      submitted = ok;
      if (submissionCancelled()) return;
      if (ok) {
        // Native navigation can be suspended while backgrounded. Preserve the
        // successful submission redirect until the app can display Film Crew.
        if (!submissionHandedOffRef.current) {
          redirectToCrew();
        }
      } else {
        if (mountedRef.current) setIsSubmittingRender(false);
        Alert.alert(
          "Scene Could Not Start",
          useRoomStore.getState().error || "Please try again.",
        );
      }
    } catch (error) {
      if (
        submissionCancelled() ||
        (error instanceof SceneReferenceError && error.code === "CANCELLED")
      )
        return;
      if (mountedRef.current) setComposedReferencePreview(null);
      if (
        error instanceof SceneReferenceError &&
        error.code === "UNSUPPORTED"
      ) {
        if (mountedRef.current) setReferenceUnavailableReason(error.message);
      } else if (
        error instanceof SceneReferenceError &&
        error.code === "DOWNLOAD_FAILED"
      ) {
        Alert.alert("Picture Download Failed", error.message, [
          { text: "Cancel", style: "cancel" },
          {
            text: "Try Again",
            onPress: () => void handleSubmit(useGeneratedIntroOnly),
          },
        ]);
      } else {
        Alert.alert(
          "Scene Could Not Start",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    } finally {
      releasePreparationTime();
      if (submissionHandedOffRef.current && !submitted) {
        const state = useRoomStore.getState();
        if (
          state.generatingMovieId === activeMovieId &&
          state.generatingSceneIndex === currentTurnIndex
        ) {
          useRoomStore.setState({
            isGenerating: false,
            generatingMovieId: null,
            generatingSceneIndex: null,
            generationStage: 0,
            generationProgress: "",
          });
        }
      }
      submissionHandedOffRef.current = false;
      if (preparationControllerRef.current === controller)
        preparationControllerRef.current = null;
      renderSubmissionRef.current = false;
      if (mountedRef.current) {
        if (controller.signal.aborted) setComposedReferencePreview(null);
        finishPersonSelection(null);
        setReferenceStage(null);
        setIsSubmittingRender(false);
      }
    }
  };

  React.useEffect(() => {
    if (mediaLibraryPermissionRef.current) return;
    ImagePicker.getMediaLibraryPermissionsAsync()
      .then((permission) => {
        mediaLibraryPermissionRef.current = permission;
      })
      .catch(() => {
        // The picker can still request permission when the user taps Gallery.
      });
  }, []);

  const handlePickFromCamera = async (facing: "front" | "back") => {
    try {
      let permissionResult = await ImagePicker.getCameraPermissionsAsync();
      if (!permissionResult.granted) {
        permissionResult = await ImagePicker.requestCameraPermissionsAsync();
      }
      if (!permissionResult.granted) {
        Alert.alert(
          "Permission Required",
          "Camera access is needed to capture reference photos.",
        );
        return;
      }

      if (!isFriendsHighlights) {
        const result = await ImagePicker.launchCameraAsync({
          allowsEditing: false,
          quality: 0.65,
        });
        if (!result.canceled && result.assets?.[0]?.uri) {
          void handleSaveCharacterDetails(result.assets[0].uri, "A");
        }
        return;
      }

      setCameraFacing(facing);
      setTimeout(() => setIsCameraVisible(true), 300);
    } catch (err: any) {
      console.warn("Camera photo error:", err);
    }
  };

  const handlePickFromGallery = async () => {
    if (isOpeningGallery) return;
    setIsOpeningGallery(true);
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      let permissionResult =
        mediaLibraryPermissionRef.current ||
        (await ImagePicker.getMediaLibraryPermissionsAsync());
      if (!permissionResult.granted) {
        permissionResult =
          await ImagePicker.requestMediaLibraryPermissionsAsync();
      }
      mediaLibraryPermissionRef.current = permissionResult;
      if (!permissionResult.granted) {
        Alert.alert(
          "Permission Required",
          "Photo library access is needed to pick reference art.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 0.65,
      });
      if (!result.canceled && result.assets?.[0]?.uri) {
        void handleSaveCharacterDetails(result.assets[0].uri, "A");
      }
    } catch (err: any) {
      console.warn("Gallery picker error:", err);
    } finally {
      setIsOpeningGallery(false);
    }
  };

  const handleRemoveVisualPhoto = async () => {
    const photoUrl = leadPhoto;
    if (!photoUrl || isSavingChar) return;
    setIsSavingChar(true);
    setIsRemovingVisualPhoto(true);
    try {
      if (currentUser?.avatar_url === photoUrl) {
        const removed = await removeDirectorPhoto();
        if (!removed) throw new Error("Could not remove the Director photo.");
      } else {
        const updatedRefs = [...(room.reference_images || [])].map((url) =>
          url === photoUrl ? "" : url,
        );
        const updates: Partial<StoryRoom> = {
          character_a_url:
            charA === photoUrl || room.character_a_url === photoUrl
              ? null
              : room.character_a_url,
          reference_images: updatedRefs,
        };
        if (room.original_character_a_url === photoUrl) {
          updates.original_character_a_url = null;
        }
        await updateRoom(room.id, updates);

        const clearPhoto = (record: any) => {
          if (!record || typeof record !== "object") return record;
          const cleaned = { ...record };
          if (cleaned.character_a_url === photoUrl)
            cleaned.character_a_url = null;
          if (cleaned.original_character_a_url === photoUrl) {
            cleaned.original_character_a_url = null;
          }
          if (Array.isArray(cleaned.reference_images)) {
            cleaned.reference_images = cleaned.reference_images.map(
              (url: string) => (url === photoUrl ? "" : url),
            );
          }
          return cleaned;
        };
        const keys = [
          `@cinerelay_movie_chars_${currentAccountId}_${room.id}_${activeMovieId}`,
          `@cinerelay_scene_char_${currentAccountId}_${room.id}_${activeMovieId}_${currentTurnIndex}`,
          `@cinerelay_short_movies_${room.id}`,
        ];
        await Promise.all(
          keys.map(async (key) => {
            const raw = await AsyncStorage.getItem(key);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            const cleaned = Array.isArray(parsed)
              ? parsed.map(clearPhoto)
              : clearPhoto(parsed);
            if (JSON.stringify(cleaned) !== JSON.stringify(parsed)) {
              await AsyncStorage.setItem(key, JSON.stringify(cleaned));
            }
          }),
        );
      }
      setCharA(null);
    } catch (error) {
      console.warn("Failed to remove visual character photo:", error);
      Alert.alert("Could Not Remove Photo", "Please try again.");
    } finally {
      setIsSavingChar(false);
      setIsRemovingVisualPhoto(false);
    }
  };

  const handleChangePhoto = () => {
    const options: NonNullable<Parameters<typeof Alert.alert>[2]> = [
      {
        text: "Snap Camera",
        onPress: () => void handlePickFromCamera("front"),
      },
      { text: "Photo Gallery", onPress: () => void handlePickFromGallery() },
    ];
    if (leadPhoto) {
      options.push({
        text: "Remove Photo",
        style: "destructive",
        onPress: () => void handleRemoveVisualPhoto(),
      });
    }
    options.push({ text: "Cancel", style: "cancel" });
    Alert.alert("Change Photo", "Choose how to update your photo.", options);
  };

  const handleSaveCharacterDetails = async (
    photoUriToSave: string,
    slot: "A" | "B" = "A",
  ) => {
    if (isFriendsHighlights && slot === "A" && !photoUriToSave) {
      Alert.alert(
        "Photo Required",
        "Take a Front Camera or Back Camera photo to continue.",
      );
      return;
    }
    if (
      isFriendsHighlights &&
      slot === "A" &&
      photoUriToSave &&
      !(await hasReadableImage(photoUriToSave))
    ) {
      Alert.alert(
        "Invalid Photo",
        "The selected photo cannot be opened. Please take another photo.",
      );
      return;
    }
    // When a photo is provided, clear appearance text so only the visual photo reference is used
    const trimmed = "";
    setIsSavingChar(true);

    try {
      let finalPhotoUrl = photoUriToSave;
      if (
        photoUriToSave &&
        (photoUriToSave.startsWith("file://") ||
          photoUriToSave.startsWith("content://") ||
          photoUriToSave.startsWith("ph://"))
      ) {
        finalPhotoUrl = await uploadReferenceImage(
          room.id,
          photoUriToSave,
          slot === "A" ? 10 : 20,
        );
      }
      if (
        isFriendsHighlights &&
        slot === "A" &&
        (!finalPhotoUrl?.startsWith("https://") ||
          !(await hasReadableImage(finalPhotoUrl)))
      ) {
        throw new Error("The uploaded photo is unavailable or invalid.");
      }

      if (slot === "A" && finalPhotoUrl !== currentUser?.avatar_url) {
        if (!(await updateProfile({ avatar_url: finalPhotoUrl }))) {
          throw new Error("Could not save the photo to your Director profile.");
        }
      }

      let updatedCharA = charA;
      let updatedCharB = charB;
      let updatedDescA = descA;
      let updatedDescB = descB;
      const updatedRefs = [...(room.reference_images || [])];

      if (slot === "A") {
        updatedDescA = trimmed;
        updatedCharA = finalPhotoUrl;
        setDescA(trimmed);
        setCharA(finalPhotoUrl);
        if (finalPhotoUrl) {
          updatedRefs[0] = finalPhotoUrl;
        } else {
          updatedRefs[0] = "";
        }
      } else {
        updatedDescB = trimmed;
        updatedCharB = finalPhotoUrl;
        setDescB(trimmed);
        setCharB(finalPhotoUrl);
        if (finalPhotoUrl) {
          updatedRefs[1] = finalPhotoUrl;
        } else {
          updatedRefs[1] = "";
        }
      }

      const shouldSaveAsLeadPhoto =
        !isFriendsHighlights || currentTurnIndex === 1;

      const movieCharData = {
        ...(slot === "A" && shouldSaveAsLeadPhoto
          ? { original_character_a_url: updatedCharA }
          : {}),
        character_a_url: updatedCharA,
        character_b_url: updatedCharB,
        character_a_desc: updatedDescA,
        character_b_desc: updatedDescB,
        reference_images: updatedRefs,
      };

      if (shouldSaveAsLeadPhoto) {
        // 1. Save to movie-specific storage
        await AsyncStorage.setItem(
          `@cinerelay_movie_chars_${currentAccountId}_${room.id}_${activeMovieId}`,
          JSON.stringify(movieCharData),
        );

        // 2. Sync to short movies array in AsyncStorage
        try {
          const moviesKey = `@cinerelay_short_movies_${room.id}`;
          const storedMovies = await AsyncStorage.getItem(moviesKey);
          if (storedMovies) {
            const list: any[] = JSON.parse(storedMovies);
            const idx = list.findIndex((m) => m.id === activeMovieId);
            if (idx >= 0) {
              list[idx] = { ...list[idx], ...movieCharData };
              await AsyncStorage.setItem(moviesKey, JSON.stringify(list));
            }
          }
        } catch (err) {
          console.warn(
            "Failed to update short movie list on save character:",
            err,
          );
        }
      }

      // Save scene-specific character details for retake
      try {
        const sceneCharKey = `@cinerelay_scene_char_${currentAccountId}_${room.id}_${activeMovieId}_${currentTurnIndex}`;
        await AsyncStorage.setItem(
          sceneCharKey,
          JSON.stringify({
            character_a_url: updatedCharA,
            character_b_url: updatedCharB,
            character_a_desc: updatedDescA,
            character_b_desc: updatedDescB,
            reference_images: updatedRefs,
          }),
        );
      } catch (_e) {}

      // 3. Update active room for edge functions & video generation
      await updateRoom(room.id, {
        ...(slot === "A" && shouldSaveAsLeadPhoto
          ? { original_character_a_url: updatedCharA }
          : {}),
        character_a_desc: updatedDescA,
        character_a_url: updatedCharA,
        character_b_desc: updatedDescB,
        character_b_url: updatedCharB,
        reference_images: updatedRefs,
      });
    } catch (err: any) {
      console.warn("Failed to save character details:", err);
      Alert.alert(
        "Error",
        "Failed to save character details. Please try again.",
      );
    } finally {
      setIsSavingChar(false);
    }
  };

  const handlePickCustomIntroImage = async (source: "camera" | "gallery") => {
    if (!room.id || isSavingCustomIntroImage || renderSubmissionRef.current)
      return;
    setIsSavingCustomIntroImage(true);
    try {
      const permission =
        source === "camera"
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Permission Required",
          source === "camera"
            ? "Camera access is needed to take your picture."
            : "Photo library access is needed to choose your picture.",
        );
        return;
      }

      const result =
        source === "camera"
          ? await ImagePicker.launchCameraAsync({
              mediaTypes: ["images"],
              allowsEditing: false,
              quality: 0.8,
            })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ["images"],
              allowsEditing: false,
              quality: 0.8,
            });
      const imageUri = !result.canceled ? result.assets?.[0]?.uri : undefined;
      if (!imageUri) return;

      const ownerId = currentAccountId;
      if (!ownerId || useAuthStore.getState().session?.user?.id !== ownerId) return;
      personalPictureRevisionRef.current++;
      const picture = await saveLocalScenePicture(ownerId, room.id, activeMovieId, imageUri);
      if (useAuthStore.getState().session?.user?.id === ownerId && ownerId) {
        setPersonalPicture({
          ownerId,
          movieId: `${room.id}:${activeMovieId}`,
          picture,
        });
      }
    } catch (error) {
      Alert.alert(
        "Could Not Save Picture",
        error instanceof Error
          ? error.message
          : "Could not save your picture on this device. Please try again.",
      );
    } finally {
      setIsSavingCustomIntroImage(false);
    }
  };

  const handleAddCustomIntroImage = () => {
    if (
      isSavingCustomIntroImage ||
      renderSubmissionRef.current
    )
      return;
    Alert.alert("Add Your Picture", "Choose how to add your picture.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Photo Gallery",
        onPress: () => void handlePickCustomIntroImage("gallery"),
      },
      {
        text: "Snap Camera",
        onPress: () => void handlePickCustomIntroImage("camera"),
      },
    ]);
  };

  const removeCustomIntroImage = async () => {
    if (
      !customIntroImage ||
      isSavingCustomIntroImage ||
      renderSubmissionRef.current
    )
      return;
    setIsSavingCustomIntroImage(true);
    try {
      const ownerId = currentAccountId;
      if (!ownerId) return;
      personalPictureRevisionRef.current++;
      await removeLocalScenePicture(ownerId, room.id, activeMovieId);
      if (useAuthStore.getState().session?.user?.id === ownerId)
        setPersonalPicture(null);
    } catch (error) {
      Alert.alert(
        "Picture Removal Failed",
        error instanceof Error
          ? error.message
          : "Could not remove your picture. Please try again.",
      );
    } finally {
      setIsSavingCustomIntroImage(false);
    }
  };

  const handleRemoveCustomIntroImage = () => {
    if (
      !customIntroImage ||
      isSavingCustomIntroImage ||
      renderSubmissionRef.current
    )
      return;
    if (!generatedIntroImage) {
      Alert.alert(
        "Intro Image Unavailable",
        "The generated intro image must be ready before removing your picture.",
      );
      return;
    }
    Alert.alert(
      "Remove Your Picture?",
      "The generated intro image will become the scene visual reference.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove Picture",
          style: "destructive",
          onPress: () => void removeCustomIntroImage(),
        },
      ],
    );
  };

  // All hooks above remain active, but revoked room content is no longer rendered.
  const crewAvailable = useCrewAvailability(room.id);
  if (!crewAvailable)
    return (
      <View
        style={[styles.container, { justifyContent: "center", padding: 24 }]}
      >
        <Text
          style={{
            color: THEME.colors.text,
            textAlign: "center",
            marginBottom: 20,
          }}
        >
          This crew is no longer available to your account.
        </Text>
        <TouchableOpacity onPress={onBack} style={styles.submitBtn}>
          <Text style={styles.submitBtnText}>Go back</Text>
        </TouchableOpacity>
      </View>
    );

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={20} color="#FFF" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {room.current_scene_title || room.title}
          </Text>
          <Text style={styles.headerSub}>
            {currentProjectType === "friends_highlights"
              ? `Scene ${Math.min(maxTurns, currentTurnIndex)} of ${maxTurns} • Friends Highlights`
              : currentProjectType === "friend_scene"
                ? `Scene ${Math.min(maxTurns, currentTurnIndex)} of ${maxTurns} • ${maxTurns * sceneSeconds + 5}s Friend-Scene`
                : `Scene ${Math.min(maxTurns, currentTurnIndex)} of ${maxTurns} • ${maxTurns * sceneSeconds + 5}s Micro-Scene`}
          </Text>
        </View>
        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScrollBeginDrag={() => Keyboard.dismiss()}
        showsVerticalScrollIndicator={false}
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
      >
        {/* Turn Progress Tracker */}
        <View style={styles.trackerRow}>
          {sceneChecklist.map(({ sceneIndex: step, isFinished, reservedUsername }) => {
            const isCurrent = currentTurnIndex === step;
            const isMilestone = step % 3 === 0;

            return (
              <View
                key={step}
                style={styles.trackerStep}
                accessible
                accessibilityLabel={`Scene ${step}, ${reservedUsername}, ${isFinished ? "video generated" : isLoadingSceneChecklist ? "checking video" : "video not generated"}`}
              >
                <View
                  style={[
                    styles.trackerDot,
                    isFinished && styles.trackerDotFinished,
                    isCurrent && !isFinished && styles.trackerDotCurrent,
                    isMilestone &&
                      !isFinished &&
                      !isCurrent && {
                        borderColor: "#EC4899",
                        borderWidth: 1.5,
                      },
                  ]}
                >
                  {isFinished ? (
                    <CheckCircle size={14} color="#FFF" />
                  ) : isLoadingSceneChecklist ? (
                    <ActivityIndicator size="small" color={THEME.colors.textMuted} />
                  ) : (
                    <Text style={styles.trackerStepNumber}>{step}</Text>
                  )}
                </View>
                <Text style={styles.trackerStepLabel} numberOfLines={2} ellipsizeMode="tail">
                  {reservedUsername}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Character Continuity & Casting Strip */}
        <View style={styles.characterContinuityCard}>
          <View style={styles.characterContinuityHeader}>
            <View style={styles.charHeaderLeft}>
              {currentTurnIndex > 1 &&
              !isFriendsHighlights &&
              !isFriendScene ? (
                <Film size={16} color="#06B6D4" />
              ) : (
                <UserCheck size={16} color="#EC4899" />
              )}
              <Text style={styles.charSectionTitle}>
                {currentTurnIndex > 1 && !isFriendsHighlights && !isFriendScene
                  ? `Visual Reference (Chained from Scene ${prevSceneIndex})`
                  : isFriendsHighlights
                    ? `Friend ${currentTurnIndex} Photo (Required)`
                    : isMicroSceneFirst
                      ? "Visual Reference (Intro Image)"
                      : "Visual Character Reference"}
              </Text>
            </View>
            {currentTurnIndex > 1 &&
            !isFriendsHighlights &&
            !isFriendScene &&
            prevSceneVideoUrl ? (
              <TouchableOpacity
                style={styles.recaptureFrameBtn}
                onPress={handleRecapturePrevFrame}
                disabled={isCapturingPrevFrame}
                activeOpacity={0.7}
              >
                {isCapturingPrevFrame ? (
                  <ActivityIndicator size="small" color="#06B6D4" />
                ) : (
                  <>
                    <RefreshCw size={11} color="#06B6D4" />
                    <Text style={styles.recaptureFrameBtnText}>Re-capture</Text>
                  </>
                )}
              </TouchableOpacity>
            ) : null}
          </View>

          {currentTurnIndex > 1 && !isFriendsHighlights && !isFriendScene ? (
            /* SCENE 2 & 3 (Micro-Scene Only): Screenshot of last second of prior scene REPLACES lead character photo input */
            <TouchableOpacity
              style={[
                styles.singleLeadCharCard,
                {
                  borderColor: chainedPrevFrame
                    ? "rgba(6, 182, 212, 0.45)"
                    : "rgba(236, 72, 153, 0.2)",
                },
              ]}
              onPress={() => {
                if (chainedPrevFrame) {
                  setPreviewFrameModalVisible(true);
                } else if (prevSceneVideoUrl) {
                  handleRecapturePrevFrame();
                }
              }}
              activeOpacity={0.85}
            >
              {chainedPrevFrame ? (
                <View style={styles.leadCharActiveRow}>
                  <Image
                    source={{ uri: chainedPrevFrame }}
                    style={[
                      styles.leadCharActiveThumb,
                      { borderColor: "#06B6D4" },
                    ]}
                    resizeMode="cover"
                  />
                  <View style={styles.leadCharActiveInfo}>
                    <View style={styles.leadCharBadgeRow}>
                      <View
                        style={[
                          styles.leadCharPill,
                          {
                            backgroundColor: "rgba(6, 182, 212, 0.18)",
                            borderColor: "#06B6D4",
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.leadCharPillText,
                            { color: "#06B6D4" },
                          ]}
                        >
                          SCENE {prevSceneIndex} FINAL FRAME (CHAINED)
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.leadCharDescPreview} numberOfLines={2}>
                      Near-final screenshot of Scene {prevSceneIndex} (~4.8s).
                      Replaces lead character photo input to ensure seamless
                      visual continuity into Scene {currentTurnIndex}.
                    </Text>
                    <View style={styles.leadCharActionHintRow}>
                      <Eye size={11} color="#06B6D4" />
                      <Text
                        style={[
                          styles.leadCharActionHintText,
                          { color: "#06B6D4" },
                        ]}
                      >
                        Tap to view full resolution frame
                      </Text>
                    </View>
                  </View>
                </View>
              ) : isCapturingPrevFrame ? (
                <View
                  style={[styles.emptyLeadCharWrap, { paddingVertical: 18 }]}
                >
                  <ActivityIndicator
                    size="small"
                    color="#06B6D4"
                    style={{ marginRight: 10 }}
                  />
                  <View style={styles.emptyLeadCharTextCol}>
                    <Text
                      style={[styles.emptyLeadCharTitle, { color: "#06B6D4" }]}
                    >
                      Capturing Scene {prevSceneIndex} Last Second...
                    </Text>
                    <Text style={styles.emptyLeadCharSub}>
                      Extracting 4.8s screenshot as reference photo for Scene{" "}
                      {currentTurnIndex}
                    </Text>
                  </View>
                </View>
              ) : (
                <View style={styles.emptyLeadCharWrap}>
                  <View
                    style={[
                      styles.emptyLeadCharIconCircle,
                      { backgroundColor: "rgba(6, 182, 212, 0.15)" },
                    ]}
                  >
                    <Camera size={20} color="#06B6D4" />
                  </View>
                  <View style={styles.emptyLeadCharTextCol}>
                    <Text
                      style={[styles.emptyLeadCharTitle, { color: "#06B6D4" }]}
                    >
                      {prevSceneVideoUrl
                        ? `Capture Scene ${prevSceneIndex} Final Frame`
                        : `Waiting for Scene ${prevSceneIndex} Video`}
                    </Text>
                    <Text style={styles.emptyLeadCharSub}>
                      {prevSceneVideoUrl
                        ? `Tap to extract screenshot of Scene ${prevSceneIndex}'s last second as reference photo`
                        : `Generate Scene ${prevSceneIndex} first to chain its last second frame into Scene ${currentTurnIndex}`}
                    </Text>
                  </View>
                </View>
              )}
            </TouchableOpacity>
          ) : isFriendsHighlights ? (
            leadPhoto ? (
              <View
                style={[
                  styles.modalSelectedPhotoCard,
                  styles.friendsSelectedPhotoCard,
                ]}
              >
                <Image
                  source={{ uri: leadPhoto }}
                  style={styles.modalSelectedThumb}
                />
                <View style={styles.modalSelectedInfo}>
                  <View style={styles.modalSelectedBadgeRow}>
                    <CheckCircle size={13} color="#10B981" />
                    <Text style={styles.modalSelectedBadgeText}>
                      {charA ? "Photo Selected" : "Director Photo Selected"}
                    </Text>
                  </View>
                  <Text style={styles.modalSelectedSubText}>
                    {charA
                      ? `Reference photo ready for Friend ${currentTurnIndex}.`
                      : "Your uploaded Director photo is ready for this scene."}
                  </Text>
                </View>
                {isSavingChar ? (
                  <View style={styles.photoUploadingStatus}>
                    <ActivityIndicator size="small" color="#06B6D4" />
                    <Text style={styles.modalChangePhotoText}>
                      {isRemovingVisualPhoto ? "Deleting..." : "Uploading..."}
                    </Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.modalChangePhotoBtn}
                    onPress={handleChangePhoto}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel="Change selected photo"
                  >
                    <ImagePlus size={15} color="#06B6D4" />
                    <Text style={styles.modalChangePhotoText}>
                      Change Photo
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <View
                style={[
                  styles.modalPhotoActionsRow,
                  styles.friendsCameraActionsRow,
                ]}
              >
                {(["front", "back"] as const).map((facing) => (
                  <TouchableOpacity
                    key={facing}
                    style={[
                      styles.modalPhotoActionBtn,
                      {
                        borderColor:
                          facing === "front"
                            ? "rgba(236, 72, 153, 0.4)"
                            : "rgba(139, 92, 246, 0.4)",
                      },
                    ]}
                    onPress={() => handlePickFromCamera(facing)}
                    disabled={isSavingChar || isCameraVisible}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                  >
                    <View
                      style={[
                        styles.modalPhotoIconBox,
                        {
                          backgroundColor:
                            facing === "front"
                              ? "rgba(236, 72, 153, 0.15)"
                              : "rgba(139, 92, 246, 0.15)",
                        },
                      ]}
                    >
                      <Camera
                        size={18}
                        color={facing === "front" ? "#EC4899" : "#8B5CF6"}
                      />
                    </View>
                    <Text style={styles.modalPhotoActionTitle}>
                      {facing === "front" ? "Front Camera" : "Back Camera"}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )
          ) : isMicroSceneFirst ? (
            introSceneReference ? (
              <View style={styles.singleLeadCharCard}>
                <View style={styles.leadCharActiveRow}>
                  <Image
                    source={{ uri: generatedIntroImage || introSceneReference }}
                    style={styles.leadCharActiveThumb}
                    resizeMode="cover"
                  />
                  <View style={styles.leadCharActiveInfo}>
                    <View style={styles.modalSelectedBadgeRow}>
                      <CheckCircle size={15} color="#10B981" />
                      <Text style={styles.modalSelectedBadgeText}>
                        {generatedIntroImage
                          ? "Generated Intro Image"
                          : "Intro Reference Image"}
                      </Text>
                    </View>
                    <Text style={styles.modalSelectedSubText}>
                      {customIntroImage
                        ? "Your person will be placed into this image when you render."
                        : `This image is the visual reference for ${isFriendScene ? "every scene" : "Scene 1"}.`}
                    </Text>
                  </View>
                </View>
                {customIntroImage ? (
                  <View
                    style={{
                      marginHorizontal: 10,
                      marginTop: 6,
                      marginBottom: 10,
                      minHeight: 58,
                      padding: 6,
                      borderRadius: THEME.radius.md,
                      borderWidth: 1,
                      borderColor: "rgba(16, 185, 129, 0.35)",
                      backgroundColor: "rgba(16, 185, 129, 0.06)",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <Image
                      source={{ uri: customIntroImage }}
                      style={{
                        width: 42,
                        height: 46,
                        borderRadius: THEME.radius.sm,
                        backgroundColor: THEME.colors.surfaceSubtle,
                      }}
                      resizeMode="cover"
                      accessibilityLabel="Your saved picture"
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.modalSelectedBadgeText}>
                        Your Picture
                      </Text>
                      <Text style={styles.modalSelectedSubText}>
                        Saved on this device for your scenes.
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={handleAddCustomIntroImage}
                      disabled={isSavingCustomIntroImage || isSubmittingRender}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel="Choose a different picture"
                      style={{
                        minHeight: 32,
                        paddingHorizontal: 8,
                        borderRadius: THEME.radius.sm,
                        borderWidth: 1,
                        borderColor: "rgba(139, 92, 246, 0.45)",
                        backgroundColor: "rgba(139, 92, 246, 0.08)",
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        opacity: isSavingCustomIntroImage ? 0.6 : 1,
                      }}
                    >
                      <ImagePlus size={13} color={THEME.colors.primaryLight} />
                      <Text
                        style={{
                          color: THEME.colors.primaryLight,
                          fontSize: 11,
                          fontWeight: "700",
                        }}
                      >
                        Change
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={handleRemoveCustomIntroImage}
                      disabled={
                        isSavingCustomIntroImage ||
                        isSubmittingRender
                      }
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel="Remove your picture"
                      style={{
                        minHeight: 32,
                        paddingHorizontal: 8,
                        borderRadius: THEME.radius.sm,
                        borderWidth: 1,
                        borderColor: "rgba(239, 68, 68, 0.4)",
                        backgroundColor: "rgba(239, 68, 68, 0.08)",
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        opacity: isSavingCustomIntroImage ? 0.6 : 1,
                      }}
                    >
                      {isSavingCustomIntroImage ? (
                        <ActivityIndicator size="small" color="#EF4444" />
                      ) : (
                        <X size={13} color="#EF4444" />
                      )}
                      <Text
                        style={{
                          color: "#EF4444",
                          fontSize: 11,
                          fontWeight: "700",
                        }}
                      >
                        Remove
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={{
                      minHeight: 42,
                      marginTop: 6,
                      marginHorizontal: 10,
                      marginBottom: 10,
                      paddingHorizontal: 12,
                      borderRadius: THEME.radius.md,
                      borderWidth: 1,
                      borderStyle: "dashed",
                      borderColor: "rgba(139, 92, 246, 0.65)",
                      backgroundColor: "rgba(139, 92, 246, 0.08)",
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      opacity: isSavingCustomIntroImage ? 0.65 : 1,
                    }}
                    onPress={handleAddCustomIntroImage}
                    disabled={
                      isSavingCustomIntroImage || isSubmittingRender
                    }
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel="Add your own picture using gallery or camera"
                    accessibilityState={{
                      disabled: isSavingCustomIntroImage || isSubmittingRender,
                      busy: isSavingCustomIntroImage,
                    }}
                  >
                    {isSavingCustomIntroImage ? (
                      <ActivityIndicator
                        size="small"
                        color={THEME.colors.primaryLight}
                      />
                    ) : (
                      <ImagePlus size={15} color={THEME.colors.primaryLight} />
                    )}
                    <Text
                      style={{
                        color: THEME.colors.primaryLight,
                        fontSize: 12,
                        fontWeight: "700",
                      }}
                    >
                      {isSavingCustomIntroImage
                        ? "Saving picture..."
                        : "Add Your Picture"}
                    </Text>
                  </TouchableOpacity>
                )}
                {composedReferencePreview &&
                  previousReferenceSourcesRef.current.scope ===
                    referenceCacheScope && (
                    <View style={{ marginHorizontal: 10, marginBottom: 10 }}>
                      <Text
                        style={[
                          styles.modalSelectedBadgeText,
                          { marginBottom: 6 },
                        ]}
                      >
                        Combined Scene Reference
                      </Text>
                      <Image
                        source={{ uri: composedReferencePreview }}
                        resizeMode="contain"
                        style={{
                          width: "100%",
                          height: 180,
                          borderRadius: THEME.radius.md,
                          backgroundColor: THEME.colors.surfaceSubtle,
                        }}
                        accessibilityLabel="Your extracted person in the generated intro image"
                      />
                    </View>
                  )}
              </View>
            ) : (
              <View style={[styles.emptyLeadCharWrap, { paddingVertical: 18 }]}>
                <ActivityIndicator
                  size="small"
                  color="#06B6D4"
                  style={{ marginRight: 10 }}
                />
                <View style={styles.emptyLeadCharTextCol}>
                  <Text
                    style={[styles.emptyLeadCharTitle, { color: "#06B6D4" }]}
                  >
                    Loading Intro Image...
                  </Text>
                  <Text style={styles.emptyLeadCharSub}>
                    Preparing the generated image as Scene 1's visual reference.
                  </Text>
                </View>
              </View>
            )
          ) : /* SCENE 1: Lead Character Photo Input */
          leadPhoto ? (
            <View style={styles.singleLeadCharCard}>
              <View style={styles.leadCharActiveRow}>
                <Image
                  source={{ uri: leadPhoto }}
                  style={styles.leadCharActiveThumb}
                  resizeMode="cover"
                />
                <View style={styles.leadCharActiveInfo}>
                  <View style={styles.modalSelectedBadgeRow}>
                    <CheckCircle size={15} color="#10B981" />
                    <Text style={styles.modalSelectedBadgeText}>
                      {charA ? "Photo Selected" : "Director Photo Selected"}
                    </Text>
                  </View>
                  <Text style={styles.modalSelectedSubText}>
                    {charA
                      ? "Reference photo ready. Choose Change Photo to replace it."
                      : "Your uploaded Director photo is ready as this scene's reference."}
                  </Text>
                </View>
                {isSavingChar ? (
                  <View style={styles.photoUploadingStatus}>
                    <ActivityIndicator size="small" color="#06B6D4" />
                    <Text style={styles.modalChangePhotoText}>
                      {isRemovingVisualPhoto ? "Deleting..." : "Uploading..."}
                    </Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.modalChangePhotoBtn}
                    onPress={handleChangePhoto}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel="Change selected photo"
                  >
                    <ImagePlus size={15} color="#06B6D4" />
                    <Text style={styles.modalChangePhotoText}>
                      Change Photo
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ) : (
            <View style={styles.singleLeadCharCard}>
              <View style={styles.leadCharPhotoActions}>
                {isSavingChar ? (
                  <View style={styles.leadPhotoUploadingStatus}>
                    <ActivityIndicator size="small" color="#06B6D4" />
                    <Text style={styles.modalChangePhotoText}>
                      {isRemovingVisualPhoto
                        ? "Deleting..."
                        : "Uploading photo..."}
                    </Text>
                  </View>
                ) : (
                  <>
                    <TouchableOpacity
                      style={styles.leadCharPhotoActionBtn}
                      onPress={() => handlePickFromCamera("front")}
                      disabled={isSavingChar || isCameraVisible}
                      activeOpacity={0.8}
                    >
                      <Camera size={19} color="#EC4899" />
                      <Text style={styles.leadCharPhotoActionText}>
                        Snap Camera
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.leadCharPhotoActionBtn}
                      onPress={handlePickFromGallery}
                      disabled={isSavingChar || isOpeningGallery}
                      activeOpacity={0.8}
                    >
                      {isOpeningGallery ? (
                        <ActivityIndicator size="small" color="#8B5CF6" />
                      ) : (
                        <ImageIcon size={19} color="#8B5CF6" />
                      )}
                      <Text style={styles.leadCharPhotoActionText}>
                        {isOpeningGallery ? "Opening..." : "Photo Gallery"}
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          )}
        </View>

        {/* Writer's Studio Input Box */}
        <View style={styles.editorCard}>
          <View style={styles.editorHeader}>
            <Sparkles size={16} color="#8B5CF6" />
            <Text style={styles.editorHeading}>
              Direct Scene{" "}
              {isFriendsHighlights
                ? currentTurnIndex
                : Math.min(maxTurns, currentTurnIndex)}{" "}
              ({sceneSeconds}s Scene)
            </Text>
          </View>

          {/* 5s Scene Studio Header Actions */}
          <View style={styles.directorActionRow}>
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <View style={styles.shotPill}>
                <Text style={styles.shotPillText}>{sceneSeconds}s SCENE</Text>
              </View>
              <TouchableOpacity
                style={styles.fillHintBtn}
                onPress={handleFillHint}
                disabled={isRefreshingSoloPrompt}
                activeOpacity={0.7}
              >
                {isRefreshingSoloPrompt ? (
                  <ActivityIndicator size="small" color="#FACC15" />
                ) : (
                  <Sparkles size={11} color="#FACC15" />
                )}
                <Text style={styles.fillHintBtnText}>
                  {isRefreshingSoloPrompt ? "Refreshing" : "Fill Hint"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {movieStoryError && (
            <View style={styles.promptPreviewCard}>
              <Text style={styles.promptPreviewContent}>{movieStoryError}</Text>
              <TouchableOpacity
                onPress={() => setMovieStoryRetry((value) => value + 1)}
              >
                <Text style={styles.fillHintBtnText}>Retry</Text>
              </TouchableOpacity>
            </View>
          )}
          {isFriendScene ? (
            <View style={styles.shotCard}>
              <Text style={styles.fieldLabel}>
                Scene {currentTurnIndex} Prompt
              </Text>
              <TextInput
                style={[styles.fieldInput, styles.fieldInputMulti]}
                multiline
                numberOfLines={6}
                value={sceneText}
                onChangeText={setSceneText}
                placeholder="Describe one visible friend facing the camera, one quick action, and one short English sentence. Keep everyone else offscreen."
                placeholderTextColor={THEME.colors.textDim}
                keyboardAppearance="dark"
                maxLength={6000}
              />
            </View>
          ) : movieScene ? (
            <View style={styles.shotCard}>
              <Text style={styles.fieldLabel}>{movieScene.title}</Text>
              <Text style={styles.fieldLabel}>
                Scene Description (editable)
              </Text>
              <TextInput
                style={[styles.fieldInput, styles.fieldInputMulti]}
                multiline
                numberOfLines={4}
                value={movieSceneDescription}
                onChangeText={setMovieSceneDescription}
                keyboardAppearance="dark"
                placeholder="Describe the scene without details you don't want rendered."
                placeholderTextColor={THEME.colors.textDim}
              />
              <Text style={styles.fieldLabel}>AI Video Prompt</Text>
              <TextInput
                style={[styles.fieldInput, styles.fieldInputMulti]}
                multiline
                numberOfLines={6}
                value={sceneText}
                onChangeText={setSceneText}
                keyboardAppearance="dark"
                placeholderTextColor={THEME.colors.textDim}
              />
            </View>
          ) : (
            !isLoadingMovieStory &&
            !movieStoryError && (
              <View style={styles.shotCard}>
                {/* Keyboard Microphone Voice Dictation Tip */}
                <View style={styles.keyboardMicTipBanner}>
                  <View style={styles.keyboardMicTipIconBadge}>
                    <Mic size={13} color="#38BDF8" />
                  </View>
                  <Text style={styles.keyboardMicTipText}>
                    <Text style={styles.keyboardMicTipTitle}>Tip: </Text>
                    Use the microphone on your keyboard to speak and dictate
                    directly into the text box.
                  </Text>
                </View>

                {/* 1. Subject */}
                <Text style={styles.fieldLabel}>
                  1. Subject (Character & Setting)
                </Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder={
                    activeFriendsTheme
                      ? activeFriendsTheme.subject(
                          currentUser?.username || `Friend ${currentTurnIndex}`,
                        )
                      : currentTurnIndex === 1
                        ? "Leo and Mia spotting a single glazed doughnut in an open pastry box on the counter."
                        : currentTurnIndex === 2
                          ? "Leo and Mia sprinting across the breakroom toward the central kitchen island."
                          : "Leo and Mia standing side-by-side at the kitchen counter sharing the doughnut."
                  }
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Subject}
                  onChangeText={setShot1Subject}
                  keyboardAppearance="dark"
                />

                {/* 2. Camera */}
                <Text style={styles.fieldLabel}>
                  2. Camera (Movement & Framing)
                </Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder={
                    activeFriendsTheme
                      ? activeFriendsTheme.camera
                      : currentTurnIndex === 1
                        ? "Dramatic slow push-in alternating between tense extreme close-ups of eyes and the doughnut."
                        : currentTurnIndex === 2
                          ? "Dynamic low-angle tracking shot with rapid cuts showing sneakers and slow-motion sprint."
                          : "Warm, cinematic medium two-shot with soft natural daylight streaming through breakroom windows."
                  }
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Camera}
                  onChangeText={setShot1Camera}
                  keyboardAppearance="dark"
                />

                {/* 3. Action */}
                <Text style={styles.fieldLabel}>
                  3. Action & Performance (5s continuous motion)
                </Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder={
                    activeFriendsTheme
                      ? activeFriendsTheme.action(
                          currentUser?.username || `Friend ${currentTurnIndex}`,
                        )
                      : currentTurnIndex === 1
                        ? "Leo and Mia freeze mid-step, locking eyes across the breakroom with intense determination."
                        : currentTurnIndex === 2
                          ? "Both lunge forward, sliding hands across countertop until touching opposite sides of the box."
                          : "Leo slices the doughnut in half, hands half to Mia, and they clink halves like a toast."
                  }
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Action}
                  onChangeText={setShot1Action}
                  keyboardAppearance="dark"
                />

                {/* 4. Dialogue */}
                <Text style={styles.fieldLabel}>4. Dialogue (Optional)</Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder={
                    activeFriendsTheme
                      ? `e.g. ${activeFriendsTheme.dialogue(currentUser?.username || `Friend ${currentTurnIndex}`)}`
                      : currentTurnIndex === 1
                        ? 'e.g. Says: "There can only be one."'
                        : currentTurnIndex === 2
                          ? 'e.g. Says: "Not on my watch, Leo!" while running.'
                          : 'e.g. Says: "Truce. But coffee is on you next time."'
                  }
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Dialogue}
                  onChangeText={setShot1Dialogue}
                  keyboardAppearance="dark"
                />

                {/* 5. Sound FX & Ambience */}
                <Text style={styles.fieldLabel}>5. Sound FX & Ambience</Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder={
                    activeFriendsTheme
                      ? activeFriendsTheme.sound
                      : currentTurnIndex === 1
                        ? "Western standoff whistling whistle, ticking clock, dramatic tension drone."
                        : currentTurnIndex === 2
                          ? "Fast energetic timpani drum roll, sliding squeak on polished floor, whoosh FX."
                          : "Cheerful upbeat jazz piano jingle, gentle knife slice crunch, happy laughter."
                  }
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Sound}
                  onChangeText={setShot1Sound}
                  keyboardAppearance="dark"
                />
              </View>
            )
          )}

          <TouchableOpacity
            style={[
              styles.submitBtn,
              (isLoading ||
                isSubmittingRender ||
                isSavingChar ||
                isSavingCustomIntroImage ||
                !!movieStoryError) &&
                styles.disabledSubmitBtn,
            ]}
            onPress={() => void handleSubmit()}
            disabled={
              isLoading ||
              isSubmittingRender ||
              isSavingChar ||
              isSavingCustomIntroImage ||
              isLoadingMovieStory ||
              !!movieStoryError
            }
            activeOpacity={0.8}
          >
            {isLoading || isSubmittingRender ? (
              <>
                <ActivityIndicator color="#FFF" />
                {referenceStage && (
                  <Text style={[styles.submitBtnText, { marginLeft: 8 }]}>
                    {referenceStage}
                  </Text>
                )}
              </>
            ) : (
              <>
                <Send size={18} color="#FFF" style={{ marginRight: 8 }} />
                <Text style={styles.submitBtnText}>
                  {`Render Scene ${currentTurnIndex} (1 Credit)`}
                </Text>
              </>
            )}
          </TouchableOpacity>
          {referenceStage && referenceStage !== "Choose a person" && (
            <TouchableOpacity
              onPress={cancelReferencePreparation}
              accessibilityRole="button"
              style={{ alignSelf: "center", padding: 12 }}
            >
              <Text style={{ color: THEME.colors.textDim }}>
                Cancel preparation
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>

      <PersonSelectionModal
        people={personChoices}
        onSelect={finishPersonSelection}
        onCancel={cancelReferencePreparation}
        onDismiss={() => {
          personPickerPresentedRef.current = false;
          if (crewRedirectPendingRef.current) redirectToCrew();
        }}
      />

      <Modal
        visible={referenceUnavailableReason !== null}
        transparent
        animationType="none"
        onRequestClose={() => setReferenceUnavailableReason(null)}
      >
        <View style={styles.fullFrameBackdrop}>
          <View style={[styles.fullFrameModalContainer, { padding: 20 }]}>
            <Text style={styles.fullFrameModalTitle}>
              Picture Blending Unavailable
            </Text>
            <Text
              style={{
                color: THEME.colors.textDim,
                marginTop: 12,
                marginBottom: 20,
              }}
            >
              {referenceUnavailableReason}
              {"\n\n"}You can render using the generated intro image without
              your picture.
            </Text>
            <TouchableOpacity
              style={styles.submitBtn}
              accessibilityRole="button"
              onPress={() => {
                setReferenceUnavailableReason(null);
                void handleSubmit(true);
              }}
            >
              <Text style={styles.submitBtnText}>
                Render with Intro Only (1 Credit)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{ alignSelf: "center", padding: 14 }}
              accessibilityRole="button"
              onPress={() => setReferenceUnavailableReason(null)}
            >
              <Text style={{ color: THEME.colors.textDim }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 5-Second Scene Video Preview Modal */}
      {previewVideoUrl && (
        <ScenePreviewModal
          videoUrl={previewVideoUrl}
          shot1VideoUrl={previewShot1Url}
          shot2VideoUrl={previewShot2Url}
          audioUrl={previewAudioUrl}
          title={previewSceneTitle}
          canSave={false}
          onClose={() => {
            setPreviewVideoUrl(null);
            setPreviewShot1Url(null);
            setPreviewShot2Url(null);
            setPreviewAudioUrl(null);
          }}
        />
      )}

      <AspectRatioCameraModal
        visible={isCameraVisible}
        facing={cameraFacing}
        aspectRatio={isFriendsHighlights ? "9:16" : "16:9"}
        onClose={() => {
          setIsCameraVisible(false);
        }}
        onCapture={(uri) => {
          void handleSaveCharacterDetails(uri, "A");
        }}
      />

      {/* Full-Screen Frame Preview Modal for Chained Last Frame */}
      <Modal
        visible={previewFrameModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewFrameModalVisible(false)}
      >
        <View style={styles.fullFrameBackdrop}>
          <View style={styles.fullFrameModalContainer}>
            <View style={styles.fullFrameModalHeader}>
              <View
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
              >
                <Film size={18} color="#06B6D4" />
                <Text style={styles.fullFrameModalTitle}>
                  Scene {prevSceneIndex} Final Frame (4.8s Screenshot)
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setPreviewFrameModalVisible(false)}
                style={styles.fullFrameCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            {chainedPrevFrame ? (
              <Image
                source={{ uri: chainedPrevFrame }}
                style={styles.fullFrameImage}
                resizeMode="contain"
              />
            ) : null}

            <View style={styles.fullFrameFooter}>
              <View style={styles.fullFrameBadge}>
                <CheckCircle size={13} color="#10B981" />
                <Text style={styles.fullFrameBadgeText}>
                  CHAINED TO SCENE {currentTurnIndex}
                </Text>
              </View>
              <Text style={styles.fullFrameModalNotice}>
                This screenshot from the final second of Scene {prevSceneIndex}{" "}
                serves as the starting reference frame for Scene{" "}
                {currentTurnIndex}, replacing the lead character photo input to
                maintain seamless visual continuity.
              </Text>
            </View>
          </View>
        </View>
      </Modal>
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
    paddingHorizontal: 16,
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
    color: THEME.colors.accentCyan,
    fontSize: 12,
    fontWeight: "600",
  },
  scrollContent: {
    width: "100%",
    paddingHorizontal: 0,
    paddingTop: 16,
    paddingBottom: 40,
  },
  firstSceneFormatCard: {
    width: "100%",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: 0,
    padding: 16,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderColor: "rgba(139, 92, 246, 0.3)",
    marginBottom: 16,
    gap: 10,
  },
  firstSceneFormatHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  firstSceneFormatBadge: {
    color: "#F59E0B",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  firstSceneFormatSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "600",
  },
  firstSceneToggleRow: {
    flexDirection: "row",
    gap: 8,
  },
  firstSceneToggleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    gap: 6,
  },
  firstSceneToggleBtnActiveCyan: {
    borderColor: "#06B6D4",
    backgroundColor: "rgba(6, 182, 212, 0.15)",
  },
  firstSceneToggleBtnActivePink: {
    borderColor: "#EC4899",
    backgroundColor: "rgba(236, 72, 153, 0.15)",
  },
  firstSceneToggleBtnText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: "600",
  },
  firstSceneToggleBtnTextActiveCyan: {
    color: "#22D3EE",
    fontWeight: "700",
  },
  firstSceneToggleBtnTextActivePink: {
    color: "#F472B6",
    fontWeight: "700",
  },
  trackerRow: {
    width: "100%",
    paddingHorizontal: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  trackerStep: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 3,
    alignItems: "center",
  },
  trackerDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 2,
    borderColor: THEME.colors.border,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  trackerDotFinished: {
    backgroundColor: "#10B981",
    borderColor: "#10B981",
  },
  trackerDotCurrent: {
    borderColor: THEME.colors.primary,
    backgroundColor: "rgba(139, 92, 246, 0.2)",
  },
  trackerStepNumber: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: "700",
  },
  trackerStepLabel: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  characterContinuityCard: {
    width: "100%",
    backgroundColor: THEME.colors.surface,
    borderRadius: 0,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderColor: THEME.colors.border,
  },
  characterContinuityHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  visualCharacterPhotoHint: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 15,
    textAlign: "center",
    marginHorizontal: 8,
    marginTop: 8,
  },
  charHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
  },
  charSectionTitle: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
    marginLeft: 6,
  },
  swapNoticeBadge: {
    backgroundColor: "rgba(236, 72, 153, 0.2)",
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
  },
  swapNoticeText: {
    color: "#EC4899",
    fontSize: 9,
    fontWeight: "800",
  },
  singleLeadCharCard: {
    width: "100%",
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderRadius: THEME.radius.md,
    borderWidth: 1.5,
    borderColor: "rgba(236, 72, 153, 0.35)",
    padding: 0,
  },
  leadCharPhotoActions: {
    flexDirection: "row",
    gap: 8,
    margin: 10,
  },
  leadPhotoUploadingStatus: {
    flex: 1,
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  leadCharPhotoActionBtn: {
    flex: 1,
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingHorizontal: 8,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surfaceSubtle,
  },
  leadCharPhotoActionText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
  },
  leadCharActiveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  leadCharActiveThumb: {
    width: 64,
    height: 80,
    borderRadius: THEME.radius.sm,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: "rgba(236, 72, 153, 0.5)",
  },
  leadCharActiveInfo: {
    flex: 1,
    justifyContent: "center",
    gap: 4,
  },
  leadCharBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  leadCharPill: {
    backgroundColor: "rgba(236, 72, 153, 0.2)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 0.8,
    borderColor: "rgba(236, 72, 153, 0.4)",
  },
  leadCharPillText: {
    color: "#EC4899",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  leadCharDescPreview: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 15,
  },
  leadCharActionHintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  leadCharActionHintText: {
    color: "#EC4899",
    fontSize: 10,
    fontWeight: "600",
  },
  emptyLeadCharWrap: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
    gap: 12,
  },
  emptyLeadCharIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(236, 72, 153, 0.12)",
    borderWidth: 1.5,
    borderColor: "rgba(236, 72, 153, 0.4)",
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyLeadCharTextCol: {
    flex: 1,
  },
  emptyLeadCharTitle: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 2,
  },
  emptyLeadCharSub: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 15,
  },
  segmentBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(6, 182, 212, 0.12)",
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.md,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(6, 182, 212, 0.3)",
  },
  segmentBannerText: {
    color: "#06B6D4",
    fontSize: 11,
    fontWeight: "700",
    marginLeft: 6,
  },
  calloutBanner: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 0,
    padding: 16,
    marginBottom: 16,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
  },
  myTurnBanner: {
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    borderColor: "rgba(16, 185, 129, 0.3)",
  },
  waitingBanner: {
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    borderColor: "rgba(245, 158, 11, 0.3)",
  },
  calloutTextCol: {
    marginLeft: 10,
    flex: 1,
  },
  calloutTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  calloutSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  scriptHistorySection: {
    width: "100%",
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  historyDropdownToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: THEME.radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  historyDropdownLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  historyHeading: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  historyCountBadge: {
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.35)",
  },
  historyCountBadgeText: {
    color: "#C4B5FD",
    fontSize: 10,
    fontWeight: "700",
  },
  historyChevronCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  scriptHistoryList: {
    marginTop: 10,
  },
  scriptCard: {
    width: "100%",
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 8,
    borderLeftWidth: 3,
    borderLeftColor: THEME.colors.primary,
  },
  scriptHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  scriptSceneNumber: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: "800",
  },
  scriptAuthor: {
    color: THEME.colors.textDim,
    fontSize: 10,
  },
  scriptBody: {
    color: "#FFF",
    fontSize: 13,
    lineHeight: 18,
  },
  editorCard: {
    width: "100%",
    backgroundColor: THEME.colors.surface,
    borderRadius: 0,
    padding: 18,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderColor: THEME.colors.border,
  },
  editorHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 6,
  },
  editorHeading: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
    marginLeft: 6,
  },
  inspirationText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 12,
  },
  textArea: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 14,
    color: "#FFF",
    fontSize: 14,
    minHeight: 110,
    marginBottom: 16,
  },
  submitBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    paddingVertical: 16,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    marginTop: 10,
  },
  disabledSubmitBtn: {
    opacity: 0.5,
  },
  submitBtnText: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
  },
  directorActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  quickPresetBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.sm,
    gap: 5,
  },
  quickPresetBtnText: {
    color: "#F59E0B",
    fontSize: 11,
    fontWeight: "700",
  },
  promptPreviewCard: {
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    borderRadius: THEME.radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.3)",
    marginBottom: 14,
  },
  promptPreviewContent: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    lineHeight: 16,
  },
  shotCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  shotTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  shotPill: {
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 4,
  },
  shotPillText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: "800",
  },
  shotTimestamp: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: "600",
  },
  fillHintBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(234, 179, 8, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(234, 179, 8, 0.4)",
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 4,
    gap: 4,
  },
  fillHintBtnDisabled: {
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderColor: "rgba(255, 255, 255, 0.08)",
    opacity: 0.5,
  },
  fillHintBtnText: {
    color: "#FACC15",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  fillHintBtnTextDisabled: {
    color: THEME.colors.textDim,
  },
  keyboardMicTipBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(56, 189, 248, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(56, 189, 248, 0.22)",
    borderRadius: THEME.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 16,
    gap: 8,
  },
  keyboardMicTipIconBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(56, 189, 248, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  keyboardMicTipText: {
    flex: 1,
    color: "#BAE6FD",
    fontSize: 12,
    lineHeight: 16,
  },
  keyboardMicTipTitle: {
    color: "#38BDF8",
    fontWeight: "700",
  },
  fieldLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
    marginBottom: 4,
  },
  fieldLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  fieldInput: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.sm,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: "#FFF",
    fontSize: 13,
    minHeight: 40,
    marginBottom: 12,
  },
  fieldInputMulti: {
    minHeight: 56,
    textAlignVertical: "top",
  },
  fieldInputDisabled: {
    backgroundColor: "rgba(139, 92, 246, 0.08)",
    borderColor: "rgba(139, 92, 246, 0.3)",
    color: THEME.colors.textDim,
  },
  micBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
    gap: 4,
  },
  micBtnText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: "700",
  },
  micRecordingBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#EF4444",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
    gap: 4,
  },
  micRecordingBtnText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
  },
  voiceAttachedBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.3)",
    borderRadius: THEME.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 6,
  },
  voiceAttachedLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  voiceAttachedText: {
    color: "#10B981",
    fontSize: 11,
    fontWeight: "700",
  },
  removeVoiceBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  removeVoiceText: {
    color: "#EF4444",
    fontSize: 11,
    fontWeight: "700",
  },
  scriptHeaderLeft: {
    flex: 1,
  },
  playSceneBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#8B5CF6",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  playSceneBtnText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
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
  sceneThumbWrap: {
    marginTop: 8,
    borderRadius: 8,
    overflow: "hidden",
    height: 120,
    backgroundColor: "#000",
    position: "relative",
  },
  sceneThumbImg: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  sceneThumbOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.35)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  thumbPlayIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(139, 92, 246, 0.9)",
    alignItems: "center",
    justifyContent: "center",
  },
  sceneThumbText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "600",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(5, 7, 10, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 12,
  },
  sourcePickerCard: {
    width: "100%",
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  pickerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  pickerHeaderTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pickerTitle: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "800",
  },
  pickerSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 16,
  },
  closeBtn: {
    padding: 4,
  },
  sourceOptionBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  sourceIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  sourceTextWrap: {
    flex: 1,
  },
  sourceOptionTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  sourceOptionSub: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginTop: 2,
  },
  cancelPickerBtn: {
    alignItems: "center",
    paddingVertical: 12,
    marginTop: 4,
  },
  cancelPickerText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: "600",
  },
  quickDescRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 12,
  },
  quickDescChip: {
    backgroundColor: "rgba(139, 92, 246, 0.12)",
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.3)",
  },
  quickDescChipText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: "700",
  },
  charDescModalInput: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 12,
    color: "#FFF",
    fontSize: 13,
    lineHeight: 18,
    minHeight: 100,
    textAlignVertical: "top",
    marginBottom: 8,
  },
  charDescModalInputDisabled: {
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderColor: "rgba(255, 255, 255, 0.08)",
    color: THEME.colors.textDim,
    opacity: 0.65,
  },
  modalActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
  },
  modalCancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: THEME.radius.md,
  },
  modalCancelBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: "600",
  },
  modalSaveBtn: {
    backgroundColor: THEME.colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: THEME.radius.md,
  },
  modalSaveBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
  },
  charEditPill: {
    position: "absolute",
    top: 4,
    right: 4,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.78)",
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 0.8,
    borderColor: "rgba(236, 72, 153, 0.7)",
    gap: 3,
  },
  charEditPillText: {
    color: "#FFF",
    fontSize: 9,
    fontWeight: "700",
  },
  modalSectionLabel: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  modalPhotoActionsRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 16,
  },
  friendsCameraActionsRow: {
    marginBottom: 0,
  },
  modalPhotoActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 10,
    borderWidth: 1,
    gap: 8,
  },
  modalPhotoIconBox: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  modalPhotoTextCol: {
    flex: 1,
  },
  modalPhotoActionTitle: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
  },
  modalPhotoActionSub: {
    color: THEME.colors.textDim,
    fontSize: 10,
    marginTop: 1,
  },
  modalTextHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  modalHelpText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 15,
    marginBottom: 10,
  },
  modalSelectedPhotoCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderRadius: THEME.radius.md,
    padding: 8,
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.3)",
    marginBottom: 16,
    gap: 10,
  },
  friendsSelectedPhotoCard: {
    marginBottom: 0,
  },
  modalSelectedThumb: {
    width: 54,
    height: 72,
    borderRadius: 8,
    backgroundColor: THEME.colors.surfaceSubtle,
  },
  modalSelectedInfo: {
    flex: 1,
  },
  modalSelectedBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 2,
  },
  modalSelectedBadgeText: {
    color: "#10B981",
    fontSize: 11,
    fontWeight: "700",
  },
  modalSelectedSubText: {
    color: THEME.colors.textDim,
    fontSize: 10,
    lineHeight: 14,
  },
  modalChangePhotoBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(6, 182, 212, 0.1)",
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(6, 182, 212, 0.3)",
    marginRight: 8,
  },
  photoUploadingStatus: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 8,
    marginRight: 8,
  },
  modalChangePhotoText: {
    color: "#06B6D4",
    fontSize: 11,
    fontWeight: "700",
  },
  modalNoticeBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    borderRadius: THEME.radius.md,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.35)",
    marginBottom: 14,
    gap: 8,
  },
  modalNoticeBannerText: {
    flex: 1,
    color: "#FBBF24",
    fontSize: 11,
    fontWeight: "600",
    lineHeight: 15,
  },
  recaptureFrameBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(6, 182, 212, 0.12)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(6, 182, 212, 0.3)",
  },
  recaptureFrameBtnText: {
    color: "#06B6D4",
    fontSize: 11,
    fontWeight: "700",
  },
  fullFrameBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.88)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  fullFrameModalContainer: {
    width: "100%",
    maxWidth: 500,
    backgroundColor: "#1E1B2E",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(6, 182, 212, 0.35)",
    overflow: "hidden",
  },
  fullFrameModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  fullFrameModalTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "800",
  },
  fullFrameCloseBtn: {
    padding: 4,
  },
  fullFrameImage: {
    width: "100%",
    height: 260,
    backgroundColor: "#000",
  },
  fullFrameFooter: {
    padding: 16,
    backgroundColor: "#181528",
    gap: 8,
  },
  fullFrameBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    alignSelf: "flex-start",
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.3)",
  },
  fullFrameBadgeText: {
    color: "#10B981",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  fullFrameModalNotice: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },
});
