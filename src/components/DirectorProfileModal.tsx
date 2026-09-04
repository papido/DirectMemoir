// DirectorProfileModal: Manage Director Handle, Avatar, and Switch Account
import React, { useState } from 'react';
import {
  Modal,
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
  visible: boolean;
  onClose: () => void;
  onSwitchAccount: () => void;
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
  visible,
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

  // Sync state when opened
  React.useEffect(() => {
    if (user) {
      setUsername(user.username);
      setSelectedAvatar(user.avatar_url || 'https://api.dicebear.com/7.x/bottts/png?seed=Nolan');
    }
  }, [user, visible]);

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
    onSwitchAccount();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalContent}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={styles.headerLeft}>
              <User size={20} color={THEME.colors.primaryLight} />
              <Text style={styles.modalTitle}>Director Persona</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            {/* Avatar Preview */}
            <View style={styles.previewSection}>
              <Image source={{ uri: selectedAvatar }} style={styles.avatarPreview} />
              <Text style={styles.previewHandle}>@{username || 'Director'}</Text>
              <Text style={styles.accountTypeBadge}>
                {session ? 'AUTHENTICATED DIRECTOR' : 'GUEST DIRECTOR'}
              </Text>
            </View>

            {/* Handle Input */}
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

            {/* Choose Persona Avatar */}
            <Text style={styles.sectionLabel}>CHOOSE CINEMA AVATAR</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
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

            {/* Save Button */}
            <TouchableOpacity
              style={styles.saveBtn}
              onPress={handleSave}
              disabled={isSaving}
              activeOpacity={0.8}
            >
              <Check size={18} color="#FFF" style={{ marginRight: 6 }} />
              <Text style={styles.saveBtnText}>
                {isSaving ? 'Saving...' : 'Update Persona'}
              </Text>
            </TouchableOpacity>

            {/* Divider */}
            <View style={styles.divider} />

            {/* Switch / Sign Out Button */}
            <TouchableOpacity
              style={styles.signOutBtn}
              onPress={handleSignOut}
              activeOpacity={0.8}
            >
              <LogOut size={16} color="#EF4444" style={{ marginRight: 8 }} />
              <Text style={styles.signOutText}>Switch Account / Sign Out</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: THEME.colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 40,
    maxHeight: '85%',
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFF',
  },
  closeBtn: {
    padding: 4,
  },
  previewSection: {
    alignItems: 'center',
    marginBottom: 20,
  },
  avatarPreview: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderWidth: 2,
    borderColor: THEME.colors.primary,
    marginBottom: 10,
  },
  previewHandle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 4,
  },
  accountTypeBadge: {
    color: THEME.colors.secondary,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  sectionLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 8,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 14,
    height: 48,
    marginBottom: 20,
  },
  inputPrefix: {
    color: THEME.colors.textMuted,
    fontSize: 16,
    fontWeight: '700',
    marginRight: 4,
  },
  input: {
    flex: 1,
    color: '#FFF',
    fontSize: 15,
  },
  avatarList: {
    gap: 12,
    paddingBottom: 20,
  },
  avatarOption: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: THEME.colors.surfaceSubtle,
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
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  selectedCheck: {
    position: 'absolute',
    top: -2,
    right: -2,
    backgroundColor: THEME.colors.primary,
    width: 16,
    height: 16,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  saveBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  saveBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: THEME.colors.border,
    marginVertical: 18,
  },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  signOutText: {
    color: '#EF4444',
    fontSize: 14,
    fontWeight: '700',
  },
});
