// HomeScreen: Dashboard for Active Rooms, Film Vault, and Quick Room Creation
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  TextInput,
} from 'react-native';
import { Plus, Play, Users, Sparkles, Film, ArrowRight, Music, Clock } from 'lucide-react-native';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
import { CreditBadge } from '../components/CreditBadge';
import { StoryRoom, ProjectType } from '../types';
import { THEME } from '../constants/theme';

interface HomeScreenProps {
  onOpenCreate: (initialMode?: ProjectType) => void;
  onOpenRoom: (room: StoryRoom) => void;
  onOpenPremiere: (room: StoryRoom) => void;
  onOpenProfile?: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onOpenCreate,
  onOpenRoom,
  onOpenPremiere,
  onOpenProfile,
}) => {
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const { userRooms, completedFilms, fetchUserRooms, isLoading, joinRoomById } = useRoomStore();

  const [selectedMode, setSelectedMode] = useState<ProjectType>('normal_scene');
  const [joinCode, setJoinCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    fetchUserRooms();
  }, []);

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
            <Text style={styles.greeting}>Director ⚙️</Text>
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
            onPress={() => onOpenCreate(selectedMode)}
            activeOpacity={0.8}
          >
            <Plus size={18} color="#FFF" style={{ marginRight: 6 }} />
            <Text style={styles.createBtnText}>
              {selectedMode === 'normal_scene' ? 'Start Normal Scene (30s)' : 'Start Music Video (2m)'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Join by Code Input */}
        <View style={styles.joinCard}>
          <Text style={styles.joinTitle}>Have an Invite Code?</Text>
          <View style={styles.joinInputRow}>
            <TextInput
              style={styles.joinInput}
              placeholder="Paste room ID or code..."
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
              <Text style={styles.joinBtnText}>Join</Text>
              <ArrowRight size={14} color="#FFF" style={{ marginLeft: 4 }} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Active Writers Rooms */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleRow}>
            <Users size={18} color="#8B5CF6" />
            <Text style={styles.sectionTitle}>Active Writers Rooms</Text>
          </View>
          <Text style={styles.badgeCount}>{userRooms.length}</Text>
        </View>

        {userRooms.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No active rooms yet</Text>
            <Text style={styles.emptyDesc}>Tap "Start New Film Relay" to direct your first short film!</Text>
          </View>
        ) : (
          userRooms.map((room) => (
            <TouchableOpacity
              key={room.id}
              style={styles.roomCard}
              onPress={() => onOpenRoom(room)}
              activeOpacity={0.8}
            >
              <View style={styles.roomLeft}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  {room.project_type === 'music_video' && (
                    <View style={styles.genrePill}>
                      <Text style={styles.genrePillText}>{room.genre}</Text>
                    </View>
                  )}
                  <View style={[styles.genrePill, room.project_type === 'music_video' ? { backgroundColor: 'rgba(236, 72, 153, 0.2)' } : { backgroundColor: 'rgba(6, 182, 212, 0.2)' }]}>
                    <Text style={[styles.genrePillText, room.project_type === 'music_video' ? { color: '#F472B6' } : { color: '#22D3EE' }]}>
                      {room.project_type === 'music_video' ? '🎵 2m MV' : '🎬 30s Scene'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.roomTitle}>{room.title}</Text>
                <View style={styles.roomMetaRow}>
                  {room.project_type === 'music_video' ? (
                    <>
                      <Music size={12} color={THEME.colors.textMuted} />
                      <Text style={styles.roomMetaText}>
                        {room.bpm} BPM • {room.musical_key}
                      </Text>
                    </>
                  ) : (
                    <>
                      <Film size={12} color={THEME.colors.textMuted} />
                      <Text style={styles.roomMetaText}>
                        3 Scenes • Lip-Sync
                      </Text>
                    </>
                  )}
                  <View style={styles.statusDot} />
                  <Text style={[styles.roomMetaText, { color: '#F59E0B' }]}>
                    {room.status === 'lobby' ? 'In Lobby' : 'In Progress'}
                  </Text>
                </View>
              </View>

              <ArrowRight size={18} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          ))
        )}

        {/* Completed Films Gallery */}
        <View style={[styles.sectionHeader, { marginTop: 24 }]}>
          <View style={styles.sectionTitleRow}>
            <Film size={18} color="#06B6D4" />
            <Text style={styles.sectionTitle}>Premiere Vault (30s Films)</Text>
          </View>
          <Text style={styles.badgeCount}>{completedFilms.length}</Text>
        </View>

        {completedFilms.map((film) => (
          <TouchableOpacity
            key={film.id}
            style={styles.filmVaultCard}
            onPress={() => onOpenPremiere(film)}
            activeOpacity={0.8}
          >
            <View style={styles.filmVaultThumb}>
              <Play size={24} color="#FFF" fill="#FFF" />
              <View style={styles.durationTag}>
                <Text style={styles.durationTagText}>0:30</Text>
              </View>
            </View>

            <View style={styles.filmVaultDetails}>
              <Text style={styles.filmVaultTitle}>{film.title}</Text>
              <Text style={styles.filmVaultGenre}>
                {film.genre} • {film.bpm} BPM
              </Text>
              <Text style={styles.filmVaultAction}>Tap to watch master cut & credits →</Text>
            </View>
          </TouchableOpacity>
        ))}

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
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    marginRight: 10,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.4)',
  },
  greeting: {
    color: THEME.colors.textDim,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  username: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  heroCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.35)',
    marginBottom: 16,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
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
  joinCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 20,
  },
  joinTitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 8,
  },
  joinInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  joinInput: {
    flex: 1,
    backgroundColor: THEME.colors.surface,
    height: 40,
    borderRadius: THEME.radius.sm,
    paddingHorizontal: 12,
    color: '#FFF',
    fontSize: 13,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginRight: 8,
  },
  joinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceHighlight,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: THEME.radius.sm,
    borderWidth: 1,
    borderColor: THEME.colors.primaryLight,
  },
  joinBtnText: {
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
