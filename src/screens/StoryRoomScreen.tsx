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
} from 'react-native';
import {
  ArrowLeft,
  Send,
  Sparkles,
  Clock,
  CheckCircle,
  Film,
  Edit3,
  UserCheck,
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
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { Audio } from 'expo-av';
import { useVideoPlayer, VideoView } from 'expo-video';
import { CreditBadge } from '../components/CreditBadge';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
import { supabase, uploadReferenceImage, uploadVoiceAudio } from '../services/supabase';
import { StoryRoom, StoryTurn } from '../types';
import { THEME } from '../constants/theme';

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
  const { turns, submitTurn, isLoading } = useRoomStore();
  const [sceneText, setSceneText] = useState('');
  const [charA, setCharA] = useState<string | null>(
    room.character_a_url || (room.reference_images && room.reference_images[0]) || null
  );
  const [charB, setCharB] = useState<string | null>(
    room.character_b_url || (room.reference_images && room.reference_images[1]) || null
  );
  const [isSwappingChar, setIsSwappingChar] = useState(false);

  // Shot 1 Directed Inputs (00:00.000 - 00:05.000)
  const [shot1Subject, setShot1Subject] = useState('');
  const [shot1Camera, setShot1Camera] = useState('');
  const [shot1Action, setShot1Action] = useState('');
  const [shot1Dialogue, setShot1Dialogue] = useState('');
  const [shot1Sound, setShot1Sound] = useState('');
  const [shot1AudioUrl, setShot1AudioUrl] = useState<string | null>(null);

  // Shot 2 Directed Inputs (00:05.000 - 00:10.000)
  const [shot2Subject, setShot2Subject] = useState('');
  const [shot2Camera, setShot2Camera] = useState('');
  const [shot2Action, setShot2Action] = useState('');
  const [shot2Dialogue, setShot2Dialogue] = useState('');
  const [shot2Sound, setShot2Sound] = useState('');
  const [shot2AudioUrl, setShot2AudioUrl] = useState<string | null>(null);

  // Voice recording state
  const [recordingShot, setRecordingShot] = useState<1 | 2 | null>(null);
  const [recordingInstance, setRecordingInstance] = useState<Audio.Recording | null>(null);
  const [isUploadingVoice, setIsUploadingVoice] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewSceneTitle, setPreviewSceneTitle] = useState<string>('');

  const maxTurns = (room.project_type === 'music_video' || room.duration_mode === '2m') ? 12 : 3;
  const currentTurnIndex = turns.length + 1; // 1 to maxTurns
  const isMyTurn = !room.current_turn_user_id || room.current_turn_user_id === currentUser?.id;
  const lastVideoScreenshot = turns.length > 0 ? turns[turns.length - 1].last_frame_url : null;

  // Clean up audio recording if component unmounts
  React.useEffect(() => {
    return () => {
      if (recordingInstance) {
        recordingInstance.stopAndUnloadAsync().catch(() => {});
      }
    };
  }, [recordingInstance]);

  const startVoiceRecording = async (shotNum: 1 | 2) => {
    try {
      const permission = await Audio.requestPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Microphone Access Needed', 'Please allow microphone access to record character dialogue.');
        return;
      }

      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });

      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );

      setRecordingInstance(recording);
      setRecordingShot(shotNum);
    } catch (err: any) {
      console.warn('Voice recording start error:', err);
      Alert.alert('Recording Error', err?.message || 'Failed to start voice recording.');
    }
  };

  const stopVoiceRecording = async (shotNum: 1 | 2) => {
    if (!recordingInstance) return;
    try {
      setIsUploadingVoice(true);
      await recordingInstance.stopAndUnloadAsync();
      const localUri = recordingInstance.getURI();
      setRecordingInstance(null);
      setRecordingShot(null);

      if (localUri) {
        const uploadedUrl = await uploadVoiceAudio(room.id, localUri, shotNum);
        if (shotNum === 1) {
          setShot1AudioUrl(uploadedUrl);
          setShot1Dialogue('[Voice Audio Attached]');
        } else {
          setShot2AudioUrl(uploadedUrl);
          setShot2Dialogue('[Voice Audio Attached]');
        }
      }
    } catch (err: any) {
      console.warn('Voice recording stop error:', err);
      Alert.alert('Audio Upload Error', 'Failed to save voice recording.');
    } finally {
      setIsUploadingVoice(false);
    }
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

  const handleFillExampleHints = () => {
    setShot1Subject('Character 1.');
    setShot1Camera('Close-up on Character 1, facing camera.');
    setShot1Action('Character 1 speaks urgently, gesturing with their hands.');
    if (!shot1AudioUrl) {
      setShot1Dialogue('Character 1 says: "If we don\'t cross the perimeter tonight, none of us are making it back to the city."');
    }
    setShot1Sound('Footsteps on wet pavement, distant sirens.');

    setShot2Subject('Character 2.');
    setShot2Camera('Hard cut to a tight medium reaction shot of Character 2 under flickering streetlights.');
    setShot2Action('Character 2 listens silently, brow furrowed in disbelief, shaking their head slightly. Mouth closed, completely silent, no lip movement.');
    if (!shot2AudioUrl) {
      setShot2Dialogue('Audio: Character 1\'s voice continues off-screen finishing the sentence: "...and that\'s a promise." Sound of distant sirens rises.');
    }
    setShot2Sound('Sound of distant sirens rises.');
  };

  const format10sPrompt = () => {
    const s1Subject = shot1Subject.trim() || 'Character 1.';
    const s1Camera = shot1Camera.trim() || 'Close-up on Character 1, facing camera.';
    const s1Action = shot1Action.trim() || 'Character 1 speaks urgently, gesturing with their hands.';
    const s1Dialogue = shot1AudioUrl
      ? 'Character 1 speaks urgently with attached reference voice audio.'
      : (shot1Dialogue.trim() || 'Character 1 says: "If we don\'t cross the perimeter tonight, none of us are making it back to the city."');
    const s1Sound = shot1Sound.trim() || 'Footsteps on wet pavement, distant sirens.';

    const s2Subject = shot2Subject.trim() || 'Character 2.';
    const s2Camera = shot2Camera.trim() || 'Hard cut to a tight medium reaction shot of Character 2 under flickering streetlights.';
    const s2Action = shot2Action.trim() || 'Character 2 listens silently, brow furrowed in disbelief, shaking their head slightly. Mouth closed, completely silent, no lip movement.';
    const s2Dialogue = shot2AudioUrl
      ? 'Character 2 listens while attached reference voice audio continues off-screen.'
      : (shot2Dialogue.trim() || 'Audio: Character 1\'s voice continues off-screen finishing the sentence: "...and that\'s a promise." Sound of distant sirens rises.');
    const s2Sound = shot2Sound.trim() || 'Sound of distant sirens rises.';

    return `[Shot 1: 00:00.000 - 00:05.000]
Subject: ${s1Subject}
Camera: ${s1Camera}
Action: ${s1Action}
Dialogue: ${s1Dialogue}
Sound: ${s1Sound}

[Shot 2: 00:05.000 - 00:10.000]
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

      const s1Subject = shot1Subject.trim() || 'Character 1.';
      const s1Camera = shot1Camera.trim() || 'Close-up on Character 1, facing camera.';
      const s1Action = shot1Action.trim() || 'Character 1 speaks urgently, gesturing with their hands.';
      const s1Dialogue = shot1AudioUrl
        ? '[Voice Audio Attached]'
        : (shot1Dialogue.trim() || 'Character 1 says: "If we don\'t cross the perimeter tonight, none of us are making it back to the city."');
      const s1Sound = shot1Sound.trim() || 'Footsteps on wet pavement, distant sirens.';

      const s2Subject = shot2Subject.trim() || 'Character 2.';
      const s2Camera = shot2Camera.trim() || 'Hard cut to a tight medium reaction shot of Character 2 under flickering streetlights.';
      const s2Action = shot2Action.trim() || 'Character 2 listens silently, brow furrowed in disbelief, shaking their head slightly. Mouth closed, completely silent, no lip movement.';
      const s2Dialogue = shot2AudioUrl
        ? '[Voice Audio Attached]'
        : (shot2Dialogue.trim() || 'Audio: Character 1\'s voice continues off-screen finishing the sentence: "...and that\'s a promise." Sound of distant sirens rises.');
      const s2Sound = shot2Sound.trim() || 'Sound of distant sirens rises.';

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
      finalPrompt = sceneText.trim();
    }

    const ok = await submitTurn(finalPrompt, shotData);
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

      if (currentTurnIndex >= maxTurns) {
        onGenerationStarted();
      }
    }
  };

  const handleSwapCharacter = async (characterSlot: 'A' | 'B') => {
    try {
      setIsSwappingChar(true);
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets[0]?.uri) {
        const localUri = result.assets[0].uri;
        const uploadedUrl = await uploadReferenceImage(
          room.id,
          localUri,
          characterSlot === 'A' ? 10 : 20
        );

        if (characterSlot === 'A') {
          setCharA(uploadedUrl);
          await supabase.from('story_rooms').update({ character_a_url: uploadedUrl }).eq('id', room.id);
        } else {
          setCharB(uploadedUrl);
          await supabase.from('story_rooms').update({ character_b_url: uploadedUrl }).eq('id', room.id);
        }

        Alert.alert(
          'Character Updated',
          `Character ${characterSlot} has been swapped for upcoming scenes while maintaining story continuity!`
        );
      }
    } catch (err) {
      console.warn('Swap character error:', err);
    } finally {
      setIsSwappingChar(false);
    }
  };

  // Genre specific prompt inspirations
  const getPromptInspiration = () => {
    switch (room.genre) {
      case '80s Synthwave':
        return 'Describe Character A and Character B driving through neon highways or singing into a retro microphone...';
      case 'Cyberpunk':
        return 'Describe a towering neon holographic megacity, dark rain, or high-tech espionage...';
      case 'Orchestral Fantasy':
        return 'Describe ancient stone ruins, sweeping mountain vistas, or an impending duel...';
      case 'Lo-Fi Anime':
        return 'Describe a peaceful sunlit bedroom, train ride through Tokyo, or coffee shop reflections...';
      case 'Film Noir':
        return 'Describe trench coats, venetian blind shadows, a mysterious phone call, or smoky bar...';
      default:
        return 'Describe the characters, visual mood, and the dramatic turning point...';
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={20} color="#FFF" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {room.title}
          </Text>
          <Text style={styles.headerSub}>
            Scene {Math.min(maxTurns, currentTurnIndex)} of {maxTurns} • {room.genre}
          </Text>
        </View>
        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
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

        {/* Character Continuity & Swap Strip */}
        <View style={styles.characterContinuityCard}>
          <View style={styles.characterContinuityHeader}>
            <View style={styles.charHeaderLeft}>
              <UserCheck size={16} color="#EC4899" />
              <Text style={styles.charSectionTitle}>Visual Character References</Text>
            </View>
            {turns.length >= 1 && (
              <View style={styles.swapNoticeBadge}>
                <Text style={styles.swapNoticeText}>Swap Allowed</Text>
              </View>
            )}
          </View>

          <View style={styles.charactersRow}>
            {/* Character A */}
            <View style={styles.charBox}>
              <Image
                source={{
                  uri:
                    charA ||
                    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=600&auto=format&fit=crop&q=80',
                }}
                style={styles.charImage}
              />
              <View style={styles.charBadge}>
                <Text style={styles.charBadgeText}>Character 1 (Image 1)</Text>
              </View>
              {turns.length >= 1 && (
                <TouchableOpacity
                  style={styles.swapBtn}
                  onPress={() => handleSwapCharacter('A')}
                  activeOpacity={0.8}
                  disabled={isSwappingChar}
                >
                  <RefreshCw size={11} color="#FFF" />
                  <Text style={styles.swapBtnText}>Replace</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Character 2 */}
            <View style={styles.charBox}>
              <Image
                source={{
                  uri:
                    charB ||
                    'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=600&auto=format&fit=crop&q=80',
                }}
                style={styles.charImage}
              />
              <View style={styles.charBadge}>
                <Text style={styles.charBadgeText}>Character 2 (Image 2)</Text>
              </View>
              {turns.length >= 1 && (
                <TouchableOpacity
                  style={styles.swapBtn}
                  onPress={() => handleSwapCharacter('B')}
                  activeOpacity={0.8}
                  disabled={isSwappingChar}
                >
                  <RefreshCw size={11} color="#FFF" />
                  <Text style={styles.swapBtnText}>Replace</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Previous Video Screenshot Context */}
            {lastVideoScreenshot && (
              <View style={styles.charBox}>
                <Image source={{ uri: lastVideoScreenshot }} style={styles.charImage} />
                <View style={[styles.charBadge, { backgroundColor: '#8B5CF6' }]}>
                  <Text style={styles.charBadgeText}>Last Video Frame</Text>
                </View>
              </View>
            )}
          </View>

          {/* Character descriptions for prompting continuity */}
          {(room.character_a_desc || room.character_b_desc) && (
            <View style={styles.charDescContainer}>
              {room.character_a_desc ? (
                <Text style={styles.charDescLine} numberOfLines={1}>
                  <Text style={styles.charDescBold}>Character 1: </Text>
                  {room.character_a_desc}
                </Text>
              ) : null}
              {room.character_b_desc ? (
                <Text style={styles.charDescLine} numberOfLines={1}>
                  <Text style={styles.charDescBold}>Character 2: </Text>
                  {room.character_b_desc}
                </Text>
              ) : null}
            </View>
          )}
        </View>

        {/* 10-Second Audio Segment Context Banner */}
        <View style={styles.segmentBanner}>
          <Scissors size={14} color="#06B6D4" />
          <Text style={styles.segmentBannerText}>
            Scored to 10s Segment {Math.min(maxTurns, currentTurnIndex)} ({(Math.min(maxTurns, currentTurnIndex) - 1) * 10}s - {Math.min(maxTurns, currentTurnIndex) * 10}s)
          </Text>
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
                  Action! It's your turn to direct
                </Text>
                <Text style={styles.calloutSub}>
                  {room.project_type === 'music_video'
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

        {/* Previous Scenes Storyboard History */}
        {turns.length > 0 && (
          <View style={styles.scriptHistorySection}>
            <Text style={styles.historyHeading}>SCREENPLAY SO FAR</Text>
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

                    {hasVideo && (
                      <TouchableOpacity
                        style={styles.playSceneBtn}
                        activeOpacity={0.8}
                        onPress={() => {
                          const sceneAudio = turn.audio_segment_url || turn.shot_1_audio_url || room.final_song_url || null;
                          setPreviewVideoUrl(turn.clip_video_url || null);
                          setPreviewAudioUrl(sceneAudio);
                          setPreviewSceneTitle(`Scene ${index + 1} (10s Cut)`);
                        }}
                      >
                        <Play size={11} color="#FFF" fill="#FFF" />
                        <Text style={styles.playSceneBtnText}>Play (10s)</Text>
                      </TouchableOpacity>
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
                          const sceneAudio = turn.audio_segment_url || turn.shot_1_audio_url || room.final_song_url || null;
                          setPreviewVideoUrl(turn.clip_video_url);
                          setPreviewAudioUrl(sceneAudio);
                          setPreviewSceneTitle(`Scene ${index + 1} (10s Cut)`);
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

        {/* Writer's Studio Input Box */}
        <View style={styles.editorCard}>
          <View style={styles.editorHeader}>
            <Sparkles size={16} color="#8B5CF6" />
            <Text style={styles.editorHeading}>
              {room.project_type === 'music_video'
                ? `Write Scene ${Math.min(maxTurns, currentTurnIndex)}`
                : `Direct Scene ${Math.min(maxTurns, currentTurnIndex)} (2 Shots • 10s)`}
            </Text>
          </View>

          {room.project_type !== 'music_video' ? (
            <>
              {/* Normal Scene 2-Shot Studio Header Actions */}
              <View style={styles.directorActionRow}>
                <TouchableOpacity
                  style={styles.quickPresetBtn}
                  onPress={handleFillExampleHints}
                  activeOpacity={0.8}
                >
                  <Sparkles size={12} color="#F59E0B" />
                  <Text style={styles.quickPresetBtnText}>Fill Example Script</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.previewToggleBtn}
                  onPress={() => setShowPromptPreview(!showPromptPreview)}
                  activeOpacity={0.8}
                >
                  {showPromptPreview ? (
                    <EyeOff size={12} color={THEME.colors.primaryLight} />
                  ) : (
                    <Eye size={12} color={THEME.colors.primaryLight} />
                  )}
                  <Text style={styles.previewToggleBtnText}>
                    {showPromptPreview ? 'Hide Prompt' : 'Preview 10s Prompt'}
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
              {/* SHOT 1: 00:00.000 - 00:05.000 */}
              {/* ========================================================= */}
              <View style={styles.shotCard}>
                <View style={styles.shotTitleRow}>
                  <View style={styles.shotPill}>
                    <Text style={styles.shotPillText}>SHOT 1</Text>
                  </View>
                  <Text style={styles.shotTimestamp}>00:00.000 - 00:05.000 (5s)</Text>
                </View>

                {/* 1. Subject */}
                <Text style={styles.fieldLabel}>Subject</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Character 1."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot1Subject}
                  onChangeText={setShot1Subject}
                />

                {/* 2. Camera */}
                <Text style={styles.fieldLabel}>Camera</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Close-up on Character 1, facing camera."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot1Camera}
                  onChangeText={setShot1Camera}
                />

                {/* 3. Action */}
                <Text style={styles.fieldLabel}>Action</Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder="Character 1 speaks urgently, gesturing with their hands."
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot1Action}
                  onChangeText={setShot1Action}
                />

                {/* 4. Dialogue (with Voice Mic Upload) */}
                <View style={styles.fieldLabelRow}>
                  <Text style={styles.fieldLabel}>Dialogue</Text>
                  {recordingShot === 1 ? (
                    <TouchableOpacity
                      style={styles.micRecordingBtn}
                      onPress={() => stopVoiceRecording(1)}
                      activeOpacity={0.8}
                      disabled={isUploadingVoice}
                    >
                      {isUploadingVoice ? (
                        <ActivityIndicator size="small" color="#FFF" />
                      ) : (
                        <>
                          <Square size={12} color="#FFF" fill="#FFF" />
                          <Text style={styles.micRecordingBtnText}>Stop Recording</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={styles.micBtn}
                      onPress={() => startVoiceRecording(1)}
                      activeOpacity={0.8}
                    >
                      <Mic size={12} color="#8B5CF6" />
                      <Text style={styles.micBtnText}>Record Voice</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {shot1AudioUrl && (
                  <View style={styles.voiceAttachedBanner}>
                    <View style={styles.voiceAttachedLeft}>
                      <Volume2 size={13} color="#10B981" />
                      <Text style={styles.voiceAttachedText}>🎙️ Voice Uploaded (Text disabled)</Text>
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
                    Boolean(shot1AudioUrl) && styles.fieldInputDisabled,
                  ]}
                  placeholder={'Character 1 says: "If we don\'t cross the perimeter tonight, none of us are making it back to the city."'}
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  editable={!shot1AudioUrl}
                  value={shot1Dialogue}
                  onChangeText={setShot1Dialogue}
                />

                {/* 5. Sound */}
                <Text style={styles.fieldLabel}>Sound</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Footsteps on wet pavement, distant sirens."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot1Sound}
                  onChangeText={setShot1Sound}
                />
              </View>

              {/* ========================================================= */}
              {/* SHOT 2: 00:05.000 - 00:10.000 */}
              {/* ========================================================= */}
              <View style={[styles.shotCard, { marginTop: 16 }]}>
                <View style={styles.shotTitleRow}>
                  <View style={[styles.shotPill, { backgroundColor: 'rgba(6, 182, 212, 0.2)' }]}>
                    <Text style={[styles.shotPillText, { color: '#22D3EE' }]}>SHOT 2</Text>
                  </View>
                  <Text style={styles.shotTimestamp}>00:05.000 - 00:10.000 (5s)</Text>
                </View>

                {/* 1. Subject */}
                <Text style={styles.fieldLabel}>Subject</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Character 2."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot2Subject}
                  onChangeText={setShot2Subject}
                />

                {/* 2. Camera */}
                <Text style={styles.fieldLabel}>Camera</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Hard cut to a tight medium reaction shot of Character 2 under flickering streetlights."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot2Camera}
                  onChangeText={setShot2Camera}
                />

                {/* 3. Action */}
                <Text style={styles.fieldLabel}>Action</Text>
                <TextInput
                  style={[styles.fieldInput, styles.fieldInputMulti]}
                  placeholder="Character 2 listens silently, brow furrowed in disbelief, shaking their head slightly. Mouth closed, completely silent, no lip movement."
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  value={shot2Action}
                  onChangeText={setShot2Action}
                />

                {/* 4. Dialogue (with Voice Mic Upload) */}
                <View style={styles.fieldLabelRow}>
                  <Text style={styles.fieldLabel}>Dialogue</Text>
                  {recordingShot === 2 ? (
                    <TouchableOpacity
                      style={styles.micRecordingBtn}
                      onPress={() => stopVoiceRecording(2)}
                      activeOpacity={0.8}
                      disabled={isUploadingVoice}
                    >
                      {isUploadingVoice ? (
                        <ActivityIndicator size="small" color="#FFF" />
                      ) : (
                        <>
                          <Square size={12} color="#FFF" fill="#FFF" />
                          <Text style={styles.micRecordingBtnText}>Stop Recording</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={styles.micBtn}
                      onPress={() => startVoiceRecording(2)}
                      activeOpacity={0.8}
                    >
                      <Mic size={12} color="#8B5CF6" />
                      <Text style={styles.micBtnText}>Record Voice</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {shot2AudioUrl && (
                  <View style={styles.voiceAttachedBanner}>
                    <View style={styles.voiceAttachedLeft}>
                      <Volume2 size={13} color="#10B981" />
                      <Text style={styles.voiceAttachedText}>🎙️ Voice Uploaded (Text disabled)</Text>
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
                    Boolean(shot2AudioUrl) && styles.fieldInputDisabled,
                  ]}
                  placeholder={'Audio: Character 1\'s voice continues off-screen finishing the sentence: "...and that\'s a promise." Sound of distant sirens rises.'}
                  placeholderTextColor={THEME.colors.textDim}
                  multiline
                  numberOfLines={2}
                  editable={!shot2AudioUrl}
                  value={shot2Dialogue}
                  onChangeText={setShot2Dialogue}
                />

                {/* 5. Sound */}
                <Text style={styles.fieldLabel}>Sound</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Sound of distant sirens rises."
                  placeholderTextColor={THEME.colors.textDim}
                  value={shot2Sound}
                  onChangeText={setShot2Sound}
                />
              </View>
            </>
          ) : (
            <>
              {/* Music Video Freeform Prompt / Lyrics Studio */}
              <Text style={styles.inspirationText}>
                💡 Tip: {getPromptInspiration()}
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
                    ? (room.project_type === 'music_video' ? 'Render 2m Music Video' : 'Render 30s Master Film')
                    : 'Submit Scene & Pass Relay'}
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
          audioUrl={previewAudioUrl}
          title={previewSceneTitle}
          onClose={() => {
            setPreviewVideoUrl(null);
            setPreviewAudioUrl(null);
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
};

// ==============================================================================
// 10-Second Scene Video Player Modal Component (With Synchronized Audio)
// ==============================================================================
const ScenePreviewModal: React.FC<{
  videoUrl: string;
  audioUrl?: string | null;
  title: string;
  onClose: () => void;
}> = ({ videoUrl, audioUrl, title, onClose }) => {
  const [soundInstance, setSoundInstance] = useState<Audio.Sound | null>(null);

  const player = useVideoPlayer(videoUrl, (p) => {
    p.loop = true;
    p.muted = false;
    p.play();
  });

  // Load and play synchronized 10s soundtrack segment
  React.useEffect(() => {
    let sound: Audio.Sound | null = null;

    const playAudioSegment = async () => {
      if (!audioUrl) return;
      try {
        await Audio.setAudioModeAsync({
          playsInSilentModeIOS: true,
        });
        const { sound: s } = await Audio.Sound.createAsync(
          { uri: audioUrl },
          { shouldPlay: true, isLooping: true, volume: 1.0 }
        );
        sound = s;
        setSoundInstance(s);
      } catch (err) {
        console.warn('Preview audio segment load error:', err);
      }
    };

    playAudioSegment();

    return () => {
      if (sound) {
        sound.stopAsync().catch(() => {});
        sound.unloadAsync().catch(() => {});
      }
    };
  }, [audioUrl]);

  return (
    <Modal visible={true} transparent animationType="fade" onRequestClose={onClose}>
      <View style={previewStyles.overlay}>
        <View style={previewStyles.modalCard}>
          <View style={previewStyles.modalHeader}>
            <View style={previewStyles.badgePill}>
              <Play size={12} color="#8B5CF6" fill="#8B5CF6" />
              <Text style={previewStyles.badgeText}>10-SECOND SCENE CUT</Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                if (soundInstance) {
                  soundInstance.stopAsync().catch(() => {});
                  soundInstance.unloadAsync().catch(() => {});
                }
                onClose();
              }}
              style={previewStyles.closeBtn}
              activeOpacity={0.8}
            >
              <X size={20} color="#FFF" />
            </TouchableOpacity>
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

          <TouchableOpacity
            style={previewStyles.dismissBtn}
            onPress={() => {
              if (soundInstance) {
                soundInstance.stopAsync().catch(() => {});
                soundInstance.unloadAsync().catch(() => {});
              }
              onClose();
            }}
            activeOpacity={0.8}
          >
            <Text style={previewStyles.dismissBtnText}>Close Preview</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const previewStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    gap: 6,
  },
  badgeText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  closeBtn: {
    padding: 6,
  },
  modalTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 12,
  },
  videoContainer: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: THEME.radius.lg,
    overflow: 'hidden',
    backgroundColor: '#000',
    marginBottom: 14,
  },
  video: {
    width: '100%',
    height: '100%',
  },
  dismissBtn: {
    backgroundColor: THEME.colors.surfaceSubtle,
    paddingVertical: 12,
    borderRadius: THEME.radius.md,
    alignItems: 'center',
  },
  dismissBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    padding: 20,
    paddingBottom: 40,
  },
  trackerRow: {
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
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  characterContinuityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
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
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  charBox: {
    flex: 1,
    marginHorizontal: 3,
    position: 'relative',
    borderRadius: THEME.radius.md,
    overflow: 'hidden',
    height: 86,
    borderWidth: 1,
    borderColor: THEME.colors.border,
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
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingVertical: 2,
    alignItems: 'center',
  },
  charBadgeText: {
    color: '#FFF',
    fontSize: 8,
    fontWeight: '800',
  },
  swapBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.8)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
    paddingHorizontal: 5,
    borderRadius: 4,
    borderWidth: 0.5,
    borderColor: '#EC4899',
  },
  swapBtnText: {
    color: '#FFF',
    fontSize: 8,
    fontWeight: '700',
    marginLeft: 2,
  },
  charDescContainer: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    gap: 4,
  },
  charDescLine: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 15,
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
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: THEME.radius.lg,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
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
    marginBottom: 16,
  },
  historyHeading: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 8,
  },
  scriptCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.md,
    padding: 12,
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
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 18,
    borderWidth: 1,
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
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.sm,
    gap: 5,
  },
  previewToggleBtnText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '600',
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
    ...StyleSheet.absoluteFillObject,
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
});
