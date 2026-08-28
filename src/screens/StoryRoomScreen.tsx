// StoryRoomScreen: Collaborative Turn-Based Scene Writing Studio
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
} from 'react-native';
import { ArrowLeft, Send, Sparkles, Clock, CheckCircle, Film, Edit3 } from 'lucide-react-native';
import { CreditBadge } from '../components/CreditBadge';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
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

  const currentTurnIndex = turns.length + 1; // 1, 2, or 3
  const isMyTurn = !room.current_turn_user_id || room.current_turn_user_id === currentUser?.id;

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

  // Genre specific prompt inspirations
  const getPromptInspiration = () => {
    switch (room.genre) {
      case '80s Synthwave':
        return 'Describe a glowing highway, chrome sports car, or synth-lit downtown alley...';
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
            placeholder="Type cinematic actions, camera lighting, dialogue or emotional mood..."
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
                <Send size={16} color="#FFF" style={{ marginRight: 8 }} />
                <Text style={styles.submitBtnText}>
                  {currentTurnIndex >= 3
                    ? 'Submit Final Scene & Render Movie 🍿'
                    : 'Pass Relay to Next Friend →'}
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
    marginTop: 2,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  trackerRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 20,
  },
  trackerStep: {
    alignItems: 'center',
  },
  trackerDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.colors.surfaceHighlight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
  },
  trackerDotFinished: {
    backgroundColor: '#10B981',
    borderColor: '#10B981',
  },
  trackerDotCurrent: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primaryLight,
  },
  trackerStepNumber: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  trackerStepLabel: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: '600',
  },
  calloutBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: THEME.radius.md,
    marginBottom: 18,
    borderWidth: 1,
  },
  myTurnBanner: {
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  waitingBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  calloutTextCol: {
    marginLeft: 10,
    flex: 1,
  },
  calloutTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  calloutSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  scriptHistorySection: {
    marginBottom: 20,
  },
  historyHeading: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 10,
  },
  scriptCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: THEME.colors.primary,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  scriptHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  scriptSceneNumber: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '800',
  },
  scriptAuthor: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: '600',
  },
  scriptBody: {
    color: '#FFF',
    fontSize: 14,
    lineHeight: 20,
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
    fontSize: 16,
    fontWeight: '700',
    marginLeft: 6,
  },
  inspirationText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginBottom: 12,
    fontStyle: 'italic',
  },
  textArea: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 14,
    color: '#FFF',
    fontSize: 14,
    minHeight: 120,
    marginBottom: 16,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    paddingVertical: 14,
  },
  disabledSubmitBtn: {
    opacity: 0.5,
  },
  submitBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
