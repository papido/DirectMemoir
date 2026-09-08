// DirectorProfileModal: Manage Director Handle, Avatar, and Switch Account
import React, { useState } from 'react';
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
import { X, Check, LogOut, User } from 'lucide-react-native';
import { useAuthStore } from '../stores/authStore';
import { THEME } from '../constants/theme';

interface DirectorProfileModalProps {
  onClose: () => void;
  onSwitchAccount?: () => void;
}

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

export const DirectorProfileModal: React.FC<DirectorProfileModalProps> = ({
  onClose,
  onSwitchAccount,
}) => {
  const user = useAuthStore((s) => s.user);
  const session = useAuthStore((s) => s.session);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const signOut = useAuthStore((s) => s.signOut);

  const [username, setUsername] = useState(user?.username || '');
  const [selectedAvatar, setSelectedAvatar] = useState(
    user?.avatar_url || 'https://api.dicebear.com/7.x/bottts/png?seed=Nolan'
  );
  const [isSaving, setIsSaving] = useState(false);

  // Sync state when mounted or user changes
  React.useEffect(() => {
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
    await updateProfile({
      username: username.trim(),
      avatar_url: selectedAvatar,
    });
    setIsSaving(false);
    onClose();
  };

  const handleSignOut = async () => {
    await signOut();
    onClose();
    if (onSwitchAccount) {
      onSwitchAccount();
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <View style={styles.iconCircle}>
            <User size={16} color={THEME.colors.primary} />
          </View>
          <Text style={styles.headerTitle}>Director Profile</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <X size={20} color={THEME.colors.textMuted} />
        </TouchableOpacity>
      </View>

      <View style={styles.scrollContent}>
        {/* Centered Avatar Preview */}
        <View style={styles.previewSection}>
          <View style={styles.avatarGlowWrap}>
            <Image source={{ uri: selectedAvatar }} style={styles.avatarPreview} />
          </View>
          <Text style={styles.previewHandle}>@{username || 'Director'}</Text>
          <View style={styles.badgeWrap}>
            <Text style={styles.accountTypeBadge}>
              {session ? 'AUTHENTICATED DIRECTOR' : 'GUEST DIRECTOR'}
            </Text>
          </View>
        </View>

        {/* Centered Input Card */}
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

        {/* Choose Persona Avatar Card */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionLabel}>CHOOSE CINEMA AVATAR</Text>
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

        {/* Action Buttons */}
        <TouchableOpacity
          style={[styles.saveBtn, isSaving && { opacity: 0.6 }]}
          onPress={handleSave}
          disabled={isSaving}
          activeOpacity={0.8}
        >
          <Check size={18} color="#FFF" style={{ marginRight: 8 }} />
          <Text style={styles.saveBtnText}>
            {isSaving ? 'Saving...' : 'Update Persona'}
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
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.surface,
    paddingTop: 16,
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 16,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFF',
  },
  closeBtn: {
    padding: 6,
    borderRadius: THEME.radius.full,
    backgroundColor: THEME.colors.surfaceHighlight,
  },
  scrollContent: {
    paddingBottom: 20,
    alignItems: 'center',
  },
  previewSection: {
    alignItems: 'center',
    marginBottom: 16,
    width: '100%',
  },
  avatarGlowWrap: {
    padding: 4,
    borderRadius: 48,
    backgroundColor: 'rgba(139, 92, 246, 0.12)',
    marginBottom: 8,
  },
  avatarPreview: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderWidth: 2.5,
    borderColor: THEME.colors.primary,
  },
  previewHandle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 4,
    textAlign: 'center',
  },
  badgeWrap: {
    backgroundColor: 'rgba(6, 182, 212, 0.1)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: 'rgba(6, 182, 212, 0.25)',
  },
  accountTypeBadge: {
    color: THEME.colors.secondary,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
  },
  sectionCard: {
    width: '100%',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 12,
    overflow: 'hidden',
  },
  sectionLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 10,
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
    marginTop: 8,
  },
  avatarList: {
    gap: 10,
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  avatarOption: {
    width: 48,
    height: 48,
    borderRadius: 24,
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
    width: 40,
    height: 40,
    borderRadius: 20,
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
    width: '100%',
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 16,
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
    width: '100%',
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
