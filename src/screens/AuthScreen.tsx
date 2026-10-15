// AuthScreen: Email, Password, Google, Apple ID account access
import React, { useState } from "react";
import {
  View,
  Alert,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Image,
  Linking,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import {
  Film,
  Mail,
  Lock,
  User,
  X,
  Eye,
  EyeOff,
} from "lucide-react-native";
import { useAuthStore } from "../stores/authStore";
import { THEME } from "../constants/theme";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LegalDocumentModal, type LegalDocumentKey } from "../components/LegalDocumentModal";
import { useLegalAgreementStore } from "../stores/legalAgreementStore";

interface AuthScreenProps {
  onAuthenticated: () => void;
  mode?: "default" | "linkGuest";
  onCancel?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onAuthenticated,
  mode = "default",
  onCancel,
}) => {
  const insets = useSafeAreaInsets();
  const linkingGuest = mode === "linkGuest";
  const [isSignUp, setIsSignUp] = useState(
    linkingGuest || !!useAuthStore.getState().session?.user?.is_anonymous,
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [username, setUsername] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legalDocument, setLegalDocument] = useState<LegalDocumentKey | null>(null);
  const requiresAgreementBeforeAuth = linkingGuest || isSignUp;

  const {
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signInWithApple,
    isLoading,
    error,
  } = useAuthStore();

  const handleEmailAuth = async () => {
    if ((requiresAgreementBeforeAuth && !acceptedTerms) || isLoading) return;
    if (!email || (!password && !linkingGuest)) return;
    let ok = false;
    if (linkingGuest || isSignUp) {
      ok = await signUpWithEmail(email, password, username || "Director");
    } else {
      ok = await signInWithEmail(email, password);
    }
    if (ok) {
      if (acceptedTerms) await rememberAgreement();
      if (linkingGuest)
        Alert.alert(
          "Check your email",
          "Open the verification link to save this guest account. Then set a password from Profile. Your projects and credits stay with this account.",
        );
      onAuthenticated();
    }
  };

  const handleGoogle = async () => {
    if (isLoading) return;
    const ok = await signInWithGoogle();
    if (ok) { if (acceptedTerms) await rememberAgreement(); onAuthenticated(); }
  };

  const handleApple = async () => {
    if (isLoading) return;
    const ok = await signInWithApple();
    if (ok) { if (acceptedTerms) await rememberAgreement(); onAuthenticated(); }
  };

  const rememberAgreement = async () => {
    const accountId = useAuthStore.getState().session?.user?.id;
    if (!accountId) return;
    try { await useLegalAgreementStore.getState().accept(accountId); }
    catch { /* The signed-in agreement gate will request acknowledgment again. */ }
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

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: insets.top + 56 },
        ]}
        keyboardShouldPersistTaps="handled"
        bounces={true}
        alwaysBounceVertical={true}
        showsVerticalScrollIndicator={true}
      >
        {linkingGuest && onCancel && (
          <TouchableOpacity
            style={styles.linkClose}
            onPress={onCancel}
            accessibilityLabel="Close account linking"
          >
            <X size={22} color={THEME.colors.textMuted} />
          </TouchableOpacity>
        )}
        {/* Cinema Brand Header */}
        <View style={styles.brandHeader}>
          <View style={styles.logoBadge}>
            <Image
              source={require("../../assets/icon.png")}
              style={styles.brandLogo}
              resizeMode="cover"
            />
          </View>
          <Text style={[styles.brandTitle, linkingGuest && styles.linkTitle]}>
            {linkingGuest ? "SAVE YOUR ACCOUNT" : "DIRECTMEMOIR"}
          </Text>
          <Text style={styles.brandSubtitle}>
            {linkingGuest
              ? "Link a sign-in method to keep your guest projects when you change devices."
              : "Collaborative AI Short Films With Friends"}
          </Text>
        </View>

        {/* Error notification */}
        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {/* Form Container */}
        <View style={styles.formContainer}>
          {isSignUp && !linkingGuest && (
            <View style={styles.inputWrap}>
              <User
                size={18}
                color={THEME.colors.textMuted}
                style={styles.inputIcon}
              />
              <TextInput
                style={styles.input}
                placeholder="Director Handle (e.g. Quentin)"
                placeholderTextColor={THEME.colors.textDim}
                value={username}
                onChangeText={setUsername}
                autoCapitalize="none"
              />
            </View>
          )}

          <View style={styles.inputWrap}>
            <Mail
              size={18}
              color={THEME.colors.textMuted}
              style={styles.inputIcon}
            />
            <TextInput
              style={styles.input}
              placeholder="Email address"
              placeholderTextColor={THEME.colors.textDim}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
            />
          </View>

          {!linkingGuest &&
            !(
              isSignUp && useAuthStore.getState().session?.user?.is_anonymous
            ) && (
              <View style={styles.inputWrap}>
                <Lock
                  size={18}
                  color={THEME.colors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Password"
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
                    <EyeOff size={18} color={THEME.colors.textMuted} />
                  ) : (
                    <Eye size={18} color={THEME.colors.textMuted} />
                  )}
                </TouchableOpacity>
              </View>
            )}

          <View style={styles.privacyRow}>
            <TouchableOpacity
              style={styles.checkboxButton}
              onPress={() => setAcceptedTerms(value => !value)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: acceptedTerms }}
              accessibilityLabel="I am at least 18 and of legal age of majority, agree to the Terms of Service and Copyright and IP Policy, and acknowledge the Privacy Policy"
              activeOpacity={0.75}
            >
              <View style={[styles.checkboxBox, acceptedTerms && styles.checkboxBoxChecked]}>
                {acceptedTerms ? <Text style={styles.checkboxTick}>✓</Text> : null}
              </View>
            </TouchableOpacity>
            <Text style={styles.privacyNoticeText}>
              <Text>I’m 18+ and agree to </Text>
              <Text style={styles.privacyLinkText} onPress={() => setLegalDocument("terms")}>Terms</Text>
              <Text>, </Text>
              <Text style={styles.privacyLinkText} onPress={() => setLegalDocument("ip")}>Copyright &amp; IP</Text>
              <Text>, and acknowledge the </Text>
              <Text style={styles.privacyLinkText} onPress={() => void handleOpenPrivacyPolicy()}>Privacy Policy</Text>
              <Text>.</Text>
            </Text>
          </View>
          {!requiresAgreementBeforeAuth && !acceptedTerms ? (
            <Text style={styles.agreementHint}>If you’ve agreed on this device, you won’t be asked again unless the terms change.</Text>
          ) : null}

          {/* Primary Action Button */}
          <TouchableOpacity
            style={[styles.primaryBtn, ((requiresAgreementBeforeAuth && !acceptedTerms) || isLoading) && styles.disabled]}
            onPress={handleEmailAuth}
            activeOpacity={0.8}
            disabled={isLoading || (requiresAgreementBeforeAuth && !acceptedTerms)}
          >
            {isLoading ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={styles.primaryBtnText}>
                {linkingGuest
                  ? "Send verification email"
                  : isSignUp
                    ? "Create Director Profile"
                    : "Enter Writers Room"}
              </Text>
            )}
          </TouchableOpacity>

          {/* Switch Mode */}
          {!linkingGuest && (
            <TouchableOpacity
              style={styles.switchRow}
              onPress={() => setIsSignUp(!isSignUp)}
            >
              <Text style={styles.switchText}>
                {isSignUp
                  ? "Already have an account? "
                  : "Don't have an account? "}
                <Text style={styles.switchHighlight}>
                  {isSignUp ? "Sign In" : "Create One"}
                </Text>
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Divider */}
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>
            {linkingGuest ? "OR LINK WITH" : "OR CONTINUE WITH"}
          </Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Social Logins */}
        <View style={styles.socialRow}>
          <TouchableOpacity
            style={[styles.socialBtn, isLoading && styles.disabled]}
            onPress={handleGoogle}
            disabled={isLoading}
            activeOpacity={0.8}
          >
            <Text style={styles.socialBtnText}>Google</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.socialBtn, isLoading && styles.disabled]}
            onPress={handleApple}
            disabled={isLoading}
            activeOpacity={0.8}
          >
            <Text style={styles.socialBtnText}>Apple ID</Text>
          </TouchableOpacity>
        </View>

      </ScrollView>
      <LegalDocumentModal document={legalDocument} onClose={() => setLegalDocument(null)} />
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: Platform.OS === "ios" ? 76 : 52,
    paddingBottom: 48,
  },
  linkClose: {
    alignSelf: "flex-end",
    padding: 8,
  },
  linkTitle: {
    fontSize: 22,
    letterSpacing: 1,
    textAlign: "center",
  },
  brandHeader: {
    alignItems: "center",
    marginTop: 14,
    marginBottom: 28,
  },
  logoBadge: {
    width: 76,
    height: 76,
    borderRadius: 22,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
    borderWidth: 1.5,
    borderColor: "rgba(139, 92, 246, 0.4)",
    shadowColor: "#8B5CF6",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  brandLogo: {
    width: "100%",
    height: "100%",
  },
  brandTitle: {
    color: "#FFF",
    fontSize: 28,
    fontWeight: "900",
    letterSpacing: 4,
    marginBottom: 6,
  },
  brandSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    textAlign: "center",
    marginBottom: 14,
  },
  errorBox: {
    backgroundColor: "rgba(239, 68, 68, 0.15)",
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#EF4444",
  },
  errorText: {
    color: "#EF4444",
    fontSize: 12,
    textAlign: "center",
  },
  formContainer: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    height: 48,
  },
  inputIcon: {
    marginRight: 10,
  },
  passwordToggle: {
    padding: 4,
    marginLeft: 6,
  },
  input: {
    flex: 1,
    color: "#FFF",
    fontSize: 14,
  },
  primaryBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  primaryBtnText: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
  },
  switchRow: {
    alignItems: "center",
    marginTop: 14,
  },
  switchText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
  },
  switchHighlight: {
    color: THEME.colors.primaryLight,
    fontWeight: "700",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 20,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: THEME.colors.border,
  },
  dividerText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: "700",
    marginHorizontal: 12,
    letterSpacing: 1,
  },
  socialRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  socialBtn: {
    flex: 0.48,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  socialBtnText: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "600",
  },
  privacyRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 8,
    marginTop: 0,
    paddingHorizontal: 2,
    gap: 8,
  },
  privacyNoticeText: {
    flex: 1,
    color: THEME.colors.textMuted,
    fontSize: 11,
    textAlign: "left",
    lineHeight: 16,
  },
  privacyLinkText: {
    color: THEME.colors.accentCyan,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  checkboxButton: { minWidth: 24, minHeight: 28, alignItems: "center", justifyContent: "flex-start", paddingTop: 2 },
  checkboxBox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: THEME.colors.textMuted, alignItems: "center", justifyContent: "center" },
  checkboxBoxChecked: { backgroundColor: THEME.colors.accentCyan, borderColor: THEME.colors.accentCyan },
  checkboxTick: { color: THEME.colors.background, fontSize: 13, lineHeight: 15, fontWeight: "900" },
  agreementHint: { color: THEME.colors.textDim, fontSize: 10, lineHeight: 14, marginTop: -3, marginBottom: 8, marginLeft: 30 },
  disabled: { opacity: 0.45 },
});
