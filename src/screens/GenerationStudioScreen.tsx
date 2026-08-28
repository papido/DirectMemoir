// GenerationStudioScreen: Realtime AI Multi-Stage Production Studio
import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Image } from 'react-native';
import { Sparkles, Music, Film, CheckCircle2, Clapperboard, Disc } from 'lucide-react-native';
import { useRoomStore } from '../stores/roomStore';
import { StoryRoom } from '../types';
import { THEME } from '../constants/theme';

interface GenerationStudioScreenProps {
  room: StoryRoom;
  onFinished: (completedRoom: StoryRoom) => void;
}

export const GenerationStudioScreen: React.FC<GenerationStudioScreenProps> = ({
  room,
  onFinished,
}) => {
  const { isGenerating, generationStage, generationProgress, activeRoom } = useRoomStore();

  useEffect(() => {
    if (!isGenerating && activeRoom?.status === 'completed') {
      onFinished(activeRoom);
    }
  }, [isGenerating, activeRoom?.status]);

  const stages = [
    {
      id: 1,
      title: 'Narrative & Lyrics Generation',
      engine: 'GPT-4o-mini / Claude 3.5 Haiku',
      desc: 'Refining 3 story turns into synchronized song lyrics and visual camera prompts.',
      icon: Sparkles,
      color: '#8B5CF6',
    },
    {
      id: 2,
      title: 'Soundtrack Composition',
      engine: 'Suno API / MiniMax Music (fal.ai)',
      desc: `Composing 30-second soundtrack in ${room.genre} @ ${room.bpm} BPM.`,
      icon: Music,
      color: '#F59E0B',
    },
    {
      id: 3,
      title: 'Rendering 3 x 10s Video Scenes',
      engine: 'fal.ai (MiniMax Video / Kling API)',
      desc: 'Generating 3 photorealistic 10-second cinematic sequences.',
      icon: Film,
      color: '#06B6D4',
    },
    {
      id: 4,
      title: 'Audiovisual Master Synchronization',
      engine: 'CineRelay Studio Renderer',
      desc: 'Locking audio beat grid, subtitle timing, and master video cut.',
      icon: Clapperboard,
      color: '#10B981',
    },
  ];

  return (
    <View style={styles.container}>
      {/* Stage Header */}
      <View style={styles.header}>
        <View style={styles.logoPill}>
          <Disc size={18} color="#8B5CF6" />
          <Text style={styles.logoPillText}>AI PRODUCTION STAGE</Text>
        </View>
        <Text style={styles.title}>"{room.title}"</Text>
        <Text style={styles.genreTag}>
          {room.genre} • {room.bpm} BPM • {room.musical_key}
        </Text>
      </View>

      {/* Main Studio Timeline */}
      <View style={styles.timelineCard}>
        {stages.map((stage) => {
          const isDone = generationStage > stage.id;
          const isCurrent = generationStage === stage.id;
          const isUpcoming = generationStage < stage.id;

          const StageIcon = stage.icon;

          return (
            <View key={stage.id} style={styles.stageRow}>
              {/* Status Icon */}
              <View
                style={[
                  styles.statusIconWrap,
                  isDone && styles.statusDone,
                  isCurrent && [styles.statusCurrent, { borderColor: stage.color }],
                ]}
              >
                {isDone ? (
                  <CheckCircle2 size={20} color="#10B981" />
                ) : isCurrent ? (
                  <ActivityIndicator size="small" color={stage.color} />
                ) : (
                  <StageIcon size={18} color={THEME.colors.textDim} />
                )}
              </View>

              {/* Stage Details */}
              <View style={styles.stageDetails}>
                <View style={styles.stageHeadingRow}>
                  <Text
                    style={[
                      styles.stageTitle,
                      isCurrent && { color: '#FFF' },
                      isDone && { color: THEME.colors.textMuted },
                      isUpcoming && { color: THEME.colors.textDim },
                    ]}
                  >
                    {stage.title}
                  </Text>
                  <Text style={[styles.engineBadge, { color: stage.color }]}>
                    {stage.engine.split(' ')[0]}
                  </Text>
                </View>

                <Text style={styles.stageDesc}>{stage.desc}</Text>
              </View>
            </View>
          );
        })}
      </View>

      {/* Progress Live Feedback */}
      <View style={styles.progressBox}>
        <ActivityIndicator size="small" color="#F59E0B" style={{ marginRight: 10 }} />
        <Text style={styles.progressText}>
          {generationProgress || 'Preparing AI cinema pipeline engines...'}
        </Text>
      </View>

      {/* Trivia / Fun facts */}
      <View style={styles.triviaCard}>
        <Text style={styles.triviaLabel}>DID YOU KNOW?</Text>
        <Text style={styles.triviaText}>
          Each 30-second CineRelay film combines text generation, high-fidelity neural audio synthesis, and 3 parallel text-to-video clips stitched on Supabase Storage.
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
    paddingHorizontal: 20,
    paddingTop: 60,
    justifyContent: 'center',
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
    marginBottom: 10,
  },
  logoPillText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '800',
    marginLeft: 6,
    letterSpacing: 1.5,
  },
  title: {
    color: '#FFF',
    fontSize: 24,
    fontWeight: '900',
    marginBottom: 6,
    textAlign: 'center',
  },
  genreTag: {
    color: THEME.colors.accentCyan,
    fontSize: 13,
    fontWeight: '600',
  },
  timelineCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 18,
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 18,
  },
  statusIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  statusDone: {
    borderColor: '#10B981',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
  },
  statusCurrent: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
  },
  stageDetails: {
    flex: 1,
  },
  stageHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  stageTitle: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  engineBadge: {
    fontSize: 10,
    fontWeight: '700',
    fontFamily: 'monospace',
  },
  stageDesc: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 16,
  },
  progressBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderRadius: THEME.radius.md,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.25)',
    marginBottom: 18,
  },
  progressText: {
    color: '#F59E0B',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  triviaCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  triviaLabel: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 4,
  },
  triviaText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
  },
});
