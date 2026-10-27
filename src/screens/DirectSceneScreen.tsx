import React, { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowLeft,
  Camera,
  ImagePlus,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import { CreditBadge } from "../components/CreditBadge";
import { THEME } from "../constants/theme";
import { useAuthStore } from "../stores/authStore";
import { useSoloStore } from "../stores/soloStore";
import { usePaywallStore } from "../stores/paywallStore";
import { backgroundJobRequestId } from "../services/backgroundJobs";
import { submitSoloScene, type SoloSubmission } from "../services/soloScenes";
import {
  SOLO_SCENE_LANGUAGES,
  SOLO_SCENE_STYLES,
  type SoloSceneDraft,
  type SoloSceneLanguage,
  type SoloSceneStyle,
} from "../types/solo";

const PROMPT_LIMIT = 1000;
const IDEAS = [
  {
    label: "A tiny adventure",
    prompt:
      "A tiny astronaut steps out of a handmade rocket onto a mossy garden stone. Dewdrops sparkle like distant planets as the camera slowly pushes in.",
  },
  {
    label: "Golden hour",
    prompt:
      "A lone cyclist coasts along a quiet seaside road at golden hour. A warm breeze moves the tall grass while the camera glides alongside.",
  },
  {
    label: "A little magic",
    prompt:
      "A paper crane comes to life on a sunlit desk and gently unfolds its wings. A close-up camera follows it as it lifts into the warm afternoon light.",
  },
];

interface DirectSceneScreenProps {
  initialDraft?: SoloSceneDraft;
  onBack: () => void;
  onSceneSubmitted: () => void;
}

export const DirectSceneScreen: React.FC<DirectSceneScreenProps> = ({
  initialDraft,
  onBack,
  onSceneSubmitted,
}) => {
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((state) => state.user?.id);
  const markSubmitted = useSoloStore((state) => state.markSubmitted);
  const [title, setTitle] = useState(initialDraft?.title ?? "");
  const [prompt, setPrompt] = useState(initialDraft?.prompt ?? "");
  const [style, setStyle] = useState<SoloSceneStyle>(
    initialDraft?.style ?? "Cinematic",
  );
  const [dialogueLanguage, setDialogueLanguage] = useState<SoloSceneLanguage>(
    initialDraft?.dialogueLanguage ?? "English",
  );
  const submitting = useRef(false);
  const mounted = useRef(true);
  const attempt = useRef<(SoloSubmission & { inputKey: string }) | null>(null);
  const [pictureUri, setPictureUri] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const promptInput = useRef<TextInput>(null);
  const busy = isSubmitting || isPicking;
  const valid =
    title.trim().length > 0 &&
    prompt.trim().length >= 10 &&
    Boolean(userId) &&
    !busy;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSubscription = Keyboard.addListener(showEvent, () =>
      setKeyboardVisible(true),
    );
    const hideSubscription = Keyboard.addListener(hideEvent, () =>
      setKeyboardVisible(false),
    );
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const choosePicture = async (camera: boolean) => {
    if (busy) return;
    setIsPicking(true);
    setError(null);
    try {
      if (
        camera &&
        !(await ImagePicker.requestCameraPermissionsAsync()).granted
      ) {
        throw new Error("Allow camera access in Settings to take a picture.");
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"],
        quality: 0.9,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (mounted.current && !result.canceled && result.assets[0]?.uri)
        setPictureUri(result.assets[0].uri);
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not select a picture.",
        );
    } finally {
      if (mounted.current) setIsPicking(false);
    }
  };

  const openPicturePicker = () =>
    Alert.alert("Scene picture", "Choose a picture to animate.", [
      { text: "Take picture", onPress: () => void choosePicture(true) },
      { text: "Choose from library", onPress: () => void choosePicture(false) },
      { text: "Cancel", style: "cancel" },
    ]);

  const confirmUseIdea = (idea: (typeof IDEAS)[number]) => {
    Alert.alert(
      "Replace current prompt?",
      "Using this spark will clear your current prompt and replace it with this scene idea.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Use this idea", onPress: () => setPrompt(idea.prompt) },
      ],
    );
  };

  const handleGenerate = async () => {
    if (!valid || !userId || submitting.current) return;
    submitting.current = true;
    setIsSubmitting(true);
    setError(null);
    setStage("Checking credits…");
    Keyboard.dismiss();
    const draft: SoloSceneDraft = {
      title: title.trim(),
      prompt: prompt.trim(),
      style,
      dialogueLanguage,
    };
    const isCurrentAccount = () => useAuthStore.getState().user?.id === userId;
    try {
      await useAuthStore.getState().refreshProfile();
      if (!isCurrentAccount())
        throw new Error("Your account changed. Reopen Solo to generate.");
      const inputKey = JSON.stringify([userId, draft, pictureUri]);
      if (
        attempt.current?.inputKey !== inputKey &&
        (useAuthStore.getState().user?.credits_balance ?? 0) < 1
      ) {
        usePaywallStore.getState().openPaywall();
        return;
      }
      if (attempt.current?.inputKey !== inputKey)
        attempt.current = { inputKey, sceneId: backgroundJobRequestId() };
      await submitSoloScene(
        draft,
        pictureUri,
        attempt.current,
        (message) => {
          if (mounted.current) setStage(message);
        },
        isCurrentAccount,
      );
      markSubmitted(userId, attempt.current.sceneId, draft);
      if (mounted.current && isCurrentAccount()) onSceneSubmitted();
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not start rendering. Please try again.",
        );
      if (isCurrentAccount()) void useSoloStore.getState().refresh(userId);
    } finally {
      submitting.current = false;
      if (mounted.current) {
        setIsSubmitting(false);
        setStage("");
      }
    }
  };

  return (
    <View style={styles.container}>
      <View
        style={[styles.topBar, { paddingTop: Math.max(insets.top + 8, 54) }]}
      >
        <TouchableOpacity
          onPress={onBack}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel="Back to Solo"
        >
          <ArrowLeft size={23} color={THEME.colors.text} />
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Direct Scene</Text>
        <CreditBadge />
      </View>

      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View style={styles.labelRow}>
            <Text style={styles.label}>Scene title</Text>
          </View>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Give your moment a name"
            placeholderTextColor={THEME.colors.textDim}
            style={styles.titleInput}
            maxLength={80}
            returnKeyType="next"
            onSubmitEditing={() => promptInput.current?.focus()}
            accessibilityLabel="Scene title, required"
            editable={!busy}
          />

          <View style={styles.labelRow}>
            <Text style={styles.label}>Picture</Text>
            <Text style={styles.pictureOptional}>Optional</Text>
          </View>
          {pictureUri ? (
            <View style={styles.picturePreview}>
              <Image
                source={{ uri: pictureUri }}
                style={styles.pictureImage}
                resizeMode="contain"
              />
              <TouchableOpacity
                disabled={busy}
                onPress={() => setPictureUri(null)}
                style={styles.removePicture}
                accessibilityRole="button"
                accessibilityLabel="Remove scene picture"
              >
                <X size={18} color="#FFF" />
              </TouchableOpacity>
              <TouchableOpacity
                disabled={busy}
                onPress={openPicturePicker}
                style={styles.replacePicture}
                accessibilityRole="button"
              >
                <Camera size={16} color="#FFF" />
                <Text style={styles.pictureActionText}>Change picture</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              disabled={busy}
              style={styles.picturePicker}
              onPress={openPicturePicker}
              accessibilityRole="button"
              accessibilityLabel="Add a scene picture from the camera or library"
            >
              {isPicking ? (
                <ActivityIndicator color={THEME.colors.primaryLight} />
              ) : (
                <ImagePlus size={26} color={THEME.colors.primaryLight} />
              )}
              <Text style={styles.picturePickerTitle}>Add a picture</Text>
              <Text style={styles.picturePickerCopy}>
                Animate your photo with the scene direction.
              </Text>
            </TouchableOpacity>
          )}
          <Text style={styles.pictureHint}>
            Leave empty to create a video from your prompt.
          </Text>

          <View style={styles.labelRow}>
            <Text style={styles.label}>What's the scene?</Text>
            <Text style={styles.characterCount}>
              {prompt.length}/{PROMPT_LIMIT}
            </Text>
          </View>
          <TextInput
            ref={promptInput}
            value={prompt}
            onChangeText={setPrompt}
            multiline
            maxLength={PROMPT_LIMIT}
            placeholder="Describe who's in the scene, what happens, and how the camera moves…"
            placeholderTextColor={THEME.colors.textDim}
            style={styles.promptInput}
            textAlignVertical="top"
            accessibilityLabel="Describe your scene, at least 10 characters"
            editable={!busy}
          />
          <Text style={styles.hint}>
            Think of one clear action. Add a setting, mood, and camera movement.
          </Text>

          <View style={styles.ideaHeading}>
            <WandSparkles size={14} color={THEME.colors.secondary} />
            <Text style={styles.ideaHeadingText}>Need a spark?</Text>
          </View>
          <View style={styles.chipRow}>
            {IDEAS.map((idea) => (
              <TouchableOpacity
                key={idea.label}
                disabled={busy}
                onPress={() => confirmUseIdea(idea)}
                style={styles.ideaChip}
                accessibilityRole="button"
                accessibilityLabel={`Use ${idea.label} scene idea`}
              >
                <Text style={styles.ideaChipText}>{idea.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.label, styles.styleLabel]}>Set the mood</Text>
          <View style={styles.chipRow}>
            {SOLO_SCENE_STYLES.map((option) => (
              <TouchableOpacity
                key={option}
                disabled={busy}
                onPress={() => setStyle(option)}
                style={[
                  styles.styleChip,
                  style === option && styles.styleChipSelected,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: style === option }}
              >
                {style === option && (
                  <Sparkles size={12} color={THEME.colors.primaryLight} />
                )}
                <Text
                  style={[
                    styles.styleChipText,
                    style === option && styles.styleChipTextSelected,
                  ]}
                >
                  {option}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.label, styles.styleLabel]}>
            Dialogue language
          </Text>
          <Text style={styles.languageHint}>
            Used for any dialogue the scene generates.
          </Text>
          <View style={styles.chipRow}>
            {SOLO_SCENE_LANGUAGES.map((option) => (
              <TouchableOpacity
                key={option}
                disabled={busy}
                onPress={() => setDialogueLanguage(option)}
                style={[
                  styles.styleChip,
                  dialogueLanguage === option && styles.styleChipSelected,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: dialogueLanguage === option }}
              >
                <Text
                  style={[
                    styles.styleChipText,
                    dialogueLanguage === option && styles.styleChipTextSelected,
                  ]}
                >
                  {option}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>

        {!keyboardVisible && (
          <View
            style={[
              styles.footer,
              { paddingBottom: Math.max(insets.bottom, 16) },
            ]}
          >
            <View style={styles.footerContent}>
              {error && (
                <Text style={styles.errorText} accessibilityRole="alert">
                  {error}
                </Text>
              )}
              <TouchableOpacity
                onPress={() => void handleGenerate()}
                disabled={!valid}
                activeOpacity={0.85}
                style={[
                  styles.generateButton,
                  !valid && styles.generateButtonDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Generate one five-second video for one credit"
                accessibilityState={{ disabled: !valid }}
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.generateButtonText}>Generate video</Text>
                )}
              </TouchableOpacity>
              <Text style={styles.footerHint}>
                {isSubmitting
                  ? stage
                  : !title.trim()
                    ? "Add a scene title to continue."
                    : prompt.trim().length < 10
                      ? "Add at least 10 characters to describe your scene."
                      : "1 scene · 5 seconds · 1 credit"}
              </Text>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 8,
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
  },
  backButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: -8,
  },
  topBarTitle: {
    flex: 1,
    color: THEME.colors.text,
    fontSize: 18,
    fontWeight: "800",
  },
  keyboardView: { flex: 1 },
  scrollContent: {
    padding: 22,
    paddingBottom: 24,
    maxWidth: 640,
    width: "100%",
    alignSelf: "center",
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  label: { color: THEME.colors.text, fontSize: 14, fontWeight: "700" },
  pictureOptional: { color: THEME.colors.textDim, fontSize: 11 },
  picturePicker: {
    minHeight: 120,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    gap: 8,
  },
  picturePickerTitle: {
    color: THEME.colors.text,
    fontSize: 13,
    fontWeight: "700",
  },
  picturePickerCopy: {
    color: THEME.colors.textDim,
    fontSize: 11,
    textAlign: "center",
  },
  pictureHint: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 8,
    marginBottom: 23,
  },
  picturePreview: {
    aspectRatio: 16 / 9,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: THEME.colors.surface,
  },
  pictureImage: { width: "100%", height: "100%" },
  removePicture: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  replacePicture: {
    position: "absolute",
    bottom: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 12,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  pictureActionText: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  errorText: {
    color: "#F87171",
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 12,
  },
  titleInput: {
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    color: THEME.colors.text,
    fontSize: 14,
    marginBottom: 23,
  },
  characterCount: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontVariant: ["tabular-nums"],
  },
  promptInput: {
    minHeight: 146,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
    borderRadius: 14,
    padding: 14,
    color: THEME.colors.text,
    fontSize: 14,
    lineHeight: 22,
  },
  hint: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 9,
  },
  ideaHeading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 18,
    marginBottom: 10,
  },
  ideaHeadingText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "600",
  },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  ideaChip: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceSubtle,
    paddingHorizontal: 12,
  },
  ideaChipText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: "600",
  },
  styleLabel: { marginTop: 25, marginBottom: 12 },
  languageHint: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 16,
    marginTop: -5,
    marginBottom: 10,
  },
  styleChip: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 13,
    backgroundColor: THEME.colors.surface,
  },
  styleChipSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: "rgba(139,92,246,0.12)",
  },
  styleChipText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: "600",
  },
  styleChipTextSelected: { color: THEME.colors.primaryLight },
  footer: {
    backgroundColor: THEME.colors.surface,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    paddingTop: 14,
    paddingHorizontal: 22,
  },
  footerContent: { width: "100%", maxWidth: 596, alignSelf: "center" },
  generateButton: {
    position: "relative",
    minHeight: 54,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  generateButtonDisabled: { opacity: 0.4 },
  generateButtonText: { color: "#FFF", fontSize: 15, fontWeight: "800" },
  footerHint: {
    color: THEME.colors.textDim,
    textAlign: "center",
    fontSize: 10,
    marginTop: 10,
    lineHeight: 15,
  },
});
