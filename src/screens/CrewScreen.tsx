// CrewScreen: Directing crew hub, active production rooms, invite center, and collaborative member directory
import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  TextInput,
  Share,
} from 'react-native';
import {
  Users,
  UserPlus,
  MessageCircle,
  MessageSquare,
  Copy,
  Check,
  Film,
  Music,
  ArrowRight,
  ShieldAlert,
  Sparkles,
  Share2,
} from 'lucide-react-native';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
import { CreditBadge } from '../components/CreditBadge';
import { StoryRoom } from '../types';
import { THEME } from '../constants/theme';
import { inviteViaWhatsApp, inviteViaIMessage, copyInviteLink } from '../services/sharing';

interface CrewScreenProps {
  onOpenRoom: (room: StoryRoom) => void;
  onOpenCreate: () => void;
}

export const CrewScreen: React.FC<CrewScreenProps> = ({ onOpenRoom, onOpenCreate }) => {
  const user = useAuthStore((s) => s.user);
  const { userRooms, joinRoomById } = useRoomStore();

  const [joinCode, setJoinCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [copiedGeneral, setCopiedGeneral] = useState(false);

  // Active rooms with crew/collaborators
  const activeCrewRooms = userRooms.filter((r) => r.status !== 'completed');

  const handleJoin = async () => {
    if (!joinCode.trim()) return;
    setIsJoining(true);
    const ok = await joinRoomById(joinCode.trim());
    setIsJoining(false);
    if (ok) {
      const active = useRoomStore.getState().activeRoom;
      if (active) {
        onOpenRoom(active);
        setJoinCode('');
      }
    }
  };

  const handleShareAppInvite = async () => {
    try {
      await Share.share({
        message: `🎬 Hey! Join my Film Crew on CineRelay. Let's direct AI short films and music videos together! Download & enter my code or join our writers room.`,
      });
    } catch (err) {
      console.warn('Share error:', err);
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Header */}
      <View style={styles.topBar}>
        <View style={styles.headerTitleRow}>
          <View style={styles.crewIconBadge}>
            <Users size={18} color={THEME.colors.primary} />
          </View>
          <View>
            <Text style={styles.headerTitle}>Film Crew</Text>
            <Text style={styles.headerSubtitle}>Direct together in real-time</Text>
          </View>
        </View>
        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
      >
        {/* Active Production Sets */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleRow}>
            <Film size={18} color="#8B5CF6" />
            <Text style={styles.sectionTitle}>Active Crew Rooms</Text>
          </View>
          <Text style={styles.badgeCount}>{activeCrewRooms.length}</Text>
        </View>

        {activeCrewRooms.length === 0 ? (
          <View style={styles.emptyCard}>
            <Users size={32} color={THEME.colors.textDim} style={{ marginBottom: 10 }} />
            <Text style={styles.emptyTitle}>No Active Sets Right Now</Text>
            <Text style={styles.emptyDesc}>
              Create a new room or share your room code with friends to start directing your scene.
            </Text>
            <TouchableOpacity
              style={styles.createRoomBtn}
              onPress={onOpenCreate}
              activeOpacity={0.8}
            >
              <Text style={styles.createRoomBtnText}>Start New Crew Room</Text>
            </TouchableOpacity>
          </View>
        ) : (
          activeCrewRooms.map((room) => (
            <TouchableOpacity
              key={room.id}
              style={styles.roomCard}
              onPress={() => onOpenRoom(room)}
              activeOpacity={0.8}
            >
              <View style={styles.roomLeft}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                  <View
                    style={[
                      styles.genrePill,
                      room.project_type === 'music_video'
                        ? { backgroundColor: 'rgba(236, 72, 153, 0.2)' }
                        : { backgroundColor: 'rgba(6, 182, 212, 0.2)' },
                    ]}
                  >
                    <Text
                      style={[
                        styles.genrePillText,
                        room.project_type === 'music_video' ? { color: '#F472B6' } : { color: '#22D3EE' },
                      ]}
                    >
                      {room.project_type === 'music_video' ? '🎵 2m MV' : '🎬 30s Scene'}
                    </Text>
                  </View>
                  <View style={styles.statusPill}>
                    <Text style={styles.statusPillText}>
                      {room.status === 'lobby' ? 'In Lobby' : room.status === 'in_progress' ? 'Shooting' : 'Rendering'}
                    </Text>
                  </View>
                </View>

                <Text style={styles.roomTitle}>{room.title}</Text>

                <View style={styles.roomMetaRow}>
                  <Users size={12} color={THEME.colors.textMuted} />
                  <Text style={styles.roomMetaText}>Room: {room.id.slice(0, 8)}</Text>
                  <View style={styles.statusDot} />
                  <Text style={[styles.roomMetaText, { color: '#A78BFA' }]}>
                    {room.turn_order?.length || 1} Director{(room.turn_order?.length || 1) > 1 ? 's' : ''}
                  </Text>
                </View>
              </View>

              <View style={styles.openBtnWrap}>
                <Text style={styles.openBtnText}>Enter</Text>
                <ArrowRight size={14} color={THEME.colors.primaryLight} />
              </View>
            </TouchableOpacity>
          ))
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 16,
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  crewIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
  },
  headerTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  headerSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  heroCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 20,
  },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: THEME.radius.full,
    alignSelf: 'flex-start',
    marginBottom: 10,
    gap: 6,
  },
  heroBadgeText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  heroTitle: {
    color: '#FFF',
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 6,
  },
  heroDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  joinInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  joinInput: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 14,
    height: 44,
    color: '#FFF',
    fontSize: 13,
  },
  joinBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 16,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  inviteButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    height: 40,
  },
  actionBtnOutline: {
    backgroundColor: 'rgba(139, 92, 246, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
  },
  actionBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
  },
  badgeCount: {
    backgroundColor: THEME.colors.surfaceHighlight,
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: THEME.radius.full,
  },
  emptyCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderStyle: 'dashed',
    marginBottom: 16,
  },
  emptyTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  emptyDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  createRoomBtn: {
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: THEME.radius.full,
  },
  createRoomBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  roomCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  roomLeft: {
    flex: 1,
    paddingRight: 12,
  },
  genrePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  genrePillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  statusPill: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  statusPillText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '700',
  },
  roomTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 6,
  },
  roomMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  roomMetaText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  statusDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: THEME.colors.textDim,
  },
  openBtnWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(139, 92, 246, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.25)',
  },
  openBtnText: {
    color: THEME.colors.primaryLight,
    fontSize: 12,
    fontWeight: '700',
  },
  rolesGrid: {
    gap: 10,
  },
  roleCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  roleIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  roleTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  roleDesc: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },
});
