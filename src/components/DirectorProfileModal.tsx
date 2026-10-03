import React, { useState, useRef, useEffect } from "react";
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Image,
  Alert,
  Animated,
  PanResponder,
  Dimensions,
  Linking,
  ActivityIndicator,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import {
  X,
  Check,
  LogOut,
  User,
  Shield,
  ExternalLink,
} from "lucide-react-native";
import { useAuthStore } from "../stores/authStore";
import { THEME } from "../constants/theme";
import { defaultDirectorAvatarUrl } from "../constants/avatar";
import { DirectorAvatarPhotoActions } from "./DirectorAvatarPhotoActions";
import { removeDirectorPhoto } from "../services/removeDirectorPhoto";

const SCREEN_HEIGHT = Dimensions.get("window").height;

interface DirectorProfileModalProps {
  visible?: boolean;
  onClose: () => void;
  onSwitchAccount?: () => void;
}

export const DirectorProfileModal: React.FC<DirectorProfileModalProps> = ({
  visible = true,
  onClose,
  onSwitchAccount,
}) => {
  const user = useAuthStore((s) => s.user);
  const session = useAuthStore((s) => s.session);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const signOut = useAuthStore((s) => s.signOut);
  const deleteAccount = useAuthStore((s) => s.deleteAccount);

  const [username, setUsername] = useState(user?.username || "");
  const [isSaving, setIsSaving] = useState(false);
  const [isRemovingPhoto, setIsRemovingPhoto] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const photoPickerRef = useRef<
    ((source: "camera" | "gallery") => void) | null
  >(null);
  const hasDirectorPhoto = Boolean(
    user?.avatar_url && !user.avatar_url.includes("dicebear.com"),
  );

  // Animation values: backdrop fades in, sheet slides up from bottom
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;

  // Sync state when mounted or user changes
  useEffect(() => {
    if (user) {
      setUsername(user.username);
    }
  }, [user?.username]);

  useEffect(() => {
    if (visible) {
      translateY.setValue(SCREEN_HEIGHT);
      backdropOpacity.setValue(0);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 250,
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 25,
          stiffness: 220,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [visible]);

  const animateDismiss = (callback?: () => void) => {
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: SCREEN_HEIGHT,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start(() => {
      onClose();
      if (callback) callback();
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) =>
        Math.abs(gestureState.dy) > 2,
      onMoveShouldSetPanResponderCapture: (_, gestureState) =>
        Math.abs(gestureState.dy) > 2,
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dy > 0) {
          translateY.setValue(gestureState.dy);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 80 || gestureState.vy > 0.5) {
          animateDismiss();
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            damping: 22,
            stiffness: 220,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateY, {
          toValue: 0,
          damping: 22,
          stiffness: 220,
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  const handleSave = async () => {
    if (!username.trim()) {
      Alert.alert("Invalid Handle", "Please enter a valid Director handle.");
      return;
    }
    setIsSaving(true);
    const saved = await updateProfile({
      username: username.trim(),
    });
    setIsSaving(false);
    if (saved) animateDismiss();
    else
      Alert.alert(
        "Update Failed",
        "Could not save your Director handle. Please try again.",
      );
  };

  const handleChoosePhoto = () => {
    const options: NonNullable<Parameters<typeof Alert.alert>[2]> = [
      {
        text: "Snap Camera",
        onPress: () => photoPickerRef.current?.("camera"),
      },
      {
        text: "Photo Gallery",
        onPress: () => photoPickerRef.current?.("gallery"),
      },
    ];
    if (hasDirectorPhoto) {
      options.push({
        text: "Remove Photo",
        style: "destructive",
        onPress: () => void handleRemovePhoto(),
      });
    }
    options.push({ text: "Cancel", style: "cancel" });
    Alert.alert("Change Photo", "Choose how to update your photo.", options);
  };

  const handleRemovePhoto = async () => {
    if (isRemovingPhoto) return;
    setIsRemovingPhoto(true);
    try {
      const removed = await removeDirectorPhoto();
      if (!removed) Alert.alert("Could Not Remove Photo", "Please try again.");
    } catch (error) {
      console.warn("Failed to remove Director photo:", error);
      Alert.alert(
        "Photo Removed",
        "Your profile photo was removed, but a saved scene reference could not be updated. Please reopen the room and check the visual character reference.",
      );
    } finally {
      setIsRemovingPhoto(false);
    }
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
    } catch (e) {
      await Linking.openURL(url).catch(() => {});
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      "Delete Account",
      "Are you sure you want to permanently delete your account? All your data, profile, and credits will be erased immediately. This action cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Permanently",
          style: "destructive",
          onPress: async () => {
            const ok = await deleteAccount();
            if (ok) {
              animateDismiss(() => {
                if (onSwitchAccount) {
                  onSwitchAccount();
                }
              });
            } else {
              Alert.alert("Error", "Failed to delete account.");
            }
          },
        },
      ],
    );
  };

  const handleSignOut = async () => {
    if (session?.user?.is_anonymous) {
      animateDismiss(() => onSwitchAccount?.());
      return;
    }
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
            animateDismiss(() => {
              if (onSwitchAccount) {
                onSwitchAccount();
              }
            });
          },
        },
      ],
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="none"
      transparent
      onRequestClose={() => animateDismiss()}
    >
      <View style={styles.modalOverlay}>
        <Animated.View
          style={[styles.backdropBackground, { opacity: backdropOpacity }]}
        >
          <TouchableOpacity
            style={styles.dismissArea}
            activeOpacity={1}
            onPress={() => animateDismiss()}
          />
        </Animated.View>
        <Animated.View style={[styles.sheet, { transform: [{ translateY }] }]}>
          {/* Swipe Grabber Handle */}
          <View
            {...panResponder.panHandlers}
            style={styles.grabberHandleContainer}
          >
            <View style={styles.grabberBar} />
          </View>

          {/* Top Header */}
          <View style={styles.header}>
            <View style={styles.headerTitleWrap}>
              <View style={styles.iconCircle}>
                <User size={16} color={THEME.colors.primary} />
              </View>
              <Text style={styles.headerTitle}>Director Profile</Text>
            </View>
            <TouchableOpacity
              onPress={() => animateDismiss()}
              style={styles.closeBtn}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

          <View style={styles.scrollContent}>
            {/* Centered Avatar Preview */}
            <View style={styles.previewSection}>
              <TouchableOpacity
                style={styles.avatarGlowWrap}
                onPress={handleChoosePhoto}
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
                  <View
                    pointerEvents="none"
                    style={styles.avatarUploadingOverlay}
                  >
                    <ActivityIndicator size="large" color="#FFF" />
                    <Text style={styles.avatarUploadingText}>
                      {isRemovingPhoto ? "Deleting..." : "Uploading..."}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
              <Text style={styles.previewHandle}>
                @{username || "Director"}
              </Text>
              <View style={styles.badgeWrap}>
                <Text style={styles.accountTypeBadge}>
                  {session?.user && !session.user.is_anonymous
                    ? "AUTHENTICATED DIRECTOR"
                    : "GUEST DIRECTOR"}
                </Text>
              </View>
            </View>

            <View style={styles.photoSection}>
              <DirectorAvatarPhotoActions
                hidden
                onPickerReady={(pickPhoto) => {
                  photoPickerRef.current = pickPhoto;
                }}
                onBusyChange={setIsUploadingPhoto}
              />
              <Text style={styles.photoHint}>
                {hasDirectorPhoto
                  ? "Your selected photo is your Director avatar and your Scene visual reference."
                  : "Choose a clear, front-facing photo that shows your face and upper body for your Director avatar."}
              </Text>
              <TouchableOpacity
                onPress={handleChoosePhoto}
                accessibilityRole="button"
                accessibilityLabel="Change Director photo"
              >
                <Text style={styles.changePhotoText}>Change Photo</Text>
              </TouchableOpacity>
            </View>

            {session?.user?.is_anonymous && (
              <TouchableOpacity
                onPress={() => animateDismiss(() => onSwitchAccount?.())}
              >
                <Text style={styles.accountTypeBadge}>
                  Save guest account — link email, Apple or Google
                </Text>
              </TouchableOpacity>
            )}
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

            {/* Action Buttons */}
            <TouchableOpacity
              style={[styles.saveBtn, isSaving && { opacity: 0.6 }]}
              onPress={handleSave}
              disabled={isSaving}
              activeOpacity={0.8}
            >
              <Check size={18} color="#FFF" style={{ marginRight: 8 }} />
              <Text style={styles.saveBtnText}>
                {isSaving ? "Saving..." : "Update Persona"}
              </Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdropBackground: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
  },
  dismissArea: {
    flex: 1,
  },
  sheet: {
    width: "100%",
    backgroundColor: THEME.colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: THEME.colors.border,
    paddingTop: 8,
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  grabberHandleContainer: {
    width: "100%",
    alignItems: "center",
    paddingTop: 4,
    paddingBottom: 6,
    backgroundColor: "transparent",
  },
  grabberBar: {
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(255, 255, 255, 0.4)",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 4,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 14,
  },
  headerTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#FFF",
  },
  closeBtn: {
    padding: 6,
    borderRadius: THEME.radius.full,
    backgroundColor: THEME.colors.surfaceHighlight,
  },
  scrollContent: {
    paddingBottom: 20,
    alignItems: "center",
  },
  previewSection: {
    alignItems: "center",
    marginBottom: 16,
    width: "100%",
  },
  avatarGlowWrap: {
    padding: 4,
    borderRadius: 48,
    backgroundColor: "rgba(139, 92, 246, 0.12)",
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
  previewHandle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
    marginBottom: 4,
    textAlign: "center",
  },
  badgeWrap: {
    backgroundColor: "rgba(6, 182, 212, 0.1)",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: "rgba(6, 182, 212, 0.25)",
  },
  accountTypeBadge: {
    color: THEME.colors.secondary,
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1,
  },
  sectionCard: {
    width: "100%",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 12,
    overflow: "hidden",
  },
  sectionLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 10,
    fontWeight: "700",
    letterSpacing: 0.8,
    marginBottom: 10,
    textAlign: "center",
  },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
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
    fontWeight: "700",
    marginRight: 4,
  },
  input: {
    flex: 1,
    color: "#FFF",
    fontSize: 15,
  },
  photoSection: { width: "100%", marginBottom: 16 },
  photoHint: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    textAlign: "center",
    marginTop: 8,
  },
  changePhotoText: {
    color: THEME.colors.primaryLight,
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 8,
  },
  saveBtn: {
    width: "100%",
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
    marginBottom: 16,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
  saveBtnText: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
  },
  signOutBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    backgroundColor: "rgba(239, 68, 68, 0.08)",
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.25)",
    marginBottom: 10,
  },
  signOutText: {
    color: "#EF4444",
    fontSize: 13,
    fontWeight: "700",
  },
  privacyPolicyBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    marginBottom: 8,
  },
  privacyPolicyText: {
    color: THEME.colors.accentCyan,
    fontSize: 13,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  deleteAccountBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    backgroundColor: "transparent",
    borderRadius: THEME.radius.md,
  },
  deleteAccountText: {
    color: "#EF4444",
    fontSize: 13,
    fontWeight: "600",
    opacity: 0.85,
  },
});
