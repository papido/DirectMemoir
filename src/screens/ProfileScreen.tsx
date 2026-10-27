// ProfileScreen: Account settings, credits, membership, and security controls
import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Image,
  ScrollView,
  Alert,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Linking,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import {
  LogOut,
  Zap,
  Sparkles,
  ShieldCheck,
  ChevronRight,
  KeyRound,
  Trash2,
  Shield,
  ExternalLink,
  Lock,
  X,
  Pencil,
} from "lucide-react-native";
import { AuthScreen } from "./AuthScreen";
import { CreditBadge } from "../components/CreditBadge";
import { useAuthStore } from "../stores/authStore";
import { usePaywallStore } from "../stores/paywallStore";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { THEME } from "../constants/theme";
import { defaultDirectorAvatarUrl } from "../constants/avatar";
import { DirectorAvatarPhotoActions } from "../components/DirectorAvatarPhotoActions";
import { removeDirectorPhoto } from "../services/removeDirectorPhoto";
import { SafetySettings } from "../components/SafetySettings";
import { BlockedUsersModal } from "../components/BlockedUsersModal";

interface ProfileScreenProps {
  onSwitchAccount?: () => void;
  onOpenFilmVault?: () => void;
  onOpenProfileModal?: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  onSwitchAccount,
  onOpenFilmVault,
  onOpenProfileModal,
}) => {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const session = useAuthStore((s) => s.session);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const signOut = useAuthStore((s) => s.signOut);
  const changePassword = useAuthStore((s) => s.changePassword);
  const deleteAccount = useAuthStore((s) => s.deleteAccount);
  const openPaywall = usePaywallStore((s) => s.openPaywall);

  const [isLinkingGuest, setIsLinkingGuest] = useState(false);
  const [isBlockedUsersOpen, setIsBlockedUsersOpen] = useState(false);

  // Change Password Modal state
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  // Account Deletion Loading state
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isRemovingPhoto, setIsRemovingPhoto] = useState(false);
  const [isHandleModalOpen, setIsHandleModalOpen] = useState(false);
  const [editedHandle, setEditedHandle] = useState("");
  const [isSavingHandle, setIsSavingHandle] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const photoPickerRef = useRef<
    ((source: "camera" | "gallery") => void) | null
  >(null);

  const hasProfilePhoto = Boolean(
    user?.avatar_url && !user.avatar_url.includes("dicebear.com"),
  );
  const handleRemoveProfilePhoto = async () => {
    if (isRemovingPhoto) return;
    setIsRemovingPhoto(true);
    try {
      const removed = await removeDirectorPhoto();
      if (!removed) {
        Alert.alert("Could Not Remove Photo", "Please try again.");
        return;
      }
    } catch (error) {
      console.warn(
        "Failed to clear removed photo from character references:",
        error,
      );
      Alert.alert(
        "Photo Removed",
        "Your profile photo was removed, but a saved scene reference could not be updated. Please reopen the room and check the visual character reference.",
      );
    } finally {
      setIsRemovingPhoto(false);
    }
  };

  const handleSaveHandle = async () => {
    const handle = editedHandle.trim();
    if (!handle) {
      Alert.alert("Invalid Handle", "Please enter a valid Director handle.");
      return;
    }
    setIsSavingHandle(true);
    try {
      const saved = await updateProfile({ username: handle });
      if (saved) setIsHandleModalOpen(false);
      else
        Alert.alert(
          "Update Failed",
          "Could not save your Director handle. Please try again.",
        );
    } finally {
      setIsSavingHandle(false);
    }
  };

  const handleChooseProfilePhoto = () => {
    const options: Parameters<typeof Alert.alert>[2] = [
      {
        text: "Snap Camera",
        onPress: () => photoPickerRef.current?.("camera"),
      },
      {
        text: "Photo Gallery",
        onPress: () => photoPickerRef.current?.("gallery"),
      },
    ];
    if (hasProfilePhoto) {
      options.push({
        text: "Remove Photo",
        style: "destructive",
        onPress: () => void handleRemoveProfilePhoto(),
      });
    }
    options.push({ text: "Cancel", style: "cancel" });
    Alert.alert("Change Photo", "Choose how to update your photo.", options);
  };

  const handleOpenPrivacyPolicy = async () => {
    const url = "https://recipeflow.top";
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) {
        await Linking.openURL(url);
      } else {
        await WebBrowser.openBrowserAsync(url);
      }
    } catch (err) {
      await Linking.openURL(url).catch(() => {});
    }
  };

  const handleOpenAccountDeletionRequest = async () => {
    const url = "https://recipeflow.top/delete-account/";
    try {
      await WebBrowser.openBrowserAsync(url);
    } catch {
      await Linking.openURL(url).catch(() =>
        Alert.alert("Account Deletion", `Visit ${url} to request deletion.`),
      );
    }
  };

  const getAuthProvider = (): "google" | "apple" | "email" | "guest" => {
    if (!session?.user || session.user.is_anonymous) return "guest";
    const identities = session.user.identities || [];
    const providers = session.user.app_metadata?.providers;
    // The primary provider records signup, not every available login method.
    // Email access takes precedence for accounts with linked social identities.
    if (
      identities.some((identity: { provider: string }) => identity.provider === "email") ||
      session.user.app_metadata?.provider === "email" ||
      (Array.isArray(providers) && providers.includes("email"))
    ) {
      return "email";
    }
    const appMetaProvider = session.user.app_metadata?.provider;
    if (appMetaProvider === "google" || appMetaProvider === "apple") {
      return appMetaProvider;
    }
    const hasGoogle = identities.some((i: any) => i.provider === "google");
    if (hasGoogle) return "google";
    const hasApple = identities.some((i: any) => i.provider === "apple");
    if (hasApple) return "apple";
    return "email";
  };

  const authProvider = getAuthProvider();

  const handleOpenChangePassword = () => {
    if (!session?.user || session.user.is_anonymous) {
      Alert.alert(
        "Guest Account",
        "Guest accounts do not use a password. Please sign up or link an email account to protect your profile and set a password.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Sign In / Sign Up",
            onPress: () => {
              setIsLinkingGuest(true);
            },
          },
        ],
      );
      return;
    }

    if (authProvider === "apple" || authProvider === "google") {
      const providerName = authProvider === "apple" ? "Apple ID" : "Google";
      Alert.alert(
        `Managed by ${providerName}`,
        `You signed in using your ${providerName} account. Your password and login security are managed directly through your ${providerName} account settings.`,
        [{ text: "Got It", style: "default" }],
      );
      return;
    }

    setPasswordError(null);
    setNewPassword("");
    setConfirmPassword("");
    setIsPasswordModalOpen(true);
  };

  const handleSubmitPasswordChange = async () => {
    setPasswordError(null);
    if (!newPassword || newPassword.length < 6) {
      setPasswordError("Password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords do not match.");
      return;
    }

    setIsChangingPassword(true);
    const result = await changePassword(newPassword);
    setIsChangingPassword(false);

    if (result.success) {
      setIsPasswordModalOpen(false);
      setNewPassword("");
      setConfirmPassword("");
      Alert.alert(
        "Password Updated",
        "Your account password has been updated successfully.",
      );
    } else {
      setPasswordError(
        result.error || "Failed to update password. Please try again.",
      );
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      "Delete Account",
      "Permanently delete your account, profile, credits, and personal media. In shared crews, your scenes and related finished exports will be removed, while the crew may remain. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Permanently",
          style: "destructive",
          onPress: async () => {
            setIsDeletingAccount(true);
            const ok = await deleteAccount();
            setIsDeletingAccount(false);
            if (ok) {
              Alert.alert(
                "Account Deleted",
                "Your account and its associated media have been deleted.",
              );
              if (onSwitchAccount) {
                onSwitchAccount();
              }
            } else {
              Alert.alert(
                "Error",
                "Account deletion could not be confirmed. Your account is still active. Please retry or contact support.",
              );
            }
          },
        },
      ],
    );
  };

  const handleSignOut = async () => {
    Alert.alert(
      "Sign Out",
      "Are you sure you want to sign out or switch accounts?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign Out",
          style: "destructive",
          onPress: async () => {
            await signOut();
            if (onSwitchAccount) {
              onSwitchAccount();
            }
          },
        },
      ],
    );
  };

  return (
    <View style={styles.container}>
      <Modal
        visible={isLinkingGuest}
        onRequestClose={() => setIsLinkingGuest(false)}
      >
        <AuthScreen
          mode="linkGuest"
          onAuthenticated={() => setIsLinkingGuest(false)}
          onCancel={() => setIsLinkingGuest(false)}
        />
      </Modal>
      <BlockedUsersModal
        visible={isBlockedUsersOpen}
        onClose={() => setIsBlockedUsersOpen(false)}
      />
      {/* Top Header */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.headerTitleRow}
          onPress={onOpenProfileModal}
          activeOpacity={0.7}
        >
          <View style={styles.profileIconBadge}>
            <Image
              source={{
                uri: user?.avatar_url || defaultDirectorAvatarUrl(user?.id),
              }}
              style={styles.profileTopBarAvatar}
            />
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.headerTitle}>Director Studio</Text>
            <Text style={styles.headerSubtitle}>Account settings</Text>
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
        {/* Profile Card Hero */}
        <View style={styles.heroProfileCard}>
          <TouchableOpacity
            style={styles.avatarGlowWrap}
            onPress={handleChooseProfilePhoto}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Change Director photo"
          >
            <Image
              source={{
                uri: user?.avatar_url || defaultDirectorAvatarUrl(user?.id),
              }}
              style={styles.avatarPreview}
            />
            {(isUploadingPhoto || isRemovingPhoto) && (
              <View pointerEvents="none" style={styles.avatarUploadingOverlay}>
                <ActivityIndicator size="large" color="#FFF" />
                <Text style={styles.avatarUploadingText}>
                  {isRemovingPhoto ? "Deleting..." : "Uploading..."}
                </Text>
              </View>
            )}
          </TouchableOpacity>
          <DirectorAvatarPhotoActions
            hidden
            onPickerReady={(pickPhoto) => {
              photoPickerRef.current = pickPhoto;
            }}
            onBusyChange={setIsUploadingPhoto}
          />
          <View style={styles.profileHandleRow}>
            <Text style={styles.profileHandle} numberOfLines={1}>
              @{user?.username || "Director"}
            </Text>
            <TouchableOpacity
              style={styles.editHandleButton}
              onPress={() => {
                setEditedHandle(user?.username || "");
                setIsHandleModalOpen(true);
              }}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Edit Director handle"
            >
              <Pencil size={17} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

          {session?.user?.email ? (
            <Text style={styles.profileEmail} numberOfLines={1}>
              {session.user.email}
            </Text>
          ) : null}

          <View style={styles.statusBadgeWrap}>
            <ShieldCheck
              size={12}
              color={THEME.colors.accentCyan}
              style={{ marginRight: 4 }}
            />
            <Text style={styles.statusBadgeText}>
              {session?.user && !session.user.is_anonymous
                ? "VERIFIED DIRECTOR"
                : "GUEST DIRECTOR"}
            </Text>
          </View>

          <TouchableOpacity
            onPress={handleChooseProfilePhoto}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Change profile photo"
          >
            <Text style={styles.changeProfilePhotoText}>Change Photo</Text>
          </TouchableOpacity>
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
              <Text style={styles.creditsBannerTitle}>
                Get Production Credits
              </Text>
              <Text style={styles.creditsBannerSub}>
                Unlock AI video renders
              </Text>
            </View>
          </View>
          <ChevronRight size={18} color={THEME.colors.textMuted} />
        </TouchableOpacity>

        {/* Account & Security Section */}
        <View style={styles.settingsGroup}>
          <Text style={styles.settingsGroupTitle}>ACCOUNT & PRIVACY</Text>

          {/* Change Password Button */}
          <TouchableOpacity
            style={styles.settingsItem}
            onPress={handleOpenChangePassword}
            activeOpacity={0.7}
          >
            <View style={styles.settingsItemLeft}>
              <View
                style={[
                  styles.settingsIconWrap,
                  { backgroundColor: "rgba(139, 92, 246, 0.15)" },
                ]}
              >
                <KeyRound size={18} color={THEME.colors.primaryLight} />
              </View>
              <View>
                <Text style={styles.settingsItemTitle}>Change Password</Text>
                <Text style={styles.settingsItemSub}>
                  {!session || session.user?.is_anonymous
                    ? "Sign in to set password"
                    : authProvider === "apple"
                      ? "Managed via Apple ID"
                      : authProvider === "google"
                        ? "Managed via Google"
                        : "Update your account password"}
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={THEME.colors.textMuted} />
          </TouchableOpacity>

          <View style={styles.settingsDivider} />

          {/* Privacy Policy Button */}
          <SafetySettings />
          <TouchableOpacity
            style={styles.settingsItem}
            onPress={() => setIsBlockedUsersOpen(true)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Manage blocked users"
          >
            <View style={styles.settingsItemLeft}>
              <View
                style={[
                  styles.settingsIconWrap,
                  { backgroundColor: "rgba(239, 68, 68, 0.12)" },
                ]}
              >
                <Shield size={18} color="#F87171" />
              </View>
              <View>
                <Text style={styles.settingsItemTitle}>Blocked Users</Text>
                <Text style={styles.settingsItemSub}>
                  Review blocks or allow someone to rejoin your crews
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={THEME.colors.textMuted} />
          </TouchableOpacity>
          <View style={styles.settingsDivider} />
          <TouchableOpacity
            style={styles.settingsItem}
            onPress={handleOpenPrivacyPolicy}
            activeOpacity={0.7}
          >
            <View style={styles.settingsItemLeft}>
              <View
                style={[
                  styles.settingsIconWrap,
                  { backgroundColor: "rgba(6, 182, 212, 0.15)" },
                ]}
              >
                <Shield size={18} color={THEME.colors.accentCyan} />
              </View>
              <View>
                <Text style={styles.settingsItemTitle}>Privacy Policy</Text>
                <Text style={styles.settingsItemSub}>
                  Read our user data & privacy terms
                </Text>
              </View>
            </View>
            <ExternalLink size={16} color={THEME.colors.accentCyan} />
          </TouchableOpacity>

          <View style={styles.settingsDivider} />

          {/* Switch Account / Sign Out Button */}
          <TouchableOpacity
            style={styles.settingsItem}
            onPress={handleSignOut}
            activeOpacity={0.7}
          >
            <View style={styles.settingsItemLeft}>
              <View
                style={[
                  styles.settingsIconWrap,
                  { backgroundColor: "rgba(239, 68, 68, 0.12)" },
                ]}
              >
                <LogOut size={18} color="#EF4444" />
              </View>
              <View>
                <Text style={[styles.settingsItemTitle, { color: "#EF4444" }]}>
                  Switch Account / Sign Out
                </Text>
                <Text style={styles.settingsItemSub}>
                  Log out of this device
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={THEME.colors.textMuted} />
          </TouchableOpacity>
        </View>

        {/* Danger Zone: Account Deletion */}
        <View style={styles.dangerZoneCard}>
          <TouchableOpacity
            style={styles.deleteAccountBtn}
            onPress={handleDeleteAccount}
            activeOpacity={0.8}
            disabled={isDeletingAccount}
          >
            {isDeletingAccount ? (
              <ActivityIndicator
                size="small"
                color="#EF4444"
                style={{ marginRight: 8 }}
              />
            ) : (
              <Trash2 size={16} color="#EF4444" style={{ marginRight: 8 }} />
            )}
            <Text style={styles.deleteAccountText}>
              {isDeletingAccount ? "Deleting Account..." : "Delete Account"}
            </Text>
          </TouchableOpacity>
          <Text style={styles.deleteAccountSubtext}>
            Permanently erases all your director records, rooms, and credits.
            This action cannot be undone.
          </Text>
          <TouchableOpacity
            style={styles.deleteAccountRequestLink}
            onPress={() => void handleOpenAccountDeletionRequest()}
            activeOpacity={0.7}
            accessibilityRole="link"
            accessibilityLabel="Request account deletion online"
          >
            <Text style={styles.deleteAccountRequestText}>
              Can’t access the app? Request deletion online
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

      {session?.user?.is_anonymous && (
        <View
          style={[
            styles.saveGuestDock,
            { paddingBottom: Math.max(insets.bottom > 0 ? 8 : 0, 8) },
          ]}
        >
          <TouchableOpacity
            style={styles.saveGuestButton}
            onPress={() => setIsLinkingGuest(true)}
            activeOpacity={0.85}
          >
            <ShieldCheck size={17} color="#FFF" />
            <View>
              <Text style={styles.saveGuestButtonText}>Save guest account</Text>
              <Text style={styles.saveGuestHint}>
                Link email, Apple or Google
              </Text>
            </View>
          </TouchableOpacity>
        </View>
      )}

      <Modal
        visible={isHandleModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsHandleModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.modalDialog}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Director Handle</Text>
              <TouchableOpacity
                onPress={() => setIsHandleModalOpen(false)}
                disabled={isSavingHandle}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <X size={20} color={THEME.colors.textMuted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSubtitle}>
              Choose the name shown on your profile.
            </Text>
            <View style={styles.modalInputWrap}>
              <Text style={styles.handleAtSign}>@</Text>
              <TextInput
                style={styles.modalInput}
                value={editedHandle}
                onChangeText={setEditedHandle}
                placeholder="Director"
                placeholderTextColor={THEME.colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={30}
                returnKeyType="done"
                onSubmitEditing={() => void handleSaveHandle()}
              />
            </View>
            <View style={styles.modalActionsRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setIsHandleModalOpen(false)}
                activeOpacity={0.8}
                disabled={isSavingHandle}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalSubmitBtn}
                onPress={() => void handleSaveHandle()}
                activeOpacity={0.8}
                disabled={isSavingHandle}
              >
                {isSavingHandle ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.modalSubmitBtnText}>Save Handle</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Change Password Modal */}
      <Modal
        visible={isPasswordModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsPasswordModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.modalDialog}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderTitleRow}>
                <View
                  style={[
                    styles.settingsIconWrap,
                    {
                      backgroundColor: "rgba(139, 92, 246, 0.15)",
                      marginRight: 10,
                    },
                  ]}
                >
                  <KeyRound size={18} color={THEME.colors.primaryLight} />
                </View>
                <Text style={styles.modalTitle}>Change Password</Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsPasswordModalOpen(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <X size={20} color={THEME.colors.textMuted} />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSubtitle}>
              Enter your new password below. It must be at least 6 characters
              long.
            </Text>

            {passwordError ? (
              <View style={styles.modalErrorBox}>
                <Text style={styles.modalErrorText}>{passwordError}</Text>
              </View>
            ) : null}

            <View style={styles.modalInputWrap}>
              <Lock
                size={16}
                color={THEME.colors.textMuted}
                style={{ marginRight: 10 }}
              />
              <TextInput
                style={styles.modalInput}
                placeholder="New Password"
                placeholderTextColor={THEME.colors.textDim}
                secureTextEntry
                value={newPassword}
                onChangeText={setNewPassword}
                autoCapitalize="none"
              />
            </View>

            <View style={styles.modalInputWrap}>
              <Lock
                size={16}
                color={THEME.colors.textMuted}
                style={{ marginRight: 10 }}
              />
              <TextInput
                style={styles.modalInput}
                placeholder="Confirm New Password"
                placeholderTextColor={THEME.colors.textDim}
                secureTextEntry
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                autoCapitalize="none"
              />
            </View>

            <View style={styles.modalActionsRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setIsPasswordModalOpen(false)}
                activeOpacity={0.8}
                disabled={isChangingPassword}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalSubmitBtn}
                onPress={handleSubmitPasswordChange}
                activeOpacity={0.8}
                disabled={isChangingPassword}
              >
                {isChangingPassword ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.modalSubmitBtnText}>Update Password</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 12,
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    zIndex: 100,
    elevation: 10,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexShrink: 1,
    marginRight: 10,
  },
  profileIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.3)",
  },
  profileTopBarAvatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
  },
  headerTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
  },
  headerSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 112,
  },
  saveGuestDock: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: THEME.colors.background,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
  },
  saveGuestButton: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.primary,
  },
  saveGuestButtonText: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  saveGuestHint: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 10,
    marginTop: 2,
  },
  heroProfileCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 20,
    paddingBottom: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 16,
  },
  avatarGlowWrap: {
    padding: 4,
    borderRadius: 50,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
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
  avatarUploadingOverlay: {
    position: "absolute",
    top: 4,
    right: 4,
    bottom: 4,
    left: 4,
    borderRadius: 40,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.58)",
  },
  avatarUploadingText: {
    color: "#FFF",
    fontSize: 10,
    fontWeight: "700",
    marginTop: 4,
  },
  profileHandle: {
    color: "#FFF",
    fontSize: 19,
    fontWeight: "800",
    maxWidth: "88%",
    marginBottom: 8,
  },
  profileHandleRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "center",
    gap: 7,
    marginBottom: 0,
  },
  profileEmail: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    textAlign: "center",
    marginTop: -2,
    marginBottom: 8,
    maxWidth: "100%",
  },
  editHandleButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    backgroundColor: THEME.colors.surfaceSubtle,
    transform: [{ translateY: 2 }],
  },
  statusBadgeWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(6, 182, 212, 0.1)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: "rgba(6, 182, 212, 0.25)",
    marginBottom: 8,
  },
  statusBadgeText: {
    color: THEME.colors.accentCyan,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  changeProfilePhotoText: {
    color: THEME.colors.primaryLight,
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 1,
    marginBottom: 4,
  },
  profilePhotoHint: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    textAlign: "center",
    lineHeight: 15,
    marginHorizontal: 12,
    marginBottom: 4,
  },
  creditsBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: THEME.colors.surface,
    padding: 14,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
    marginBottom: 16,
  },
  creditsBannerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  zapIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  creditsBannerTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 2,
  },
  creditsBannerSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
  },
  settingsGroup: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 16,
    overflow: "hidden",
  },
  settingsGroupTitle: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  settingsItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  settingsItemLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  settingsIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  settingsItemTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 2,
  },
  settingsItemSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
  },
  settingsDivider: {
    height: 1,
    backgroundColor: THEME.colors.border,
    marginLeft: 64,
  },
  dangerZoneCard: {
    backgroundColor: "rgba(239, 68, 68, 0.05)",
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.25)",
    padding: 16,
    alignItems: "center",
    marginBottom: 14,
  },
  deleteAccountBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
    paddingVertical: 12,
    backgroundColor: "rgba(239, 68, 68, 0.12)",
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.35)",
    marginBottom: 8,
  },
  deleteAccountText: {
    color: "#EF4444",
    fontSize: 14,
    fontWeight: "700",
  },
  deleteAccountSubtext: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    textAlign: "center",
    lineHeight: 15,
  },
  deleteAccountRequestLink: {
    marginTop: 12,
    paddingVertical: 4,
  },
  deleteAccountRequestText: {
    color: THEME.colors.primaryLight,
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
    textDecorationLine: "underline",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalDialog: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  modalHeaderTitleRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  modalTitle: {
    color: "#FFF",
    fontSize: 17,
    fontWeight: "800",
  },
  modalSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 16,
  },
  modalErrorBox: {
    backgroundColor: "rgba(239, 68, 68, 0.15)",
    borderWidth: 1,
    borderColor: "#EF4444",
    borderRadius: THEME.radius.sm,
    padding: 10,
    marginBottom: 12,
  },
  modalErrorText: {
    color: "#EF4444",
    fontSize: 12,
    textAlign: "center",
  },
  modalInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    height: 46,
    marginBottom: 12,
  },
  modalInput: {
    flex: 1,
    color: "#FFF",
    fontSize: 14,
  },
  handleAtSign: {
    color: THEME.colors.textMuted,
    fontSize: 15,
    marginRight: 8,
  },
  modalActionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 6,
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  modalCancelBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 14,
    fontWeight: "600",
  },
  modalSubmitBtn: {
    flex: 1.4,
    height: 44,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  modalSubmitBtnText: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
});
