// JoinRoomAuthModal: In-room check-in modal for invited users (Sign In, Sign Up, or Join as Guest)
import React, { useState } from "react";
import {
  Modal,
  Alert,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from "react-native";
import {
  Film,
  User,
  Mail,
  Lock,
  Sparkles,
  X,
  ArrowRight,
  Eye,
  EyeOff,
} from "lucide-react-native";
import { useAuthStore } from "../stores/authStore";
import { useRoomStore } from "../stores/roomStore";
import { StoryRoom } from "../types";
import { THEME } from "../constants/theme";

interface JoinRoomAuthModalProps {
  visible: boolean;
  room: StoryRoom;
  onClose: () => void;
  onSuccess?: () => void;
}

type AuthTab = "guest" | "signin" | "signup";

export const JoinRoomAuthModal: React.FC<JoinRoomAuthModalProps> = ({
  visible,
  room,
  onClose,
  onSuccess,
}) => {
  const {
    user,
    signInAsGuest,
    updateProfile,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signInWithApple,
  } = useAuthStore();
  const { joinRoomById } = useRoomStore();

  const [activeTab, setActiveTab] = useState<AuthTab>("guest");
  const [guestName, setGuestName] = useState(
    user?.username || "Guest Director",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const completeJoin = async () => {
    const joined = await joinRoomById(room.id);
    if (joined) {
      onSuccess?.();
      onClose();
    } else {
      const message = useRoomStore.getState().error;
      if (message?.startsWith("JOIN_REQUEST_PENDING:")) {
        Alert.alert("Join request sent", "An existing crew member must approve your request. Your crew will appear after approval.");
        onClose();
      } else {
        setErrorMsg(message || "Unable to join this crew.");
      }
    }
  };

  const handleJoinAsGuest = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (!user) {
        await signInAsGuest();
      }
      if (guestName.trim()) {
        await updateProfile({ username: guestName.trim() });
      }
      await completeJoin();
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to join as guest");
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async () => {
    if (!email.trim() || !password.trim()) {
      setErrorMsg("Please enter email and password");
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const ok = await signInWithEmail(email.trim(), password.trim());
      if (ok) {
        await completeJoin();
      } else {
        setErrorMsg("Invalid email or password");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Sign in failed");
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async () => {
    if (!email.trim() || !password.trim() || !username.trim()) {
      setErrorMsg("Please complete all fields");
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const ok = await signUpWithEmail(
        email.trim(),
        password.trim(),
        username.trim(),
      );
      if (ok) {
        await completeJoin();
      } else {
        setErrorMsg("Could not register account");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Sign up failed");
    } finally {
      setLoading(false);
    }
  };

  const handleSocialAuth = async (provider: "google" | "apple") => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const ok =
        provider === "google"
          ? await signInWithGoogle()
          : await signInWithApple();
      if (ok) {
        await completeJoin();
      }
    } catch (err: any) {
      setErrorMsg(err.message || `Failed to sign in with ${provider}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.container}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.badgeRow}>
              <View style={styles.badge}>
                <Film size={14} color="#8B5CF6" />
              </View>
              <Text style={styles.modalTitle}>Join Film Set</Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              activeOpacity={0.7}
            >
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

          {/* Room Banner */}
          <View style={styles.roomBanner}>
            <Text style={styles.roomBannerLabel}>INVITATION TO DIRECT</Text>
            <Text style={styles.roomBannerTitle} numberOfLines={1}>
              "{room.title}"
            </Text>
            <Text style={styles.roomBannerSubtitle}>
              {room.project_type === "friends_highlights"
                ? "⭐ Friends Highlights • Single/Multi-Character Cuts"
                : room.project_type === "friend_scene"
                  ? "🎬 25s Friend-Scene • Four 5-second scenes"
                : `🎬 ${room.scene_count === 4 ? 25 : 19}s Continuous Micro-Scene • ${room.scene_count === 4 ? 4 : 3} Scenes • Voice & Lip-Sync`}
            </Text>
          </View>

          {/* Tabs: Guest / Sign In / Sign Up */}
          <View style={styles.tabBar}>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeTab === "guest" && styles.tabBtnActive,
              ]}
              onPress={() => {
                setActiveTab("guest");
                setErrorMsg(null);
              }}
              activeOpacity={0.8}
            >
              <Sparkles
                size={13}
                color={activeTab === "guest" ? "#FFF" : THEME.colors.textMuted}
                style={{ marginRight: 4 }}
              />
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === "guest" && styles.tabBtnTextActive,
                ]}
              >
                Guest (Fast)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeTab === "signin" && styles.tabBtnActive,
              ]}
              onPress={() => {
                setActiveTab("signin");
                setErrorMsg(null);
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === "signin" && styles.tabBtnTextActive,
                ]}
              >
                Sign In
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeTab === "signup" && styles.tabBtnActive,
              ]}
              onPress={() => {
                setActiveTab("signup");
                setErrorMsg(null);
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.tabBtnText,
                  activeTab === "signup" && styles.tabBtnTextActive,
                ]}
              >
                Sign Up
              </Text>
            </TouchableOpacity>
          </View>

          {/* Error notification */}
          {errorMsg ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.bodyContent}
          >
            {/* Guest Tab Content */}
            {activeTab === "guest" && (
              <View>
                <Text style={styles.inputLabel}>
                  Choose Your Director Nickname
                </Text>
                <View style={styles.inputWrap}>
                  <User
                    size={16}
                    color={THEME.colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Director Sarah"
                    placeholderTextColor={THEME.colors.textDim}
                    value={guestName}
                    onChangeText={setGuestName}
                    autoCapitalize="words"
                  />
                </View>

                <Text style={styles.helperText}>
                  ✨ 0-friction access. Start co-directing immediately. You can
                  register an account later to keep your projects across devices.
                </Text>

                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleJoinAsGuest}
                  activeOpacity={0.8}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <>
                      <Text style={styles.primaryBtnText}>
                        Join Set as Guest
                      </Text>
                      <ArrowRight
                        size={16}
                        color="#FFF"
                        style={{ marginLeft: 6 }}
                      />
                    </>
                  )}
                </TouchableOpacity>
              </View>
            )}

            {/* Sign In Tab Content */}
            {activeTab === "signin" && (
              <View>
                <Text style={styles.inputLabel}>Account Email</Text>
                <View style={styles.inputWrap}>
                  <Mail
                    size={16}
                    color={THEME.colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="director@example.com"
                    placeholderTextColor={THEME.colors.textDim}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                </View>

                <Text style={styles.inputLabel}>Password</Text>
                <View style={styles.inputWrap}>
                  <Lock
                    size={16}
                    color={THEME.colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Enter password"
                    placeholderTextColor={THEME.colors.textDim}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!passwordVisible}
                  />
                  <TouchableOpacity
                    style={styles.passwordToggle}
                    onPress={() => setPasswordVisible((visible) => !visible)}
                    accessibilityRole="button"
                    accessibilityLabel={passwordVisible ? "Hide password" : "Show password"}
                    hitSlop={8}
                  >
                    {passwordVisible ? (
                      <EyeOff size={16} color={THEME.colors.textMuted} />
                    ) : (
                      <Eye size={16} color={THEME.colors.textMuted} />
                    )}
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleSignIn}
                  activeOpacity={0.8}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <>
                      <Text style={styles.primaryBtnText}>
                        Sign In & Enter Room
                      </Text>
                      <ArrowRight
                        size={16}
                        color="#FFF"
                        style={{ marginLeft: 6 }}
                      />
                    </>
                  )}
                </TouchableOpacity>

                <View style={styles.socialRow}>
                  <TouchableOpacity
                    style={styles.socialBtn}
                    onPress={() => handleSocialAuth("google")}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.socialBtnText}>Google</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.socialBtn}
                    onPress={() => handleSocialAuth("apple")}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.socialBtnText}>Apple ID</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Sign Up Tab Content */}
            {activeTab === "signup" && (
              <View>
                <Text style={styles.inputLabel}>Director Handle</Text>
                <View style={styles.inputWrap}>
                  <User
                    size={16}
                    color={THEME.colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Nolan"
                    placeholderTextColor={THEME.colors.textDim}
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                  />
                </View>

                <Text style={styles.inputLabel}>Email</Text>
                <View style={styles.inputWrap}>
                  <Mail
                    size={16}
                    color={THEME.colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="director@example.com"
                    placeholderTextColor={THEME.colors.textDim}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                </View>

                <Text style={styles.inputLabel}>Password</Text>
                <View style={styles.inputWrap}>
                  <Lock
                    size={16}
                    color={THEME.colors.textMuted}
                    style={styles.inputIcon}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Create password"
                    placeholderTextColor={THEME.colors.textDim}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!passwordVisible}
                  />
                  <TouchableOpacity
                    style={styles.passwordToggle}
                    onPress={() => setPasswordVisible((visible) => !visible)}
                    accessibilityRole="button"
                    accessibilityLabel={passwordVisible ? "Hide password" : "Show password"}
                    hitSlop={8}
                  >
                    {passwordVisible ? (
                      <EyeOff size={16} color={THEME.colors.textMuted} />
                    ) : (
                      <Eye size={16} color={THEME.colors.textMuted} />
                    )}
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleSignUp}
                  activeOpacity={0.8}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFF" />
                  ) : (
                    <>
                      <Text style={styles.primaryBtnText}>
                        Create Account & Join
                      </Text>
                      <ArrowRight
                        size={16}
                        color="#FFF"
                        style={{ marginLeft: 6 }}
                      />
                    </>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  container: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.3)",
    padding: 20,
    maxHeight: "90%",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  badge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  modalTitle: {
    color: "#FFF",
    fontSize: 17,
    fontWeight: "700",
  },
  closeBtn: {
    padding: 4,
  },
  roomBanner: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 16,
  },
  roomBannerLabel: {
    color: "#F59E0B",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  roomBannerTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 2,
  },
  roomBannerSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  tabBar: {
    flexDirection: "row",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 3,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  tabBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    borderRadius: THEME.radius.sm,
  },
  tabBtnActive: {
    backgroundColor: THEME.colors.primary,
  },
  tabBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: "600",
  },
  tabBtnTextActive: {
    color: "#FFF",
    fontWeight: "700",
  },
  errorBox: {
    backgroundColor: "rgba(239, 68, 68, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.4)",
    borderRadius: THEME.radius.sm,
    padding: 8,
    marginBottom: 12,
  },
  errorText: {
    color: "#FCA5A5",
    fontSize: 12,
    textAlign: "center",
  },
  bodyContent: {
    paddingBottom: 4,
  },
  inputLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 6,
    marginTop: 6,
  },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    marginBottom: 10,
    height: 44,
  },
  inputIcon: {
    marginRight: 8,
  },
  passwordToggle: {
    padding: 4,
    marginLeft: 6,
  },
  input: {
    flex: 1,
    color: "#FFF",
    fontSize: 13,
  },
  helperText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 16,
    marginVertical: 8,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    paddingVertical: 12,
    marginTop: 10,
  },
  primaryBtnText: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  socialRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  socialBtn: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingVertical: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  socialBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "600",
  },
});
