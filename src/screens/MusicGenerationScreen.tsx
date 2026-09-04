// MusicGenerationScreen: Pre-Video Suno v5.5 Audio Studio, Candidate Audition & 10s Segment Slicing
import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Switch,
  Alert,
} from 'react-native';
import {
  ArrowLeft,
  Music,
  Sparkles,
  Zap,
  Sliders,
  Disc,
  Play,
  Send,
  Layers,
  Clock,
  Mic,
  Scissors,
  Lock,
  Users,
} from 'lucide-react-native';
import { CreditBadge } from '../components/CreditBadge';
import { MultiTrackMixer } from '../components/MultiTrackMixer';
import { CandidateTrackSelector } from '../components/CandidateTrackSelector';
import { useTrackStore } from '../stores/trackStore';
import { useRoomStore } from '../stores/roomStore';
import { DurationMode, VocalistType } from '../types';
import { THEME } from '../constants/theme';

interface MusicGenerationScreenProps {
  onBack: () => void;
  onTrackReady: (trackId: string, audioUrl: string) => void;
}

export const MusicGenerationScreen: React.FC<MusicGenerationScreenProps> = ({
  onBack,
  onTrackReady,
}) => {
  const roomMembers = useRoomStore((s) => s.members);
  const activeRoom = useRoomStore((s) => s.activeRoom);

  const initialFriends = roomMembers.length > 1 ? roomMembers.length - 1 : 1;
  const [friendsCount, setFriendsCount] = useState<number>(initialFriends);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('80s Synthwave neon cyber drive with vocoder synth vocals');
  const [lyrics, setLyrics] = useState('');
  const [makeInstrumental, setMakeInstrumental] = useState(false);
  const [durationMode, setDurationMode] = useState<DurationMode>(initialFriends > 2 ? '2m' : '30s');
  const [vocalistType, setVocalistType] = useState<VocalistType>('duet');
  const [selectedTags, setSelectedTags] = useState<string[]>(['80s Synthwave', 'Electronic']);

  const is30sBlocked = friendsCount > 2 || roomMembers.length > 3;

  const handleSelectFriendsCount = (count: number) => {
    setFriendsCount(count);
    if (count > 2) {
      setDurationMode('2m');
    }
  };

  const {
    currentTrack,
    audioSegments,
    generateSunoTrack,
    selectCandidateTrack,
    isLoading,
  } = useTrackStore();

  const availableTags = [
    '80s Synthwave',
    'Cyberpunk',
    'Orchestral Fantasy',
    'Lo-Fi Anime',
    'Film Noir',
    'Trap Beat',
    'Cinematic',
    'Electronic',
    'Vocoder Vocals',
    'Guitar Solo',
    '120 BPM',
    'D Minor',
  ];

  const toggleTag = (tag: string) => {
    if (selectedTags.includes(tag)) {
      setSelectedTags(selectedTags.filter((t) => t !== tag));
    } else {
      setSelectedTags([...selectedTags, tag]);
    }
  };

  const handleGenerate = async () => {
    if (!prompt.trim()) return;
    if (is30sBlocked && durationMode === '30s') {
      Alert.alert(
        '30-Second Generation Blocked',
        `You have invited ${friendsCount} friends (${friendsCount + 1} directors total).\n\n30-second songs only produce 3 scenes (10s each). Because you have more than 2 friends participating, 2-Minute mode (12 scenes) is required so every participant directs a scene.`
      );
      setDurationMode('2m');
      return;
    }
    await generateSunoTrack(
      prompt.trim(),
      title.trim() || 'CineRelay Anthem',
      selectedTags,
      lyrics.trim(),
      makeInstrumental,
      durationMode,
      vocalistType,
      friendsCount,
      activeRoom?.id
    );
  };

  const handleSelectCandidate = async (index: number) => {
    if (currentTrack) {
      await selectCandidateTrack(currentTrack.id, index);
    }
  };

  const handleProceed = () => {
    if (currentTrack) {
      const audioUrl = currentTrack.full_audio_path || currentTrack.instrumental_path || '';
      onTrackReady(currentTrack.id, audioUrl);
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
          <Text style={styles.headerTitle}>Suno v5.5 Audio Studio</Text>
          <Text style={styles.headerSub}>
            {durationMode === '30s' ? '30s Film (3 Clips)' : '2m Film (12 Clips)'} • {vocalistType}
          </Text>
        </View>
        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Banner */}
        <View style={styles.bannerCard}>
          <View style={styles.badgeRow}>
            <View style={styles.engineBadge}>
              <Music size={12} color="#F59E0B" />
              <Text style={styles.engineBadgeText}>Apiframe Suno + MiniMax M3 (fal.ai) Fallback</Text>
            </View>
          </View>
          <Text style={styles.bannerTitle}>Compose Multi-Track Soundtrack</Text>
          <Text style={styles.bannerDesc}>
            Generate high-fidelity audio via Apiframe Suno (with fal.ai MiniMax M3 fallback), preview 2 candidate tracks, and slice into 10-second segments for continuous visual video scenes.
          </Text>
        </View>

        {/* STEP 1: Awaiting Generation */}
        {currentTrack?.status === 'generating' && (
          <View style={styles.generatingCard}>
            <ActivityIndicator size="large" color="#F59E0B" style={{ marginBottom: 12 }} />
            <Text style={styles.generatingTitle}>Composing AI Audio Tracks...</Text>
            <Text style={styles.generatingSub}>
              Awaiting Apiframe / fal.ai MiniMax M3 music generation. Generating 2 candidate variations for your review.
            </Text>
          </View>
        )}

        {/* STEP 2: Candidate Track Audition & Selection */}
        {currentTrack?.status === 'selection_pending' && currentTrack.candidate_tracks && (
          <CandidateTrackSelector
            candidates={currentTrack.candidate_tracks}
            onSelectTrack={handleSelectCandidate}
            isLoading={isLoading}
          />
        )}

        {/* STEP 3: Track Ready - Display Multi-Track Mixer & 10s Segments List */}
        {currentTrack?.status === 'ready' && (
          <View>
            <MultiTrackMixer track={currentTrack} onProceedToVideo={handleProceed} />

            {/* Audio Segments Slice Breakdown */}
            <View style={styles.segmentsCard}>
              <View style={styles.segmentsHeader}>
                <Scissors size={16} color="#06B6D4" />
                <Text style={styles.segmentsTitle}>
                  FFmpeg 10-Second Audio Segments ({audioSegments.length || (durationMode === '2m' ? 12 : 3)})
                </Text>
              </View>
              <Text style={styles.segmentsDesc}>
                Each segment will be scored to one scene in the video generation pipeline:
              </Text>
              <View style={styles.segmentsGrid}>
                {(audioSegments.length > 0
                  ? audioSegments
                  : Array.from({ length: durationMode === '2m' ? 12 : 3 })
                ).map((seg: any, idx: number) => (
                  <View key={idx} style={styles.segmentPill}>
                    <Text style={styles.segmentPillNum}>Clip {idx + 1}</Text>
                    <Text style={styles.segmentPillTime}>
                      {idx * 10}s - {(idx + 1) * 10}s
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        )}

        {/* Initial Form (if no track active) */}
        {!currentTrack && (
          <View style={styles.formCard}>
            <Text style={styles.inputLabel}>Track Title</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Neon Horizon 2084"
              placeholderTextColor={THEME.colors.textDim}
              value={title}
              onChangeText={setTitle}
            />

            {/* Friends / Crew Directorship Selector */}
            <Text style={styles.inputLabel}>Directing Crew (Friends Invited)</Text>
            <View style={styles.toggleRow}>
              {[
                { count: 1, label: 'Solo / 1 Friend' },
                { count: 2, label: '2 Friends' },
                { count: 4, label: '3+ Friends (Ensemble)' },
              ].map((item) => (
                <TouchableOpacity
                  key={item.count}
                  style={[
                    styles.vocalistBtn,
                    friendsCount === item.count && styles.vocalistBtnActive,
                  ]}
                  onPress={() => handleSelectFriendsCount(item.count)}
                  activeOpacity={0.8}
                >
                  <Users size={12} color={friendsCount === item.count ? '#FFF' : THEME.colors.textMuted} />
                  <Text
                    style={[
                      styles.vocalistBtnText,
                      friendsCount === item.count && styles.vocalistBtnTextActive,
                    ]}
                  >
                    {item.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Block Warning Notice if > 2 Friends */}
            {is30sBlocked && (
              <View style={styles.blockedNoticeCard}>
                <Lock size={15} color="#EF4444" />
                <View style={styles.blockedNoticeTextCol}>
                  <Text style={styles.blockedNoticeTitle}>30-Second Suno Mode Blocked</Text>
                  <Text style={styles.blockedNoticeSub}>
                    You have invited {friendsCount} friends ({friendsCount + 1} directors total). 30-second songs only produce 3 scenes. 2-Minute mode (12 scenes) is required.
                  </Text>
                </View>
              </View>
            )}

            {/* Duration Selector: 30s vs 2m */}
            <Text style={styles.inputLabel}>Film & Audio Duration</Text>
            <View style={styles.toggleRow}>
              <TouchableOpacity
                style={[
                  styles.toggleBtn,
                  durationMode === '30s' && styles.toggleBtnActive,
                  is30sBlocked && styles.disabledToggleBtn,
                ]}
                onPress={() => {
                  if (is30sBlocked) {
                    Alert.alert(
                      '30-Second Mode Blocked',
                      `You have invited ${friendsCount} friends (${friendsCount + 1} directors total).\n\n30-second songs only produce 3 scenes (10s each). Because you have more than 2 friends participating, 2-Minute mode (12 scenes) is required so every participant directs a scene.`
                    );
                    return;
                  }
                  setDurationMode('30s');
                }}
                activeOpacity={0.8}
              >
                {is30sBlocked ? (
                  <Lock size={14} color="#EF4444" />
                ) : (
                  <Clock size={14} color={durationMode === '30s' ? '#FFF' : THEME.colors.textMuted} />
                )}
                <Text
                  style={[
                    styles.toggleBtnText,
                    durationMode === '30s' && styles.toggleBtnTextActive,
                    is30sBlocked && { color: '#EF4444' },
                  ]}
                >
                  {is30sBlocked ? '30s (Blocked)' : '30 Seconds (3 Clips)'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.toggleBtn, durationMode === '2m' && styles.toggleBtnActive]}
                onPress={() => setDurationMode('2m')}
                activeOpacity={0.8}
              >
                <Clock size={14} color={durationMode === '2m' ? '#FFF' : THEME.colors.textMuted} />
                <Text style={[styles.toggleBtnText, durationMode === '2m' && styles.toggleBtnTextActive]}>
                  2 Minutes (12 Clips)
                </Text>
              </TouchableOpacity>
            </View>

            {/* Vocalist Type Selector */}
            <Text style={styles.inputLabel}>Vocalist Arrangement</Text>
            <View style={styles.toggleRow}>
              {(['duet', 'male', 'female'] as VocalistType[]).map((vType) => (
                <TouchableOpacity
                  key={vType}
                  style={[styles.vocalistBtn, vocalistType === vType && styles.vocalistBtnActive]}
                  onPress={() => setVocalistType(vType)}
                  activeOpacity={0.8}
                >
                  <Mic size={13} color={vocalistType === vType ? '#FFF' : THEME.colors.textMuted} />
                  <Text style={[styles.vocalistBtnText, vocalistType === vType && styles.vocalistBtnTextActive]}>
                    {vType === 'duet' ? 'Duet' : vType === 'male' ? 'Male Solo' : 'Female Solo'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.inputLabel}>Music & Mood Prompt</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Describe the sonic atmosphere, synth layers, vocal style, and beat energy..."
              placeholderTextColor={THEME.colors.textDim}
              multiline
              numberOfLines={3}
              value={prompt}
              onChangeText={setPrompt}
            />

            <Text style={styles.inputLabel}>Suno v5.5 Style Tags</Text>
            <View style={styles.tagsContainer}>
              {availableTags.map((tag) => {
                const isSelected = selectedTags.includes(tag);
                return (
                  <TouchableOpacity
                    key={tag}
                    style={[styles.tagChip, isSelected && styles.tagChipSelected]}
                    onPress={() => toggleTag(tag)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.tagChipText, isSelected && styles.tagChipTextSelected]}>
                      {tag}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.inputLabel}>Custom Lyrics (Optional)</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Write poetic verse or chorus lines (or leave blank for AI lyrics)..."
              placeholderTextColor={THEME.colors.textDim}
              multiline
              numberOfLines={3}
              value={lyrics}
              onChangeText={setLyrics}
            />

            {/* Instrumental Toggle */}
            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>Pure Instrumental</Text>
                <Text style={styles.switchSub}>Generate beat & melody without vocal stems</Text>
              </View>
              <Switch
                value={makeInstrumental}
                onValueChange={setMakeInstrumental}
                trackColor={{ false: THEME.colors.surfaceHighlight, true: THEME.colors.primary }}
                thumbColor="#FFF"
              />
            </View>

            {/* Generate CTA Button */}
            <TouchableOpacity
              style={[styles.generateBtn, !prompt.trim() && styles.disabledBtn]}
              onPress={handleGenerate}
              disabled={!prompt.trim() || isLoading}
              activeOpacity={0.8}
            >
              {isLoading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <>
                  <Zap size={18} color="#FFF" style={{ marginRight: 8 }} />
                  <Text style={styles.generateBtnText}>Generate 2 Candidate Tracks</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        )}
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
    fontSize: 11,
    fontWeight: '600',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  bannerCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  badgeRow: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  engineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 4,
  },
  engineBadgeText: {
    color: '#F59E0B',
    fontSize: 11,
    fontWeight: '800',
    marginLeft: 4,
  },
  bannerTitle: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 6,
  },
  bannerDesc: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
  generatingCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
    marginBottom: 16,
  },
  generatingTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 6,
  },
  generatingSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  segmentsCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 16,
    marginTop: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  segmentsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  segmentsTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    marginLeft: 6,
  },
  segmentsDesc: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    marginBottom: 12,
  },
  segmentsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  segmentPill: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginRight: 6,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  segmentPillNum: {
    color: '#06B6D4',
    fontSize: 10,
    fontWeight: '800',
  },
  segmentPillTime: {
    color: THEME.colors.textMuted,
    fontSize: 9,
    fontFamily: 'monospace',
  },
  formCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  inputLabel: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 6,
  },
  input: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    height: 44,
    color: '#FFF',
    fontSize: 13,
    marginBottom: 12,
  },
  textArea: {
    height: 72,
    paddingTop: 10,
  },
  toggleRow: {
    flexDirection: 'row',
    marginBottom: 14,
  },
  toggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingVertical: 10,
    marginRight: 6,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  toggleBtnActive: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(139, 92, 246, 0.25)',
  },
  disabledToggleBtn: {
    opacity: 0.6,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  blockedNoticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderRadius: THEME.radius.md,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  blockedNoticeTextCol: {
    marginLeft: 8,
    flex: 1,
  },
  blockedNoticeTitle: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '800',
  },
  blockedNoticeSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  toggleBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 6,
  },
  toggleBtnTextActive: {
    color: '#FFF',
    fontWeight: '800',
  },
  vocalistBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingVertical: 8,
    marginRight: 6,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  vocalistBtnActive: {
    borderColor: '#F59E0B',
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
  },
  vocalistBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
    marginLeft: 4,
  },
  vocalistBtnTextActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  tagsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  tagChip: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.full,
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginRight: 6,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  tagChipSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
  },
  tagChipText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  tagChipTextSelected: {
    color: '#FFF',
    fontWeight: '700',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  switchTextWrap: {
    flex: 1,
  },
  switchTitle: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  switchSub: {
    color: THEME.colors.textDim,
    fontSize: 11,
  },
  generateBtn: {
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
  disabledBtn: {
    opacity: 0.5,
  },
  generateBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
