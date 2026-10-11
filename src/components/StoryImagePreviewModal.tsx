import React from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from "react-native";
import { X } from "lucide-react-native";
import { THEME } from "../constants/theme";

interface StoryImagePreviewModalProps {
  imageUrl: string;
  title: string;
  prompt?: string;
  overlayText?: string;
  onClose: () => void;
}

export function StoryImagePreviewModal({ imageUrl, title, prompt, overlayText, onClose }: StoryImagePreviewModalProps) {
  const { width, height } = useWindowDimensions();
  const imageHeight = Math.min(Math.min(width - 64, 488) * 9 / 16, height * 0.28);
  const promptHeight = Math.min(220, height * 0.28);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close image preview" />
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={10} style={styles.closeButton}>
              <X size={20} color={THEME.colors.text} />
            </TouchableOpacity>
          </View>
          <View style={[styles.image, { height: imageHeight }]}>
            <Image source={{ uri: imageUrl }} style={StyleSheet.absoluteFill} resizeMode="contain" />
            {!!overlayText && <View pointerEvents="none" style={styles.titleOverlay}>
              <Text style={styles.overlayText}>{overlayText}</Text>
            </View>}
          </View>
          {!!prompt && (
            <View style={styles.promptCard}>
              <Text style={styles.promptLabel}>IMAGE PROMPT</Text>
              <ScrollView
                style={[styles.promptScroll, { height: promptHeight }]}
                showsVerticalScrollIndicator
                persistentScrollbar
                contentContainerStyle={styles.promptContent}
              >
                <Text style={styles.promptText}>{prompt}</Text>
              </ScrollView>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
    backgroundColor: "rgba(0, 0, 0, 0.85)",
  },
  card: {
    width: "100%",
    maxWidth: 520,
    maxHeight: "92%",
    padding: 16,
    borderRadius: THEME.radius.xl,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  titleOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "center",
    padding: 12,
  },
  overlayText: { color: THEME.colors.text, fontSize: 20, fontWeight: "700", textAlign: "center" },
  promptScroll: { flexGrow: 0 },
  promptContent: { paddingBottom: 8 },
  title: { color: THEME.colors.text, fontSize: 16, fontWeight: "700", flex: 1 },
  closeButton: { padding: 4, marginLeft: 8 },
  image: {
    width: "100%",
    borderRadius: THEME.radius.md,
    backgroundColor: "#000",
    marginBottom: 12,
    overflow: "hidden",
  },
  promptCard: {
    padding: 12,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surfaceSubtle,
  },
  promptLabel: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  promptText: { color: THEME.colors.text, fontSize: 13, lineHeight: 19 },
});
