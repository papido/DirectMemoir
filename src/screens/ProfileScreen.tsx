// ProfileScreen: Dedicated Director Profile tab with persona avatar selection, handle edit, credit balance, membership stats, and account settings
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Image,
  ScrollView,
  Alert,
} from 'react-native';
import {
  User,
  Check,
  LogOut,
  Zap,
  Sparkles,
  Film,
  Award,
  ShieldCheck,
  ChevronRight,
} from 'lucide-react-native';
import { useAuthStore } from '../stores/authStore';
import { usePaywallStore } from '../stores/paywallStore';
import { useRoomStore } from '../stores/roomStore';
import { THEME } from '../constants/theme';

const AVATAR_SEEDS = [
  'Nolan',
  'Kubrick',
  'Tarantino',
  'Spielberg',
  'Scorsese',
  'Greta',
  'Miyazaki',
  'Fincher',
  'Denis',
  'Chloe',
];

interface ProfileScreenProps {
  onSwitchAccount?: () => void;
  onOpenFilmVault?: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({ onSwitchAccount, onOpenFilmVault }) => {
  const user = useAuthStore((s) => s.user);
  const session = useAuthStore((s) => s.session);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const signOut = useAuthStore((s) => s.signOut);
  const openPaywall = usePaywallStore((s) => s.openPaywall);
  const completedFilms = useRoomStore((s) => s.completedFilms);

  const [username, setUsername] = useState(user?.username || '');
  const [selectedAvatar, setSelectedAvatar] = useState(
    user?.avatar_url || 'https://api.dicebear.com/7.x/bottts/png?seed=Nolan'
  );
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (user) {
      setUsername(user.username);
      setSelectedAvatar(user.avatar_url || 'https://api.dicebear.com/7.x/bottts/png?seed=Nolan');
    }
  }, [user]);

  const handleSave = async () => {
    if (!username.trim()) {
      Alert.alert('Invalid Handle', 'Please enter a valid Director handle.');
      return;
    }
    setIsSaving(true);
    const ok = await updateProfile({
      username: username.trim(),
      avatar_url: selectedAvatar,
    });
    setIsSaving(false);
    if (ok) {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    }
  };

  const handleSignOut = async () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out or switch accounts?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            await signOut();
            if (onSwitchAccount) {
              onSwitchAccount();
            }
          },
        },
      ]
    );
  };

  return (
    <View style={styles.container}>
      {/* Top Header */}
      <View style={styles.topBar}>
        <View style={styles.headerTitleRow}>
          <View style={styles.profileIconBadge}>
            <User size={18} color={THEME.colors.primary} />
          </View>
          <View>
            <Text style={styles.headerTitle}>Director Studio</Text>
            <Text style={styles.headerSubtitle}>Manage persona & production assets</Text>
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
      >
        {/* Profile Card Hero */}
        <View style={styles.heroProfileCard}>
          <View style={styles.avatarGlowWrap}>
            <Image source={{ uri: selectedAvatar }} style={styles.avatarPreview} />
          </View>
          <Text style={styles.profileHandle}>@{username || 'Director'}</Text>
          
          <View style={styles.statusBadgeWrap}>
            <ShieldCheck size={12} color={THEME.colors.accentCyan} style={{ marginRight: 4 }} />
            <Text style={styles.statusBadgeText}>
              {session ? 'VERIFIED DIRECTOR' : 'GUEST DIRECTOR'}
            </Text>
          </View>

          {/* Director Stats Row */}
          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statValue}>{completedFilms.length}</Text>
              <Text style={styles.statLabel}>Completed Films</Text>
            </View>
            <View style={styles.statDivider} />
            <TouchableOpacity
              style={styles.statBox}
              onPress={() => openPaywall()}
              activeOpacity={0.7}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Zap size={14} color="#F59E0B" fill="#F59E0B" />
                <Text style={[styles.statValue, { color: '#F59E0B' }]}>
                  {user?.credits_balance ?? 0}
                </Text>
              </View>
              <Text style={styles.statLabel}>Credits Left</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Studio Credits Card Banner */}
        <TouchableOpacity
          style={styles.creditsBanner}
          onPress={() => openPaywall()}
          activeOpacity={0.85}
        >
          <View style={styles.creditsBannerLeft}>
            <View style={styles.zapIconWrap}>
              <Zap size={20} color="#F59E0B" fill="#F59E0B" />
            </View>
            <View>
              <Text style={styles.creditsBannerTitle}>Get Production Credits</Text>
              <Text style={styles.creditsBannerSub}>Unlock AI video renders & Demucs stems</Text>
            </View>
          </View>
          <ChevronRight size={18} color={THEME.colors.textMuted} />
        </TouchableOpacity>

        {/* Director Handle Form */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionLabel}>DIRECTOR HANDLE</Text>
          <View style={styles.inputWrap}>
            <Text style={styles.inputPrefix}>@</Text>
            <TextInput
              style={styles.input}
              value={username}
              onChangeText={setUsername}
              placeholder="director_handle"
              placeholderTextColor={THEME.colors.textDim}
              autoCapitalize="none"
              maxLength={20}
            />
          </View>
        </View>

        {/* Choose Director Avatar */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionLabel}>CHOOSE PERSONA AVATAR</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.avatarScroll}
            contentContainerStyle={styles.avatarList}
          >
            {AVATAR_SEEDS.map((seed) => {
              const url = `https://api.dicebear.com/7.x/bottts/png?seed=${seed}`;
              const isSelected = selectedAvatar === url;
              return (
                <TouchableOpacity
                  key={seed}
                  style={[styles.avatarOption, isSelected && styles.avatarOptionSelected]}
                  onPress={() => setSelectedAvatar(url)}
                  activeOpacity={0.8}
                >
                  <Image source={{ uri: url }} style={styles.avatarOptionImg} />
                  {isSelected && (
                    <View style={styles.selectedCheck}>
                      <Check size={10} color="#FFF" />
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Save Button */}
        <TouchableOpacity
          style={[styles.saveBtn, isSaving && { opacity: 0.6 }]}
          onPress={handleSave}
          disabled={isSaving}
          activeOpacity={0.8}
        >
          <Check size={18} color="#FFF" style={{ marginRight: 8 }} />
          <Text style={styles.saveBtnText}>
            {isSaving ? 'Saving Changes...' : savedNotice ? 'Saved Successfully! ✓' : 'Update Persona Profile'}
          </Text>
        </TouchableOpacity>

        {/* Switch / Sign Out Button */}
        <TouchableOpacity
          style={styles.signOutBtn}
          onPress={handleSignOut}
          activeOpacity={0.8}
        >
          <LogOut size={16} color="#EF4444" style={{ marginRight: 8 }} />
          <Text style={styles.signOutText}>Switch Account / Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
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
  profileIconBadge: {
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
  heroProfileCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 16,
  },
  avatarGlowWrap: {
    padding: 4,
    borderRadius: 50,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    marginBottom: 10,
  },
  avatarPreview: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderWidth: 2.5,
    borderColor: THEME.colors.primary,
  },
  profileHandle: {
    color: '#FFF',
    fontSize: 19,
    fontWeight: '800',
    marginBottom: 6,
  },
  statusBadgeWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(6, 182, 212, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: 'rgba(6, 182, 212, 0.25)',
    marginBottom: 16,
  },
  statusBadgeText: {
    color: THEME.colors.accentCyan,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  statsRow: {
    flexDirection: 'row',
    width: '100%',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statDivider: {
    width: 1,
    height: '60%',
    backgroundColor: THEME.colors.border,
    alignSelf: 'center',
  },
  statValue: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 2,
  },
  statLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  creditsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surface,
    padding: 14,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
    marginBottom: 16,
  },
  creditsBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  zapIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  creditsBannerTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  creditsBannerSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
  },
  sectionCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 14,
  },
  sectionLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 10,
    textAlign: 'center',
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 14,
    height: 46,
  },
  inputPrefix: {
    color: THEME.colors.primaryLight,
    fontSize: 16,
    fontWeight: '700',
    marginRight: 4,
  },
  input: {
    flex: 1,
    color: '#FFF',
    fontSize: 15,
  },
  avatarScroll: {
    marginTop: 4,
  },
  avatarList: {
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  avatarOption: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: THEME.colors.surface,
    borderWidth: 2,
    borderColor: THEME.colors.border,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  avatarOptionSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
  },
  avatarOptionImg: {
    width: 42,
    height: 42,
    borderRadius: 21,
  },
  selectedCheck: {
    position: 'absolute',
    top: -3,
    right: -3,
    backgroundColor: THEME.colors.primary,
    width: 16,
    height: 16,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  saveBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    marginBottom: 14,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
  saveBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
  },
  signOutText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '700',
  },
});
