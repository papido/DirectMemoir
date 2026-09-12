// StoryRoomScreen: Collaborative Turn-Based Scene Writing Studio with Character Continuity & Swapping
import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Image,
  Alert,
  Modal,
  Keyboard,
} from 'react-native';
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
  UserPlus,
  RefreshCw,
  Scissors,
  Camera,
  Mic,
  Square,
  Trash2,
  Volume2,
  Eye,
  EyeOff,
  Play,
  X,
  ImageIcon,
  ImagePlus,
  AlertCircle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  useAudioRecorder,
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { CreditBadge } from '../components/CreditBadge';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
import { supabase, uploadReferenceImage, uploadVoiceAudio, transcribeVoiceAudio } from '../services/supabase';
import { extractLastFrameFromVideo } from '../services/videoFrame';
import { StoryRoom, StoryTurn, ProjectType } from '../types';
import { THEME } from '../constants/theme';
import { ScenePreviewModal } from '../components/ScenePreviewModal';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface StoryRoomScreenProps {
  room: StoryRoom;
  onBack: () => void;
  onGenerationStarted: () => void;
}

export const StoryRoomScreen: React.FC<StoryRoomScreenProps> = ({
  room,
  onBack,
  onGenerationStarted,
}) => {
  const currentUser = useAuthStore((s) => s.user);
  const { turns, submitTurn, updateRoom, isLoading, subscribeToRoom } = useRoomStore();
  const [sceneText, setSceneText] = useState('');
  const [currentProjectType, setCurrentProjectType] = useState<ProjectType>(
    room.project_type || 'normal_scene'
  );
  const [currentGenre, setCurrentGenre] = useState<string>(
    room.genre || '80s Synthwave'
  );

  const [charA, setCharA] = useState<string | null>(
    (room.character_a_url && room.character_a_url.trim()) ||
    (room.reference_images && room.reference_images[0] && room.reference_images[0].trim()) ||
    null
  );
  const [charB, setCharB] = useState<string | null>(
    (room.character_b_url && room.character_b_url.trim()) ||
    (room.reference_images && room.reference_images[1] && room.reference_images[1].trim()) ||
    null
  );
  const [descA, setDescA] = useState<string>(room.character_a_desc || '');
  const [descB, setDescB] = useState<string>(room.character_b_desc || '');
  const [tempDescText, setTempDescText] = useState<string>('');
  const [tempPhotoUri, setTempPhotoUri] = useState<string | null>(null);
  const [isSavingChar, setIsSavingChar] = useState(false);
  const [isSwappingChar, setIsSwappingChar] = useState(false);
  const [activeSlotForModal, setActiveSlotForModal] = useState<'A' | 'B' | null>(null);
  const [charModalVisible, setCharModalVisible] = useState(false);

  const activeMovieId = room.movie_id || room.id;

  React.useEffect(() => {
    let isMounted = true;

    // Ensure current room is synced as activeRoom in roomStore & subscribed to real-time events
    if (room?.id) {
      useRoomStore.setState({ activeRoom: room });
      subscribeToRoom(room.id);
    }

    const loadMovieSpecificChars = async () => {
      try {
        const movieCharKey = `@cinerelay_movie_chars_${room.id}_${activeMovieId}`;
        const stored = await AsyncStorage.getItem(movieCharKey);
        if (stored && isMounted) {
          const parsed = JSON.parse(stored);
          if (parsed.character_a_url !== undefined) setCharA(parsed.character_a_url);
          if (parsed.character_b_url !== undefined) setCharB(parsed.character_b_url);
          if (parsed.character_a_desc !== undefined) {
            setDescA(parsed.character_a_desc);
            setShot1Subject(parsed.character_a_desc);
          }
          if (parsed.character_b_desc !== undefined) {
            setDescB(parsed.character_b_desc);
            setShot2Subject(parsed.character_b_desc);
          }
        }
      } catch (e) {
        console.warn('Failed to load movie chars from async storage:', e);
      }

      try {
        // Also check if this movie has cached turns in short movies storage
        const shortMovieKey = `@cinerelay_short_movies_${room.id}`;
        const storedMovies = await AsyncStorage.getItem(shortMovieKey);
        if (storedMovies && isMounted) {
          const movies: any[] = JSON.parse(storedMovies);
          const targetMovie = movies.find((m) => m.id === activeMovieId);
          if (targetMovie) {
            useRoomStore.setState({ turns: Array.isArray(targetMovie.turns) ? targetMovie.turns : [] });
          } else if (activeMovieId !== room.id) {
            useRoomStore.setState({ turns: [] });
          }
        } else if (activeMovieId !== room.id) {
          useRoomStore.setState({ turns: [] });
        }
      } catch (movieErr) {
        console.warn('Failed to load movie turns:', movieErr);
      }

      if (isMounted) {
        const validA =
          (room.character_a_url && room.character_a_url.trim()) ||
          (room.reference_images && room.reference_images[0] && room.reference_images[0].trim()) ||
          null;
        const validB =
          (room.character_b_url && room.character_b_url.trim()) ||
          (room.reference_images && room.reference_images[1] && room.reference_images[1].trim()) ||
          null;
        setCharA(validA);
        setCharB(validB);
        setDescA(room.character_a_desc || '');
        setDescB(room.character_b_desc || '');
        if (!room.character_a_url && !room.character_a_desc) {
          setShot1Subject('');
        }
        if (!room.character_b_url && !room.character_b_desc) {
          setShot2Subject('');
        }
      }
    };

    loadMovieSpecificChars();
    return () => {
      isMounted = false;
    };
  }, [room.id, activeMovieId, room.character_a_url, room.character_b_url, room.character_a_desc, room.character_b_desc, room.reference_images]);

  // Shot 1 Directed Inputs (00:00 - 00:05)
  const [shot1Subject, setShot1Subject] = useState(
    room.character_a_desc?.trim() || ''
  );
  const [shot1Camera, setShot1Camera] = useState('');
  const [shot1Action, setShot1Action] = useState('');
  const [shot1Dialogue, setShot1Dialogue] = useState('');
  const [shot1Sound, setShot1Sound] = useState('');
  const [shot1AudioUrl, setShot1AudioUrl] = useState<string | null>(null);

  // Shot 2 Directed Inputs (00:05 - 00:10)
  const [shot2Subject, setShot2Subject] = useState(
    room.character_b_desc?.trim() || ''
  );
  const [shot2Camera, setShot2Camera] = useState('');
  const [shot2Action, setShot2Action] = useState('');
  const [shot2Dialogue, setShot2Dialogue] = useState('');
  const [shot2Sound, setShot2Sound] = useState('');
  const [shot2AudioUrl, setShot2AudioUrl] = useState<string | null>(null);

  // Voice recording state
  const [recordingField, setRecordingField] = useState<string | null>(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [isUploadingVoice, setIsUploadingVoice] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewShot1Url, setPreviewShot1Url] = useState<string | null>(null);
  const [previewShot2Url, setPreviewShot2Url] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewSceneTitle, setPreviewSceneTitle] = useState<string>('');
  const [previewPrompt, setPreviewPrompt] = useState<string | null>(null);
  const [isScreenplayExpanded, setIsScreenplayExpanded] = useState(false);

  // Autofill placeholder hints into shot inputs
  const handleFillHintShot1 = () => {
    setShot1Subject("C1, wearing a black suit.");
    setShot1Camera("Close-up on C1, looking slightly upward, raindrops on shoulders.");
    setShot1Action("He raises his flashlight and scans the dark corridor.");
    setShot1Dialogue('C1 says: "There\'s fresh footprints leading into the vault."');
    setShot1Sound("Rain hitting glass, distant thunder.");
  };

  const handleFillHintShot2 = () => {
    setShot2Subject("C2, wearing a white t-shirt.");
    setShot2Camera("Hard cut to a medium over-the-shoulder reaction shot of C2.");
    setShot2Action("C2 listens silently, brow furrowed in disbelief, shaking her head slightly.");
    setShot2Dialogue('Audio: C1\'s voice echoes: "...and we\'re not alone."');
    setShot2Sound("Footsteps splashing in water.");
  };

  const isMusicVideo = currentProjectType === 'music_video';
  const maxTurns = (isMusicVideo || room.duration_mode === '2m') ? 12 : 3;
  const currentTurnIndex = room.target_scene_index && room.target_scene_index >= 1
    ? room.target_scene_index
    : (turns.length + 1); // 1 to maxTurns
  const isMyTurn = !room.current_turn_user_id || room.current_turn_user_id === currentUser?.id;

  const [runtimeLastFrame, setRuntimeLastFrame] = useState<string | null>(null);

  // Auto-extract real last frame from previous scene's video clip if missing or placeholder
  React.useEffect(() => {
    const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
    if (lastTurn?.clip_video_url) {
      const isPlaceholder = !lastTurn.last_frame_url || lastTurn.last_frame_url.includes('unsplash.com');
      if (isPlaceholder) {
        extractLastFrameFromVideo(lastTurn.clip_video_url, room.id, lastTurn.turn_index).then((frame) => {
          if (frame) {
            setRuntimeLastFrame(frame);
            const currentTurns = useRoomStore.getState().turns;
            const updated = currentTurns.map((t) =>
              t.id === lastTurn.id || t.turn_index === lastTurn.turn_index
                ? { ...t, last_frame_url: frame }
                : t
            );
            useRoomStore.setState({ turns: updated });
          }
        });
      }
    }
  }, [turns.length, room.id]);

  const rawLastFrame = turns.length > 0 ? turns[turns.length - 1].last_frame_url : null;
  const lastVideoScreenshot = runtimeLastFrame || (rawLastFrame && !rawLastFrame.includes('unsplash.com') ? rawLastFrame : null);

  // Toggle production format when directing Scene 1
  const handleToggleProjectType = async (newType: ProjectType) => {
    if (turns.length > 0) return;
    setCurrentProjectType(newType);
    try {
      await updateRoom(room.id, {
        project_type: newType,
        duration_mode: newType === 'music_video' ? '2m' : '30s',
      });
    } catch (err) {
      console.warn('Failed to update room project type:', err);
    }
  };

  // Clean up audio recording if component unmounts (safe from iOS gesture pop)
  React.useEffect(() => {
    return () => {
      try {
        if (audioRecorder && typeof audioRecorder.stop === 'function') {
          audioRecorder.stop().catch(() => {});
        }
      } catch (_e) {
        // Native shared object may already be deallocated during navigation gesture pop
      }
    };
  }, []);

  const [transcribingField, setTranscribingField] = useState<string | null>(null);

  const startVoiceRecording = async (fieldKey: string) => {
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Microphone Access Needed', 'Please allow microphone access to record voice audio.');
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
      console.warn('Voice recording start error:', err);
      Alert.alert('Recording Error', err?.message || 'Failed to start voice recording.');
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
        const shotNum = fieldKey.startsWith('s1_') ? 1 : 2;
        const uploadedUrl = await uploadVoiceAudio(room.id, localUri, shotNum);

        // Transcribe voice audio to text
        const promptHint = fieldKey.includes('dialogue')
          ? 'Character dialogue in a movie scene'
          : fieldKey.includes('camera')
          ? 'Cinematic camera shot direction'
          : fieldKey.includes('action')
          ? 'Character action and physical movement'
          : fieldKey.includes('sound')
          ? 'Foley sound effects and ambient audio'
          : 'Scene direction prompt with subject, camera, action, dialogue, sound';

        const transcribed = await transcribeVoiceAudio(uploadedUrl || localUri, promptHint);
        const resultText = transcribed || 'Voice note recorded.';

        switch (fieldKey) {
          case 's1_subject':
            setShot1Subject(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 's1_camera':
            setShot1Camera(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 's1_action':
            setShot1Action(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 's1_dialogue':
            setShot1AudioUrl(uploadedUrl);
            setShot1Dialogue(resultText);
            break;
          case 's1_sound':
            setShot1Sound(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 's2_subject':
            setShot2Subject(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 's2_camera':
            setShot2Camera(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 's2_action':
            setShot2Action(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 's2_dialogue':
            setShot2AudioUrl(uploadedUrl);
            setShot2Dialogue(resultText);
            break;
          case 's2_sound':
            setShot2Sound(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
          case 'mv_prompt':
            setSceneText(prev => prev ? `${prev} ${resultText}` : resultText);
            break;
        }
      }
    } catch (err: any) {
      console.warn('Voice recording stop error:', err);
      Alert.alert('Audio Upload Error', 'Failed to save voice recording.');
    } finally {
      setIsUploadingVoice(false);
      setTranscribingField(null);
    }
  };

  const renderRecordButton = (fieldKey: string) => {
    const isThisFieldRecording = recordingField === fieldKey;
    const isThisFieldTranscribing = transcribingField === fieldKey && isUploadingVoice;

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

  const removeVoice = (shotNum: 1 | 2) => {
    if (shotNum === 1) {
      setShot1AudioUrl(null);
      setShot1Dialogue('');
    } else {
      setShot2AudioUrl(null);
      setShot2Dialogue('');
    }
  };

  const expandCharacterShorthand = (text: string): string => {
    if (!text) return text;
    return text
      .replace(/\b[Cc]1\b/g, 'Character 1')
      .replace(/\b[Cc]2\b/g, 'Character 2');
  };

  const format10sPrompt = () => {
    const defaultS1 = descA.trim() ? `Character 1 (${descA.trim()}).` : 'Character 1.';
    const defaultS2 = descB.trim() ? `Character 2 (${descB.trim()}).` : 'Character 2.';

    const s1Subject = expandCharacterShorthand(shot1Subject.trim()) || defaultS1;
    const s1Camera = expandCharacterShorthand(shot1Camera.trim()) || 'Close-up on Character 1, facing camera.';
    const s1Action = expandCharacterShorthand(shot1Action.trim()) || 'Character 1 speaks urgently, gesturing with their hands.';
    const s1Dialogue = shot1AudioUrl
      ? 'Character 1 speaks urgently with attached reference voice audio.'
      : expandCharacterShorthand(shot1Dialogue.trim() || 'Character 1 says: "If we don\'t cross the perimeter tonight, none of us are making it back to the city."');
    const s1Sound = expandCharacterShorthand(shot1Sound.trim()) || 'Footsteps on wet pavement, distant sirens.';

    const s2Subject = expandCharacterShorthand(shot2Subject.trim()) || defaultS2;
    const s2Camera = expandCharacterShorthand(shot2Camera.trim()) || 'Hard cut to a tight medium reaction shot of Character 2 under flickering streetlights.';
    const s2Action = expandCharacterShorthand(shot2Action.trim()) || 'Character 2 listens silently, brow furrowed in disbelief, shaking their head slightly. Mouth closed, completely silent, no lip movement.';
    const s2Dialogue = shot2AudioUrl
      ? 'Character 2 listens while attached reference voice audio continues off-screen.'
      : expandCharacterShorthand(shot2Dialogue.trim() || 'Audio: Character 1\'s voice continues off-screen finishing the sentence: "...and that\'s a promise." Sound of distant sirens rises.');
    const s2Sound = expandCharacterShorthand(shot2Sound.trim()) || 'Sound of distant sirens rises.';

    return `[Shot 1: 00:00 - 00:05]
Subject: ${s1Subject}
Camera: ${s1Camera}
Action: ${s1Action}
Dialogue: ${s1Dialogue}
Sound: ${s1Sound}

[Shot 2: 00:05 - 00:10]
Subject: ${s2Subject}
Camera: ${s2Camera}
Action: ${s2Action}
Dialogue: ${s2Dialogue}
Sound: ${s2Sound}`;
  };

  const handleSubmit = async () => {
    const isNormalScene = room.project_type !== 'music_video';

    let finalPrompt = '';
    let shotData: Partial<StoryTurn> | undefined = undefined;

    if (isNormalScene) {
      finalPrompt = format10sPrompt();

      const s1Subject = expandCharacterShorthand(shot1Subject.trim()) || 'Character 1.';
      const s1Camera = expandCharacterShorthand(shot1Camera.trim()) || 'Close-up on Character 1, facing camera.';
      const s1Action = expandCharacterShorthand(shot1Action.trim()) || 'Character 1 speaks urgently, gesturing with their hands.';
      const s1Dialogue = shot1AudioUrl
        ? '[Voice Audio Attached]'
        : expandCharacterShorthand(shot1Dialogue.trim() || 'Character 1 says: "If we don\'t cross the perimeter tonight, none of us are making it back to the city."');
      const s1Sound = expandCharacterShorthand(shot1Sound.trim()) || 'Footsteps on wet pavement, distant sirens.';

      const s2Subject = expandCharacterShorthand(shot2Subject.trim()) || 'Character 2.';
      const s2Camera = expandCharacterShorthand(shot2Camera.trim()) || 'Hard cut to a tight medium reaction shot of Character 2 under flickering streetlights.';
      const s2Action = expandCharacterShorthand(shot2Action.trim()) || 'Character 2 listens silently, brow furrowed in disbelief, shaking their head slightly. Mouth closed, completely silent, no lip movement.';
      const s2Dialogue = shot2AudioUrl
        ? '[Voice Audio Attached]'
        : expandCharacterShorthand(shot2Dialogue.trim() || 'Audio: Character 1\'s voice continues off-screen finishing the sentence: "...and that\'s a promise." Sound of distant sirens rises.');
      const s2Sound = expandCharacterShorthand(shot2Sound.trim()) || 'Sound of distant sirens rises.';

      shotData = {
        shot_1_subject: s1Subject,
        shot_1_camera: s1Camera,
        shot_1_action: s1Action,
        shot_1_dialogue: s1Dialogue,
        shot_1_sound: s1Sound,
        shot_1_audio_url: shot1AudioUrl || null,
        shot_2_subject: s2Subject,
        shot_2_camera: s2Camera,
        shot_2_action: s2Action,
        shot_2_dialogue: s2Dialogue,
        shot_2_sound: s2Sound,
        shot_2_audio_url: shot2AudioUrl || null,
      };
    } else {
      if (!sceneText.trim()) return;
      finalPrompt = expandCharacterShorthand(sceneText.trim());
    }

    const updatedRoom: StoryRoom = {
      ...room,
      character_a_url: charA !== undefined ? charA : room.character_a_url,
      character_b_url: charB !== undefined ? charB : room.character_b_url,
      character_a_desc: descA !== undefined ? descA : room.character_a_desc,
      character_b_desc: descB !== undefined ? descB : room.character_b_desc,
      reference_images: [charA, charB].filter(Boolean) as string[],
    };

    const ok = await submitTurn(finalPrompt, shotData, updatedRoom);
    if (ok) {
      setSceneText('');
      setShot1Subject('');
      setShot1Camera('');
      setShot1Action('');
      setShot1Dialogue('');
      setShot1Sound('');
      setShot1AudioUrl(null);
      setShot2Subject('');
      setShot2Camera('');
      setShot2Action('');
      setShot2Dialogue('');
      setShot2Sound('');
      setShot2AudioUrl(null);

      // Always return back to Film Crew screen after submitting video prompt
      onBack();
    }
  };

  const handleOpenCharacterModal = (slot: 'A' | 'B') => {
    setActiveSlotForModal(slot);
    setTempDescText(slot === 'A' ? descA : descB);
    setTempPhotoUri(slot === 'A' ? charA : charB);
    setCharModalVisible(true);
  };

  const handlePickFromCamera = async () => {
    try {
      let permissionResult = await ImagePicker.getCameraPermissionsAsync();
      if (!permissionResult.granted) {
        permissionResult = await ImagePicker.requestCameraPermissionsAsync();
      }
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Camera access is needed to capture reference photos.');
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.65,
      });

      if (!result.canceled && result.assets && result.assets[0]?.uri) {
        setTempPhotoUri(result.assets[0].uri);
      }
    } catch (err: any) {
      console.warn('Camera photo error:', err);
    }
  };

  const handlePickFromGallery = async () => {
    try {
      let permissionResult = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      }
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Photo library access is needed to pick reference art.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.65,
      });

      if (!result.canceled && result.assets && result.assets[0]?.uri) {
        setTempPhotoUri(result.assets[0].uri);
      }
    } catch (err: any) {
      console.warn('Gallery picker error:', err);
    }
  };

  const handleRemovePhoto = async () => {
    if (!activeSlotForModal) return;
    const slot = activeSlotForModal;
    setTempPhotoUri(null);

    try {
      let updatedCharA = charA;
      let updatedCharB = charB;
      const updatedRefs = [...(room.reference_images || [])];

      if (slot === 'A') {
        updatedCharA = null;
        setCharA(null);
        if (updatedRefs.length > 0) updatedRefs[0] = '';
      } else {
        updatedCharB = null;
        setCharB(null);
        if (updatedRefs.length > 1) updatedRefs[1] = '';
      }

      // Persist to movie-specific storage
      const movieCharData = {
        character_a_url: updatedCharA,
        character_b_url: updatedCharB,
        character_a_desc: descA,
        character_b_desc: descB,
        reference_images: updatedRefs,
      };

      await AsyncStorage.setItem(
        `@cinerelay_movie_chars_${room.id}_${activeMovieId}`,
        JSON.stringify(movieCharData)
      );

      // Sync into @cinerelay_short_movies_${room.id}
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
        console.warn('Failed to update short movie list on remove photo:', err);
      }

      await updateRoom(room.id, {
        character_a_url: updatedCharA,
        character_b_url: updatedCharB,
        reference_images: updatedRefs,
      });
    } catch (err: any) {
      console.warn('Failed to immediately remove photo:', err);
    }
  };

  const handleDismissWithoutSaving = () => {
    // Dismiss modal and discard unsaved edits / snaps
    setTempPhotoUri(null);
    setTempDescText('');
    setCharModalVisible(false);
  };

  const handleSaveCharacterDetails = async () => {
    if (!activeSlotForModal) return;
    const slot = activeSlotForModal;
    const trimmed = tempDescText.trim();
    const photoUriToSave = tempPhotoUri;
    setIsSavingChar(true);

    try {
      let finalPhotoUrl = photoUriToSave;
      if (
        photoUriToSave &&
        (photoUriToSave.startsWith('file://') ||
          photoUriToSave.startsWith('content://') ||
          photoUriToSave.startsWith('ph://'))
      ) {
        finalPhotoUrl = await uploadReferenceImage(
          room.id,
          photoUriToSave,
          slot === 'A' ? 10 : 20
        );
      }

      let updatedCharA = charA;
      let updatedCharB = charB;
      let updatedDescA = descA;
      let updatedDescB = descB;
      const updatedRefs = [...(room.reference_images || [])];

      if (slot === 'A') {
        updatedDescA = trimmed;
        updatedCharA = finalPhotoUrl;
        setDescA(trimmed);
        setShot1Subject(trimmed);
        setCharA(finalPhotoUrl);
        if (finalPhotoUrl) {
          updatedRefs[0] = finalPhotoUrl;
        } else {
          updatedRefs[0] = '';
        }
      } else {
        updatedDescB = trimmed;
        updatedCharB = finalPhotoUrl;
        setDescB(trimmed);
        setShot2Subject(trimmed);
        setCharB(finalPhotoUrl);
        if (finalPhotoUrl) {
          updatedRefs[1] = finalPhotoUrl;
        } else {
          updatedRefs[1] = '';
        }
      }

      const movieCharData = {
        character_a_url: updatedCharA,
        character_b_url: updatedCharB,
        character_a_desc: updatedDescA,
        character_b_desc: updatedDescB,
        reference_images: updatedRefs,
      };

      // 1. Save to movie-specific storage
      await AsyncStorage.setItem(
        `@cinerelay_movie_chars_${room.id}_${activeMovieId}`,
        JSON.stringify(movieCharData)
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
        console.warn('Failed to update short movie list on save character:', err);
      }

      // 3. Update active room for edge functions & video generation
      await updateRoom(room.id, {
        character_a_desc: updatedDescA,
        character_a_url: updatedCharA,
        character_b_desc: updatedDescB,
        character_b_url: updatedCharB,
        reference_images: updatedRefs,
      });

      setCharModalVisible(false);
    } catch (err: any) {
      console.warn('Failed to save character details:', err);
      Alert.alert('Error', 'Failed to save character details. Please try again.');
    } finally {
      setIsSavingChar(false);
    }
  };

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
            Scene {Math.min(maxTurns, currentTurnIndex)} of {maxTurns}
            {isMusicVideo ? ' • 2m Scene' : ' • 30s Scene'}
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
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      >
        {/* Turn Progress Tracker */}
        <View style={styles.trackerRow}>
          {Array.from({ length: Math.min(12, maxTurns) }).map((_, idx) => {
            const step = idx + 1;
            const isFinished = turns.length >= step;
            const isCurrent = currentTurnIndex === step;
            const isMilestone = step % 3 === 0;

            return (
              <View key={step} style={styles.trackerStep}>
                <View
                  style={[
                    styles.trackerDot,
                    isFinished && styles.trackerDotFinished,
                    isCurrent && styles.trackerDotCurrent,
                    isMilestone && !isFinished && !isCurrent && { borderColor: '#EC4899', borderWidth: 1.5 },
                  ]}
                >
                  {isFinished ? (
                    <CheckCircle size={14} color="#FFF" />
                  ) : (
                    <Text style={styles.trackerStepNumber}>{step}</Text>
                  )}
                </View>
                <Text style={styles.trackerStepLabel}>
                  {maxTurns > 3
                    ? (step === 12 ? 'Final (2m)' : `S${step} (10s)`)
                    : (step === 1 ? 'Scene 1' : step === 2 ? 'Scene 2' : 'Final Cut')}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Character Continuity & Casting Strip */}
        <View style={styles.characterContinuityCard}>
          <View style={styles.characterContinuityHeader}>
            <View style={styles.charHeaderLeft}>
              <UserCheck size={16} color="#EC4899" />
              <Text style={styles.charSectionTitle}>Visual Character References (Optional)</Text>
            </View>
          </View>

          <View style={styles.charactersRow}>
            {/* Character 1 */}
            <TouchableOpacity
              style={styles.charBox}
              onPress={() => handleOpenCharacterModal('A')}
              activeOpacity={0.85}
            >
              {charA ? (
                <>
                  <Image
                    source={{ uri: charA }}
                    style={styles.charImage}
                    resizeMode="cover"
                  />
                  <View style={styles.charBadge}>
                    <Text style={styles.charBadgeText}>C1</Text>
                  </View>

                  <View style={styles.charEditPill}>
                    <Edit3 size={10} color="#FFF" />
                    <Text style={styles.charEditPillText}>Edit / Snap</Text>
                  </View>
                </>
              ) : (
                <View style={styles.emptyCharBox}>
                  <View style={styles.emptyCharIconWrap}>
                    <UserPlus size={18} color="#EC4899" />
                  </View>
                  <Text style={styles.emptyCharTitle}>Character 1</Text>
                  <Text style={styles.emptyCharSub}>+ Add Photo</Text>
                </View>
              )}
            </TouchableOpacity>

            {/* Character 2 */}
            <TouchableOpacity
              style={styles.charBox}
              onPress={() => handleOpenCharacterModal('B')}
              activeOpacity={0.85}
            >
              {charB ? (
                <>
                  <Image
                    source={{ uri: charB }}
                    style={styles.charImage}
                    resizeMode="cover"
                  />
                  <View style={styles.charBadge}>
                    <Text style={styles.charBadgeText}>C2</Text>
                  </View>

                  <View style={styles.charEditPill}>
                    <Edit3 size={10} color="#FFF" />
                    <Text style={styles.charEditPillText}>Edit / Snap</Text>
                  </View>
                </>
              ) : (
                <View style={[styles.emptyCharBox, styles.emptyCharBoxB]}>
                  <View style={[styles.emptyCharIconWrap, styles.emptyCharIconWrapB]}>
                    <UserPlus size={18} color="#8B5CF6" />
                  </View>
                  <Text style={styles.emptyCharTitle}>Character 2</Text>
                  <Text style={styles.emptyCharSub}>+ Add Photo</Text>
                </View>
              )}
            </TouchableOpacity>

            {/* Previous Video Screenshot Context */}
            {lastVideoScreenshot && (
              <View style={styles.charBox}>
                <Image source={{ uri: lastVideoScreenshot }} style={styles.charImage} resizeMode="cover" />
                <View style={[styles.charBadge, { backgroundColor: '#8B5CF6' }]}>
                  <Text style={styles.charBadgeText}>Last Video Frame</Text>
                </View>
              </View>
            )}
          </View>
        </View>

        {/* Status Callout Banner */}
        <View
          style={[
            styles.calloutBanner,
            isMyTurn ? styles.myTurnBanner : styles.waitingBanner,
          ]}
        >
          {isMyTurn ? (
            <>
              <Edit3 size={18} color="#10B981" />
              <View style={styles.calloutTextCol}>
                <Text style={[styles.calloutTitle, { color: '#10B981' }]}>
                  {turns.length === 0 ? 'Direct Scene 1 • First Scene on Set' : "Action! It's your turn to direct"}
                </Text>
                <Text style={styles.calloutSub}>
                  {isMusicVideo
                    ? `Write screenplay for Scene ${currentTurnIndex} of 12 (10 seconds)`
                    : `Direct Scene ${currentTurnIndex} of 3 (Shot 1 & Shot 2 • 10s total)`}
                </Text>
              </View>
            </>
          ) : (
            <>
              <Clock size={18} color="#F59E0B" />
              <View style={styles.calloutTextCol}>
                <Text style={[styles.calloutTitle, { color: '#F59E0B' }]}>
                  Director on Set
                </Text>
                <Text style={styles.calloutSub}>
                  Writing next scene. You can also contribute below:
                </Text>
              </View>
            </>
          )}
        </View>

        {/* Previous Scenes Storyboard History - Collapsible Dropdown */}
        {turns.length > 0 && (
          <View style={styles.scriptHistorySection}>
            <TouchableOpacity
              style={styles.historyDropdownToggle}
              activeOpacity={0.8}
              onPress={() => setIsScreenplayExpanded((prev) => !prev)}
            >
              <View style={styles.historyDropdownLeft}>
                <Film size={14} color="#8B5CF6" />
                <Text style={styles.historyHeading}>SCREENPLAY SO FAR</Text>
                <View style={styles.historyCountBadge}>
                  <Text style={styles.historyCountBadgeText}>
                    {turns.length} {turns.length === 1 ? 'Scene' : 'Scenes'}
                  </Text>
                </View>
              </View>
              <View style={styles.historyChevronCircle}>
                {isScreenplayExpanded ? (
                  <ChevronUp size={16} color="#A78BFA" />
                ) : (
                  <ChevronDown size={16} color="#A78BFA" />
                )}
              </View>
            </TouchableOpacity>

            {isScreenplayExpanded && (
              <View style={styles.scriptHistoryList}>
                {turns.map((turn, index) => {
                  const hasVideo = Boolean(turn.clip_video_url);
                  const previewThumb = turn.last_frame_url;

                  return (
                    <View key={turn.id} style={styles.scriptCard}>
                      <View style={styles.scriptHeader}>
                        <View style={styles.scriptHeaderLeft}>
                          <Text style={styles.scriptSceneNumber}>SCENE {index + 1} (10s)</Text>
                          <Text style={styles.scriptAuthor}>
                            By @{turn.author_profile?.username || 'Writer'}
                          </Text>
                        </View>

                        {hasVideo ? (
                          <TouchableOpacity
                            style={styles.playSceneBtn}
                            activeOpacity={0.8}
                            onPress={() => {
                              const sceneAudio = isMusicVideo ? (turn.audio_segment_url || null) : (turn.shot_1_audio_url || null);
                              setPreviewVideoUrl(turn.clip_video_url || null);
                              setPreviewShot1Url(turn.shot_1_video_url || turn.clip_video_url || null);
                              setPreviewShot2Url(turn.shot_2_video_url || null);
                              setPreviewAudioUrl(sceneAudio);
                              setPreviewSceneTitle(`Scene ${index + 1} (10s Cut)`);
                              setPreviewPrompt(turn.scene_text || null);
                            }}
                          >
                            <Play size={11} color="#FFF" fill="#FFF" />
                            <Text style={styles.playSceneBtnText}>Play (10s)</Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={styles.generatingClipBadge}>
                            <ActivityIndicator size="small" color="#F59E0B" />
                            <Text style={styles.generatingClipText}>Rendering 10s Video</Text>
                          </View>
                        )}
                      </View>

                      <Text style={styles.scriptBody}>{turn.scene_text}</Text>

                      {/* Optional thumbnail strip if last frame was rendered */}
                      {previewThumb && (
                        <TouchableOpacity
                          style={styles.sceneThumbWrap}
                          activeOpacity={0.9}
                          onPress={() => {
                            if (turn.clip_video_url) {
                              const sceneAudio = isMusicVideo ? (turn.audio_segment_url || null) : (turn.shot_1_audio_url || null);
                              setPreviewVideoUrl(turn.clip_video_url);
                              setPreviewShot1Url(turn.shot_1_video_url || turn.clip_video_url || null);
                              setPreviewShot2Url(turn.shot_2_video_url || null);
                              setPreviewAudioUrl(sceneAudio);
                              setPreviewSceneTitle(`Scene ${index + 1} (10s Cut)`);
                              setPreviewPrompt(turn.scene_text || null);
                            }
                          }}
                        >
                          <Image source={{ uri: previewThumb }} style={styles.sceneThumbImg} />
                          <View style={styles.sceneThumbOverlay}>
                            <View style={styles.thumbPlayIconCircle}>
                              <Play size={14} color="#FFF" fill="#FFF" />
                            </View>
                            <Text style={styles.sceneThumbText}>Watch Scene {index + 1} (10s)</Text>
                          </View>
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}

        {/* Writer's Studio Input Box */}
        <View style={styles.editorCard}>
          <View style={styles.editorHeader}>
            <Sparkles size={16} color="#8B5CF6" />
            <Text style={styles.editorHeading}>
              {isMusicVideo
                ? `Write Scene ${Math.min(maxTurns, currentTurnIndex)}`
                : `Direct Scene ${Math.min(maxTurns, currentTurnIndex)} (2 Shots • 10s)`}
            </Text>
          </View>

          {!isMusicVideo ? (
            <>
              {/* Normal Scene 2-Shot Studio Header Actions */}
              <View style={styles.directorActionRow}>
                <TouchableOpacity
                  style={styles.previewToggleBtn}
                  onPress={() => setShowPromptPreview(!showPromptPreview)}
                  activeOpacity={0.8}
                >
                  {showPromptPreview ? (
                    <EyeOff size={13} color="#F59E0B" />
                  ) : (
                    <Eye size={13} color="#F59E0B" />
                  )}
                  <Text style={styles.previewToggleBtnText}>
                    {showPromptPreview ? 'Hide 10s Prompt Preview' : 'Preview 10s Prompt'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Live 10s Prompt Template Preview */}
              {showPromptPreview && (
                <View style={styles.promptPreviewCard}>
                  <Text style={styles.promptPreviewTitle}>ASSEMBLED 10s PROMPT TEMPLATE:</Text>
                  <Text style={styles.promptPreviewContent}>{format10sPrompt()}</Text>
                </View>
              )}

              {/* ========================================================= */}
              {/* SHOT 1: 00:00 - 00:05 */}
              {/* ========================================================= */}
              <View style={styles.shotCard}>
                <View style={styles.shotTitleRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={styles.shotPill}>
                      <Text style={styles.shotPillText}>SHOT 1</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.fillHintBtn}
                      onPress={handleFillHintShot1}
                      activeOpacity={0.7}
                    >
                      <Sparkles size={11} color="#FACC15" />
                      <Text style={styles.fillHintBtnText}>Fill Hints</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.shotTimestamp}>00:00 - 00:05 (5s)</Text>
                </View>

                {/* 1. Subject */}
                <Text style={styles.fieldLabel}>Subject</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="C1, wearing a black suit."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot1Subject}
                  onChangeText={setShot1Subject}
                  keyboardAppearance="dark"
                />

                {/* 2. Camera */}
                <Text style={styles.fieldLabel}>Camera</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Close-up on C1, looking slightly upward, raindrops on shoulders."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot1Camera}
                  onChangeText={setShot1Camera}
                  keyboardAppearance="dark"
                />

                {/* 3. Action */}
                <Text style={styles.fieldLabel}>Action</Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder="He raises his flashlight and scans the dark corridor."
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Action}
                  onChangeText={setShot1Action}
                  keyboardAppearance="dark"
                />

                {/* 4. Dialogue */}
                <Text style={styles.fieldLabel}>Dialogue</Text>

                {shot1AudioUrl && (
                  <View style={styles.voiceAttachedBanner}>
                    <View style={styles.voiceAttachedLeft}>
                      <Volume2 size={13} color="#10B981" />
                      <Text style={styles.voiceAttachedText}>🎙️ Voice Audio Attached</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.removeVoiceBtn}
                      onPress={() => removeVoice(1)}
                      activeOpacity={0.8}
                    >
                      <Trash2 size={12} color="#EF4444" />
                      <Text style={styles.removeVoiceText}>Remove Voice</Text>
                    </TouchableOpacity>
                  </View>
                )}

                <TextInput
                  style={[
                    styles.fieldInput,
                    styles.fieldInputMulti,
                  ]}
                  placeholder={'C1 says: "There\'s fresh footprints leading into the vault."'}
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Dialogue}
                  onChangeText={setShot1Dialogue}
                  keyboardAppearance="dark"
                />

                {/* 5. Sound */}
                <Text style={styles.fieldLabel}>Sound</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Rain hitting glass, distant thunder."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot1Sound}
                  onChangeText={setShot1Sound}
                  keyboardAppearance="dark"
                />
              </View>

              {/* ========================================================= */}
              {/* SHOT 2: 00:05 - 00:10 */}
              {/* ========================================================= */}
              <View style={[styles.shotCard, { marginTop: 16 }]}>
                <View style={styles.shotTitleRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={[styles.shotPill, { backgroundColor: 'rgba(6, 182, 212, 0.2)' }]}>
                      <Text style={[styles.shotPillText, { color: '#22D3EE' }]}>SHOT 2</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.fillHintBtn}
                      onPress={handleFillHintShot2}
                      activeOpacity={0.7}
                    >
                      <Sparkles size={11} color="#FACC15" />
                      <Text style={styles.fillHintBtnText}>Fill Hints</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.shotTimestamp}>00:05 - 00:10 (5s)</Text>
                </View>

                {/* 1. Subject */}
                <Text style={styles.fieldLabel}>Subject</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="C2, wearing a white t-shirt."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot2Subject}
                  onChangeText={setShot2Subject}
                  keyboardAppearance="dark"
                />

                {/* 2. Camera */}
                <Text style={styles.fieldLabel}>Camera</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Hard cut to a medium over-the-shoulder reaction shot of C2."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot2Camera}
                  onChangeText={setShot2Camera}
                  keyboardAppearance="dark"
                />

                {/* 3. Action */}
                <Text style={styles.fieldLabel}>Action</Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder="C2 listens silently, brow furrowed in disbelief, shaking her head slightly."
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot2Action}
                  onChangeText={setShot2Action}
                  keyboardAppearance="dark"
                />

                {/* 4. Dialogue */}
                <Text style={styles.fieldLabel}>Dialogue</Text>

                {shot2AudioUrl && (
                  <View style={styles.voiceAttachedBanner}>
                    <View style={styles.voiceAttachedLeft}>
                      <Volume2 size={13} color="#10B981" />
                      <Text style={styles.voiceAttachedText}>🎙️ Voice Audio Attached</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.removeVoiceBtn}
                      onPress={() => removeVoice(2)}
                      activeOpacity={0.8}
                    >
                      <Trash2 size={12} color="#EF4444" />
                      <Text style={styles.removeVoiceText}>Remove Voice</Text>
                    </TouchableOpacity>
                  </View>
                )}

                <TextInput
                  style={[
                    styles.fieldInput,
                    styles.fieldInputMulti,
                  ]}
                  placeholder={'Audio: C1\'s voice echoes: "...and we\'re not alone."'}
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot2Dialogue}
                  onChangeText={setShot2Dialogue}
                  keyboardAppearance="dark"
                />

                {/* 5. Sound */}
                <Text style={styles.fieldLabel}>Sound</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Footsteps splashing in water."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot2Sound}
                  onChangeText={setShot2Sound}
                  keyboardAppearance="dark"
                />
              </View>
            </>
          ) : (
            <>
              {/* Music Video Freeform Prompt / Lyrics Studio */}
              <View style={styles.fieldLabelRow}>
                <Text style={styles.fieldLabel}>Scene Prompt & Lyrics</Text>
                {renderRecordButton('mv_prompt')}
              </View>

              <Text style={styles.inspirationText}>
                💡 Tip: Only 1 character is singing at a time
              </Text>

              <TextInput
                style={styles.textArea}
                placeholder="Describe Character A and Character B's actions, singing performance, lighting, and camera movements..."
                placeholderTextColor={THEME.colors.textDim}
                multiline
                numberOfLines={5}
                textAlignVertical="top"
                value={sceneText}
                onChangeText={setSceneText}
                keyboardAppearance="dark"
              />
            </>
          )}

          <TouchableOpacity
            style={[styles.submitBtn, isLoading && styles.disabledSubmitBtn]}
            onPress={handleSubmit}
            disabled={isLoading}
            activeOpacity={0.8}
          >
            {isLoading ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Send size={18} color="#FFF" style={{ marginRight: 8 }} />
                <Text style={styles.submitBtnText}>
                  {currentTurnIndex >= maxTurns
                    ? (isMusicVideo ? 'Render & Stitch 2m Music Video' : 'Render & Stitch 30s Master Film')
                    : `Render Scene ${currentTurnIndex} (10s) & Pass Relay`}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* 10-Second Scene Video Preview Modal */}
      {previewVideoUrl && (
        <ScenePreviewModal
          videoUrl={previewVideoUrl}
          shot1VideoUrl={previewShot1Url}
          shot2VideoUrl={previewShot2Url}
          audioUrl={previewAudioUrl}
          title={previewSceneTitle}
          prompt={previewPrompt}
          onClose={() => {
            setPreviewVideoUrl(null);
            setPreviewShot1Url(null);
            setPreviewShot2Url(null);
            setPreviewAudioUrl(null);
            setPreviewPrompt(null);
          }}
        />
      )}

      {/* Unified Character Casting Modal (Photos & Text in 1 Modal) */}
      <Modal
        visible={charModalVisible}
        transparent
        animationType="fade"
        onRequestClose={handleDismissWithoutSaving}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={styles.sourcePickerCard}>
            <View style={styles.pickerHeader}>
              <View style={styles.pickerHeaderTitleRow}>
                <UserCheck size={18} color="#EC4899" />
                <Text style={styles.pickerTitle}>
                  Character {activeSlotForModal === 'A' ?'1 (C1)' : '2 (C2)'} Casting
                </Text>
              </View>
              <TouchableOpacity onPress={handleDismissWithoutSaving} style={styles.closeBtn}>
                <X size={18} color={THEME.colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Photo Upload Options */}
              <Text style={styles.modalSectionLabel}>1. REFERENCE PHOTO (CAMERA OR GALLERY)</Text>
              
              <View style={styles.modalPhotoActionsRow}>
                <TouchableOpacity
                  style={[styles.modalPhotoActionBtn, { borderColor: 'rgba(236, 72, 153, 0.4)' }]}
                  onPress={handlePickFromCamera}
                  activeOpacity={0.8}
                  disabled={isSwappingChar || isSavingChar}
                >
                  <View style={[styles.modalPhotoIconBox, { backgroundColor: 'rgba(236, 72, 153, 0.15)' }]}>
                    <Camera size={18} color="#EC4899" />
                  </View>
                  <View style={styles.modalPhotoTextCol}>
                    <Text style={styles.modalPhotoActionTitle}>Snap Camera</Text>
                    <Text style={styles.modalPhotoActionSub}>Take live photo</Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.modalPhotoActionBtn, { borderColor: 'rgba(139, 92, 246, 0.4)' }]}
                  onPress={handlePickFromGallery}
                  activeOpacity={0.8}
                  disabled={isSwappingChar || isSavingChar}
                >
                  <View style={[styles.modalPhotoIconBox, { backgroundColor: 'rgba(139, 92, 246, 0.15)' }]}>
                    <ImageIcon size={18} color="#8B5CF6" />
                  </View>
                  <View style={styles.modalPhotoTextCol}>
                    <Text style={styles.modalPhotoActionTitle}>Photo Gallery</Text>
                    <Text style={styles.modalPhotoActionSub}>Upload from album</Text>
                  </View>
                </TouchableOpacity>
              </View>

              {/* Photo Preview Indicator (Shows user has snapped or uploaded) */}
              {tempPhotoUri ? (
                <View style={styles.modalSelectedPhotoCard}>
                  <Image source={{ uri: tempPhotoUri }} style={styles.modalSelectedThumb} />
                  <View style={styles.modalSelectedInfo}>
                    <View style={styles.modalSelectedBadgeRow}>
                      <CheckCircle size={13} color="#10B981" />
                      <Text style={styles.modalSelectedBadgeText}>Photo Selected</Text>
                    </View>
                    <Text style={styles.modalSelectedSubText}>
                      Reference photo ready. Tap Remove to delete this image.
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.modalRemovePhotoBtn}
                    onPress={handleRemovePhoto}
                    activeOpacity={0.7}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Trash2 size={15} color="#EF4444" />
                    <Text style={styles.modalRemovePhotoText}>Remove</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {/* Text Description */}
              <View style={styles.modalTextHeaderRow}>
                <Text style={styles.modalSectionLabel}>2. DESCRIBE APPEARANCE (TEXT PROMPT)</Text>
                <Sparkles size={12} color="#8B5CF6" />
              </View>

              <TextInput
                style={styles.charDescModalInput}
                placeholder={
                  activeSlotForModal === 'A'
                    ? 'C1, wearing a black suit'
                    : 'C2, wearing a white t-shirt'
                }
                placeholderTextColor={THEME.colors.textDim}
                value={tempDescText}
                onChangeText={setTempDescText}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
                keyboardAppearance="dark"
              />

              {/* In-Modal Notice when photo is inserted/snapped and text prompt is not empty */}
              {tempPhotoUri && tempDescText.trim().length > 0 ? (
                <View style={styles.modalNoticeBanner}>
                  <AlertCircle size={15} color="#F59E0B" />
                  <Text style={styles.modalNoticeBannerText}>
                    Both photo reference & appearance text prompt will be used together for character consistency.
                  </Text>
                </View>
              ) : null}

              <View style={styles.modalActionsRow}>
                <TouchableOpacity
                  style={[styles.modalSaveBtn, { flex: 1, alignItems: 'center' }, isSavingChar && { opacity: 0.7 }]}
                  onPress={handleSaveCharacterDetails}
                  activeOpacity={0.8}
                  disabled={isSavingChar}
                >
                  {isSavingChar ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Text style={styles.modalSaveBtnText}>Save & Apply Prompt</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
  },
  headerSub: {
    color: THEME.colors.accentCyan,
    fontSize: 12,
    fontWeight: '600',
  },
  scrollContent: {
    width: '100%',
    paddingHorizontal: 0,
    paddingTop: 16,
    paddingBottom: 40,
  },
  firstSceneFormatCard: {
    width: '100%',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: 0,
    padding: 16,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderColor: 'rgba(139, 92, 246, 0.3)',
    marginBottom: 16,
    gap: 10,
  },
  firstSceneFormatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  firstSceneFormatBadge: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  firstSceneFormatSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  firstSceneToggleRow: {
    flexDirection: 'row',
    gap: 8,
  },
  firstSceneToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    gap: 6,
  },
  firstSceneToggleBtnActiveCyan: {
    borderColor: '#06B6D4',
    backgroundColor: 'rgba(6, 182, 212, 0.15)',
  },
  firstSceneToggleBtnActivePink: {
    borderColor: '#EC4899',
    backgroundColor: 'rgba(236, 72, 153, 0.15)',
  },
  firstSceneToggleBtnText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: '600',
  },
  firstSceneToggleBtnTextActiveCyan: {
    color: '#22D3EE',
    fontWeight: '700',
  },
  firstSceneToggleBtnTextActivePink: {
    color: '#F472B6',
    fontWeight: '700',
  },
  trackerRow: {
    width: '100%',
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  trackerStep: {
    flex: 1,
    alignItems: 'center',
  },
  trackerDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 2,
    borderColor: THEME.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  trackerDotFinished: {
    backgroundColor: '#10B981',
    borderColor: '#10B981',
  },
  trackerDotCurrent: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
  },
  trackerStepNumber: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  trackerStepLabel: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontWeight: '600',
  },
  characterContinuityCard: {
    width: '100%',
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  charHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  charSectionTitle: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
    marginLeft: 6,
  },
  swapNoticeBadge: {
    backgroundColor: 'rgba(236, 72, 153, 0.2)',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
  },
  swapNoticeText: {
    color: '#EC4899',
    fontSize: 9,
    fontWeight: '800',
  },
  charactersRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 18,
  },
  charBox: {
    width: 96,
    height: 128,
    position: 'relative',
    borderRadius: THEME.radius.md,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    backgroundColor: THEME.colors.surfaceSubtle,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  emptyCharBox: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
    borderStyle: 'dashed',
    borderWidth: 1.5,
    borderColor: 'rgba(236, 72, 153, 0.45)',
    borderRadius: THEME.radius.md,
    backgroundColor: 'rgba(236, 72, 153, 0.05)',
  },
  emptyCharBoxB: {
    borderColor: 'rgba(139, 92, 246, 0.45)',
    backgroundColor: 'rgba(139, 92, 246, 0.05)',
  },
  emptyCharIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(236, 72, 153, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  emptyCharIconWrapB: {
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
  },
  emptyCharTitle: {
    color: THEME.colors.textMuted,
    fontSize: 9,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyCharSub: {
    color: THEME.colors.textDim,
    fontSize: 8,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 2,
  },
  charImage: {
    width: '100%',
    height: '100%',
  },
  charBadge: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.82)',
    paddingVertical: 3,
    paddingHorizontal: 4,
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
  },
  charBadgeText: {
    color: '#FFF',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  charActionOverlay: {
    position: 'absolute',
    top: 4,
    right: 4,
    flexDirection: 'row',
    gap: 4,
  },
  charActionIconBtn: {
    backgroundColor: 'rgba(0,0,0,0.82)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3,
    paddingHorizontal: 6,
    borderRadius: 4,
    borderWidth: 0.8,
    borderColor: '#EC4899',
    gap: 3,
  },
  charActionTextBtn: {
    borderColor: '#8B5CF6',
  },
  charActionIconText: {
    color: '#FFF',
    fontSize: 9,
    fontWeight: '700',
  },
  charDescContainer: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    gap: 6,
  },
  charDescClickRow: {
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderRadius: 6,
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  charDescLine: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
  },
  charDescBold: {
    color: THEME.colors.primaryLight,
    fontWeight: '700',
  },
  segmentBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(6, 182, 212, 0.12)',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.md,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(6, 182, 212, 0.3)',
  },
  segmentBannerText: {
    color: '#06B6D4',
    fontSize: 11,
    fontWeight: '700',
    marginLeft: 6,
  },
  calloutBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 0,
    padding: 16,
    marginBottom: 16,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderLeftWidth: 0,
    borderRightWidth: 0,
  },
  myTurnBanner: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  waitingBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  calloutTextCol: {
    marginLeft: 10,
    flex: 1,
  },
  calloutTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  calloutSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  scriptHistorySection: {
    width: '100%',
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  historyDropdownToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: THEME.radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  historyDropdownLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  historyHeading: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  historyCountBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.35)',
  },
  historyCountBadgeText: {
    color: '#C4B5FD',
    fontSize: 10,
    fontWeight: '700',
  },
  historyChevronCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scriptHistoryList: {
    marginTop: 10,
  },
  scriptCard: {
    width: '100%',
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 8,
    borderLeftWidth: 3,
    borderLeftColor: THEME.colors.primary,
  },
  scriptHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  scriptSceneNumber: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: '800',
  },
  scriptAuthor: {
    color: THEME.colors.textDim,
    fontSize: 10,
  },
  scriptBody: {
    color: '#FFF',
    fontSize: 13,
    lineHeight: 18,
  },
  editorCard: {
    width: '100%',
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
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  editorHeading: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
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
    color: '#FFF',
    fontSize: 14,
    minHeight: 110,
    marginBottom: 16,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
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
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  directorActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  quickPresetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.sm,
    gap: 5,
  },
  quickPresetBtnText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '700',
  },
  previewToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.sm,
    gap: 5,
  },
  previewToggleBtnText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '700',
  },
  promptPreviewCard: {
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    borderRadius: THEME.radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
    marginBottom: 14,
  },
  promptPreviewTitle: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  promptPreviewContent: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  shotPill: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 4,
  },
  shotPillText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '800',
  },
  shotTimestamp: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: '600',
  },
  fillHintBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(234, 179, 8, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(234, 179, 8, 0.4)',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 4,
    gap: 4,
  },
  fillHintBtnText: {
    color: '#FACC15',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: 4,
  },
  fieldLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 8,
    marginBottom: 4,
  },
  fieldInput: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.sm,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#FFF',
    fontSize: 13,
    minHeight: 40,
  },
  fieldInputMulti: {
    minHeight: 56,
    textAlignVertical: 'top',
  },
  fieldInputDisabled: {
    backgroundColor: 'rgba(139, 92, 246, 0.08)',
    borderColor: 'rgba(139, 92, 246, 0.3)',
    color: THEME.colors.textDim,
  },
  micBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
    gap: 4,
  },
  micBtnText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '700',
  },
  micRecordingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EF4444',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
    gap: 4,
  },
  micRecordingBtnText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  voiceAttachedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
    borderRadius: THEME.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 6,
  },
  voiceAttachedLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  voiceAttachedText: {
    color: '#10B981',
    fontSize: 11,
    fontWeight: '700',
  },
  removeVoiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  removeVoiceText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '700',
  },
  scriptHeaderLeft: {
    flex: 1,
  },
  playSceneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#8B5CF6',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  playSceneBtnText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  generatingClipBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    gap: 6,
  },
  generatingClipText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '700',
  },
  sceneThumbWrap: {
    marginTop: 8,
    borderRadius: 8,
    overflow: 'hidden',
    height: 120,
    backgroundColor: '#000',
    position: 'relative',
  },
  sceneThumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  sceneThumbOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.35)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  thumbPlayIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(139, 92, 246, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sceneThumbText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(5, 7, 10, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  sourcePickerCard: {
    width: '100%',
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  pickerHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pickerTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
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
    flexDirection: 'row',
    alignItems: 'center',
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
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  sourceTextWrap: {
    flex: 1,
  },
  sourceOptionTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
  sourceOptionSub: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginTop: 2,
  },
  cancelPickerBtn: {
    alignItems: 'center',
    paddingVertical: 12,
    marginTop: 4,
  },
  cancelPickerText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  quickDescRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  quickDescChip: {
    backgroundColor: 'rgba(139, 92, 246, 0.12)',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
  },
  quickDescChipText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '700',
  },
  charDescModalInput: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 12,
    color: '#FFF',
    fontSize: 13,
    lineHeight: 18,
    minHeight: 100,
    textAlignVertical: 'top',
    marginBottom: 16,
  },
  modalActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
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
    fontWeight: '600',
  },
  modalSaveBtn: {
    backgroundColor: THEME.colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: THEME.radius.md,
  },
  modalSaveBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  charEditPill: {
    position: 'absolute',
    top: 4,
    right: 4,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 0.8,
    borderColor: 'rgba(236, 72, 153, 0.7)',
    gap: 3,
  },
  charEditPillText: {
    color: '#FFF',
    fontSize: 9,
    fontWeight: '700',
  },
  modalSectionLabel: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  modalPhotoActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  modalPhotoActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPhotoTextCol: {
    flex: 1,
  },
  modalPhotoActionTitle: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
  modalPhotoActionSub: {
    color: THEME.colors.textDim,
    fontSize: 10,
    marginTop: 1,
  },
  modalTextHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  modalHelpText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 15,
    marginBottom: 10,
  },
  modalSelectedPhotoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderRadius: THEME.radius.md,
    padding: 8,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
    marginBottom: 16,
    gap: 10,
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  },
  modalSelectedBadgeText: {
    color: '#10B981',
    fontSize: 11,
    fontWeight: '700',
  },
  modalSelectedSubText: {
    color: THEME.colors.textDim,
    fontSize: 10,
    lineHeight: 14,
  },
  modalRemovePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  modalRemovePhotoText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '700',
  },
  modalNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderRadius: THEME.radius.md,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
    marginBottom: 14,
    gap: 8,
  },
  modalNoticeBannerText: {
    flex: 1,
    color: '#FBBF24',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
  },
});
