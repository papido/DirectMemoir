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
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { CreditBadge } from '../components/CreditBadge';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
import { supabase, uploadReferenceImage } from '../services/supabase';
import { StoryRoom } from '../types';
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

  const currentTurnIndex = turns.length + 1; // 1, 2, or 3
  const isMyTurn = !room.current_turn_user_id || room.current_turn_user_id === currentUser?.id;
  const lastVideoScreenshot = turns.length > 0 ? turns[turns.length - 1].last_frame_url : null;

  const handleSubmit = async () => {
    if (!sceneText.trim()) return;
    const ok = await submitTurn(sceneText.trim());
    if (ok) {
      setSceneText('');
      if (currentTurnIndex >= 3) {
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
            Scene {Math.min(3, currentTurnIndex)} of 3 • {room.genre}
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
          {[1, 2, 3].map((step) => {
            const isFinished = turns.length >= step;
            const isCurrent = currentTurnIndex === step;

            return (
              <View key={step} style={styles.trackerStep}>
                <View
                  style={[
                    styles.trackerDot,
                    isFinished && styles.trackerDotFinished,
                    isCurrent && styles.trackerDotCurrent,
                  ]}
                >
                  {isFinished ? (
                    <CheckCircle size={14} color="#FFF" />
                  ) : (
                    <Text style={styles.trackerStepNumber}>{step}</Text>
                  )}
                </View>
                <Text style={styles.trackerStepLabel}>
                  {step === 1 ? 'Scene 1' : step === 2 ? 'Scene 2' : 'Final Cut'}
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
                <Text style={styles.charBadgeText}>Image 1: Character A</Text>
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

            {/* Character B */}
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
                <Text style={styles.charBadgeText}>Image 2: Character B</Text>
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
        </View>

        {/* 10-Second Audio Segment Context Banner */}
        <View style={styles.segmentBanner}>
          <Scissors size={14} color="#06B6D4" />
          <Text style={styles.segmentBannerText}>
            Scored to 10s Segment {Math.min(3, currentTurnIndex)} ({(Math.min(3, currentTurnIndex) - 1) * 10}s - {Math.min(3, currentTurnIndex) * 10}s)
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
                  Write the script for Scene {currentTurnIndex} (10 seconds)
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
            {turns.map((turn, index) => (
              <View key={turn.id} style={styles.scriptCard}>
                <View style={styles.scriptHeader}>
                  <Text style={styles.scriptSceneNumber}>SCENE {index + 1} (10s)</Text>
                  <Text style={styles.scriptAuthor}>
                    By @{turn.author_profile?.username || 'Writer'}
                  </Text>
                </View>
                <Text style={styles.scriptBody}>{turn.scene_text}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Writer's Studio Input Box */}
        <View style={styles.editorCard}>
          <View style={styles.editorHeader}>
            <Sparkles size={16} color="#8B5CF6" />
            <Text style={styles.editorHeading}>
              Write Scene {Math.min(3, currentTurnIndex)}
            </Text>
          </View>

          <Text style={styles.inspirationText}>
            💡 Tip: {getPromptInspiration()}
          </Text>

          <TextInput
            style={styles.textArea}
            placeholder="Describe Character A and Character B's actions, lighting, camera angles, and emotions..."
            placeholderTextColor={THEME.colors.textDim}
            multiline
            numberOfLines={5}
            textAlignVertical="top"
            value={sceneText}
            onChangeText={setSceneText}
          />

          <TouchableOpacity
            style={[styles.submitBtn, !sceneText.trim() && styles.disabledSubmitBtn]}
            onPress={handleSubmit}
            disabled={!sceneText.trim() || isLoading}
            activeOpacity={0.8}
          >
            {isLoading ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Send size={18} color="#FFF" style={{ marginRight: 8 }} />
                <Text style={styles.submitBtnText}>
                  {currentTurnIndex >= 3 ? 'Render Master Film cut' : 'Pass Film Relay'}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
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
});
