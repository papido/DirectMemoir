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
  Alert,
} from 'react-native';
import { Plus, Sparkles, Film, Music, UserPlus, ArrowRight, MessageCircle, MessageSquare, Clapperboard, Users } from 'lucide-react-native';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
import { CreditBadge } from '../components/CreditBadge';
import { inviteViaWhatsApp, inviteViaIMessage } from '../services/sharing';
import { StoryRoom, ProjectType } from '../types';
import { THEME } from '../constants/theme';

interface HomeScreenProps {
  onOpenCreate: (initialMode?: ProjectType) => void;
  onOpenCrew?: (initialMode?: ProjectType) => void;
  onOpenRoom: (room: StoryRoom) => void;
  onOpenPremiere: (room: StoryRoom) => void;
  onOpenProfile?: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onOpenCreate,
  onOpenCrew,
  onOpenRoom,
  onOpenPremiere,
  onOpenProfile,
}) => {
  const user = useAuthStore((s) => s.user);
  const { userRooms, joinRoomById } = useRoomStore();
  const [selectedMode, setSelectedMode] = useState<ProjectType>('normal_scene');
  const [joinCode, setJoinCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [containerHeight, setContainerHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  // Identify latest active room if user is already participating in one
  const activeRoom = userRooms.find((r) => r.status !== 'completed');

  const sanitizeRoomCode = (raw: string): string => {
    let code = raw.trim();
    if (code.includes('cinerelay://room/')) {
      code = code.split('cinerelay://room/')[1] || code;
    } else if (code.includes('/room/')) {
      code = code.split('/room/')[1] || code;
    }
    // Strip trailing query params or slashes
    code = code.split('?')[0].split('#')[0].replace(/\/$/, '').trim();
    return code;
  };

  const handleJoin = async () => {
    const cleanCode = sanitizeRoomCode(joinCode);
    if (!cleanCode) return;
    setIsJoining(true);
    const ok = await joinRoomById(cleanCode);
    setIsJoining(false);
    if (ok) {
      const active = useRoomStore.getState().activeRoom;
      if (active) {
        onOpenRoom(active);
        setJoinCode('');
      }
    } else {
      Alert.alert('Room Not Found', `Could not find room with code "${cleanCode}". Please verify the code or invite link.`);
    }
  };

  const handleShareWhatsApp = async () => {
    if (activeRoom) {
      await inviteViaWhatsApp(activeRoom, user?.username);
    } else {
      await Share.share({
        message: `🎬 Hey! Join my Film Crew on CineRelay. Let's direct AI short films and music videos together! Download & join our writers room: cinerelay://home`,
      });
    }
  };

  const handleShareIMessage = async () => {
    if (activeRoom) {
      await inviteViaIMessage(activeRoom, user?.username);
    } else {
      await Share.share({
        message: `🎬 Hey! Join my Film Crew on CineRelay. Let's direct AI short films and music videos together! Download & join our writers room: cinerelay://home`,
      });
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Navigation Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.userProfile}
          onPress={() => onOpenProfile?.()}
          activeOpacity={0.7}
        >
          <Image
            source={{ uri: user?.avatar_url || 'https://api.dicebear.com/7.x/bottts/png?seed=user' }}
            style={styles.avatar}
          />
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.greeting}>Director 🎬</Text>
            </View>
            <Text style={styles.username}>@{user?.username || 'Guest'}</Text>
          </View>
        </TouchableOpacity>

        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        onLayout={(e) => setContainerHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_w, h) => setContentHeight(h)}
        scrollEnabled={containerHeight > 0 && contentHeight > containerHeight + 20}
      >
        {/* Create Room Hero Banner */}
        <View style={styles.heroCard}>
          <View style={styles.heroBadge}>
            <Sparkles size={14} color="#F59E0B" />
            <Text style={styles.heroBadgeText}>AI CINEMA STUDIO</Text>
          </View>

          {/* Mode Switcher: Normal Scene (30s) vs Music Video (2m) */}
          <View style={styles.modeToggleRow}>
            <TouchableOpacity
              style={[styles.modeToggleTab, selectedMode === 'normal_scene' && styles.modeToggleTabActive]}
              onPress={() => setSelectedMode('normal_scene')}
              activeOpacity={0.8}
            >
              <Film size={14} color={selectedMode === 'normal_scene' ? '#FFF' : THEME.colors.textMuted} />
              <Text style={[styles.modeToggleTabText, selectedMode === 'normal_scene' && styles.modeToggleTabTextActive]}>
                Normal Scene (30s)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.modeToggleTab, selectedMode === 'music_video' && styles.modeToggleTabActivePink]}
              onPress={() => setSelectedMode('music_video')}
              activeOpacity={0.8}
            >
              <Music size={14} color={selectedMode === 'music_video' ? '#FFF' : THEME.colors.textMuted} />
              <Text style={[styles.modeToggleTabText, selectedMode === 'music_video' && styles.modeToggleTabTextActive]}>
                Music Video (2m)
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.heroTitle}>
            {selectedMode === 'normal_scene'
              ? 'Direct a 30-Second Scene With Friends'
              : 'Direct a 2-Minute Music Video With Friends'}
          </Text>
          <Text style={styles.heroDesc}>
            {selectedMode === 'normal_scene'
              ? 'Directed 2-shot scenes with voice recording and character dialogue lip-sync! 3 scenes, 30 seconds total.'
              : 'Lock in a musical genre, generate an AI soundtrack, write 12 scenes, and let AI bring your song to life!'}
          </Text>

          <TouchableOpacity
            style={[styles.createBtn, selectedMode === 'music_video' && styles.createBtnPink]}
            onPress={() => {
              if (onOpenCrew) {
                onOpenCrew(selectedMode);
              } else {
                onOpenCreate(selectedMode);
              }
            }}
            activeOpacity={0.8}
          >
            <Users size={18} color="#FFF" style={{ marginRight: 6 }} />
            <Text style={styles.createBtnText}>
              {selectedMode === 'normal_scene' ? 'Start Normal Scene (30s)' : 'Start Music Video (2m)'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Crew Dispatch: Join Room & Assemble Crew */}
        <View style={styles.dispatchCard}>
          <View style={styles.dispatchBadge}>
            <UserPlus size={13} color="#F59E0B" />
            <Text style={styles.dispatchBadgeText}>CREW DISPATCH</Text>
          </View>
          <Text style={styles.dispatchTitle}>Join or Assemble a Production Crew</Text>
          <Text style={styles.dispatchDesc}>
            Collaborate turn-by-turn with friends. Enter a writers room invite code or recruit directors to your film set.
          </Text>

          {/* Join Code Input */}
          <View style={styles.joinInputRow}>
            <TextInput
              style={styles.joinInput}
              placeholder="Enter Room Code (e.g. abcd1234)..."
              placeholderTextColor={THEME.colors.textDim}
              value={joinCode}
              onChangeText={setJoinCode}
              autoCapitalize="none"
            />
            <TouchableOpacity
              style={styles.joinBtn}
              onPress={handleJoin}
              activeOpacity={0.8}
              disabled={isJoining || !joinCode.trim()}
            >
              <Text style={styles.joinBtnText}>{isJoining ? 'Joining...' : 'Join'}</Text>
              <ArrowRight size={14} color="#FFF" style={{ marginLeft: 4 }} />
            </TouchableOpacity>
          </View>

          {/* Direct Invite Share Buttons */}
          <View style={styles.shareChannelsTitleRow}>
            <Text style={styles.shareChannelsLabel}>RECRUIT CREW VIA MESSAGING</Text>
          </View>

          <View style={styles.channelButtonsRow}>
            <TouchableOpacity
              style={styles.whatsAppActionBtn}
              onPress={handleShareWhatsApp}
              activeOpacity={0.8}
            >
              <MessageCircle size={15} color="#FFF" style={{ marginRight: 6 }} />
              <Text style={styles.actionBtnText}>WhatsApp</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.iMessageActionBtn}
              onPress={handleShareIMessage}
              activeOpacity={0.8}
            >
              <MessageSquare size={15} color="#FFF" style={{ marginRight: 6 }} />
              <Text style={styles.actionBtnText}>iMessage</Text>
            </TouchableOpacity>
          </View>
        </View>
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
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
  },
  userProfile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.4)',
  },
  greeting: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  username: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 16,
  },
  heroCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.35)',
    marginBottom: 12,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    marginTop: 2
  },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: THEME.radius.full,
    marginBottom: 10,
  },
  heroBadgeText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '800',
    marginLeft: 4,
    letterSpacing: 1,
  },
  modeToggleRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderRadius: THEME.radius.md,
    padding: 4,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  modeToggleTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: THEME.radius.sm,
    gap: 6,
  },
  modeToggleTabActive: {
    backgroundColor: THEME.colors.primary,
    shadowColor: '#8B5CF6',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  modeToggleTabActivePink: {
    backgroundColor: '#EC4899',
    shadowColor: '#EC4899',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  modeToggleTabText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  modeToggleTabTextActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  heroTitle: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 8,
    lineHeight: 26,
  },
  heroDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    paddingVertical: 14,
  },
  createBtnPink: {
    backgroundColor: '#EC4899',
  },
  createBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  dispatchCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 18,
    paddingBottom: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginTop: 2,
    marginBottom: 12,
  },
  dispatchBadge: {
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
  dispatchBadgeText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  dispatchTitle: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 6,
  },
  dispatchDesc: {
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
  shareChannelsTitleRow: {
    marginBottom: 8,
    marginTop: 4,
  },
  shareChannelsLabel: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  channelButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  whatsAppActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#25D366',
    borderRadius: THEME.radius.md,
    height: 40,
  },
  iMessageActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3B82F6',
    borderRadius: THEME.radius.md,
    height: 40,
  },
  actionBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sectionTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    marginLeft: 8,
  },
  badgeCount: {
    color: THEME.colors.textDim,
    fontSize: 12,
    fontWeight: '700',
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  emptyCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  emptyTitle: {
    color: THEME.colors.textMuted,
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 4,
  },
  emptyDesc: {
    color: THEME.colors.textDim,
    fontSize: 12,
    textAlign: 'center',
  },
  roomCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  roomLeft: {
    flex: 1,
  },
  genrePill: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    marginBottom: 4,
  },
  genrePillText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: '700',
  },
  roomTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  roomMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  roomMetaText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginLeft: 4,
  },
  statusDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: THEME.colors.textDim,
    marginHorizontal: 6,
  },
  filmVaultCard: {
    flexDirection: 'row',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    overflow: 'hidden',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  filmVaultThumb: {
    width: 100,
    height: 84,
    backgroundColor: '#05070A',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  durationTag: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  durationTagText: {
    color: '#FFF',
    fontSize: 9,
    fontWeight: '700',
  },
  filmVaultDetails: {
    flex: 1,
    padding: 12,
    justifyContent: 'center',
  },
  filmVaultTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 2,
  },
  filmVaultGenre: {
    color: THEME.colors.accentCyan,
    fontSize: 12,
    marginBottom: 6,
  },
  filmVaultAction: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '600',
  },
  signOutBtn: {
    alignItems: 'center',
    marginTop: 24,
    paddingVertical: 10,
  },
  signOutText: {
    color: THEME.colors.textDim,
    fontSize: 12,
    textDecorationLine: 'underline',
  },
});
