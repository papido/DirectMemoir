import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Camera, ImageIcon } from "lucide-react-native";
import { useAuthStore } from "../stores/authStore";
import { supabase } from "../services/supabase";
import { uploadLocalMediaToR2 } from "../services/r2Upload";
import { THEME } from "../constants/theme";

interface Props {
  compact?: boolean;
  hidden?: boolean;
  onPickerReady?: (pickPhoto: (source: "camera" | "gallery") => void) => void;
  onBusyChange?: (busy: boolean) => void;
}

export const DirectorAvatarPhotoActions: React.FC<Props> = ({
  compact = false,
  hidden = false,
  onPickerReady,
  onBusyChange,
}) => {
  const user = useAuthStore((state) => state.user);
  const updateProfile = useAuthStore((state) => state.updateProfile);
  const [busy, setBusy] = useState(false);

  const savePhoto = async (uri: string) => {
    if (!user?.id) throw new Error("Sign in before uploading a profile photo.");
    const rendered = await ImageManipulator.manipulate(uri).renderAsync();
    const jpeg = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
    const url = await uploadLocalMediaToR2(supabase, user.id, jpeg.uri, "avatar");
    if (!(await updateProfile({ avatar_url: url }))) {
      throw new Error("Could not save your profile photo. Please try again.");
    }
  };

  const pickPhoto = async (source: "camera" | "gallery") => {
    if (busy) return;
    setBusy(true);
    onBusyChange?.(true);
    try {
      const permission = source === "camera"
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("Permission Required", source === "camera"
          ? "Camera access is needed to take your profile photo."
          : "Photo library access is needed to choose your profile photo.");
        return;
      }
      const result = source === "camera"
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 0.8 });
      if (!result.canceled && result.assets[0]?.uri) await savePhoto(result.assets[0].uri);
    } catch (error: any) {
      Alert.alert("Photo Upload Failed", error?.message || "Could not upload your photo.");
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  };

  useEffect(() => {
    onPickerReady?.(pickPhoto);
  }, [onPickerReady, busy, user?.id]);

  if (hidden) return null;

  return (
    <View style={[styles.row, compact && styles.compactRow]}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Snap camera profile photo"
        style={[styles.button, compact && styles.compactButton]} disabled={busy}
        onPress={() => void pickPhoto("camera")}>
        <Camera size={compact ? 14 : 19} color="#EC4899" />
        {!compact && <Text style={styles.label}>Snap Camera</Text>}
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Choose profile photo from gallery"
        style={[styles.button, compact && styles.compactButton]} disabled={busy}
        onPress={() => void pickPhoto("gallery")}>
        {busy ? <ActivityIndicator size="small" color={THEME.colors.primary} />
          : <ImageIcon size={compact ? 14 : 19} color={THEME.colors.primary} />}
        {!compact && <Text style={styles.label}>{busy ? "Uploading..." : "Photo Gallery"}</Text>}
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10, width: "100%" },
  button: { flex: 1, minHeight: 54, borderWidth: 1, borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md, backgroundColor: THEME.colors.surfaceSubtle,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  label: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  compactRow: { gap: 3, marginTop: 4 },
  compactButton: { minHeight: 25, borderRadius: 8 },
});
