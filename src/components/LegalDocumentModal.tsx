import React from "react";
import { Alert, Linking, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import documents from "../constants/legalDocuments.json";
import { THEME } from "../constants/theme";

export type LegalDocumentKey = keyof typeof documents;
export const SUPPORT_EMAIL = "fauzankamadev@gmail.com";
const providerLinks = [
  ["fal Terms of Service", "https://fal.ai/legal/terms-of-service"],
  ["fal API terms", "https://fal.ai/legal/api-services"],
  ["MiniMax H3 license and acceptable use policy", "https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE"],
  ["FLUX.1 schnell model and license", "https://huggingface.co/black-forest-labs/FLUX.1-schnell"],
];

export async function contactIPSupport(context = "") {
  const body = `Name and reply email:\nRights holder or authorized representative:\nOriginal work or mark (description and link):\nReported content URL / crew / movie / scene / report reference:\n${context}\nWhy the use is unauthorized:\n\nI believe in good faith that this use is not authorized by the rights holder, its agent, or applicable law. The information is accurate and I am authorized to act.\n\nSignature:\n`;
  try {
    await Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("DirectMemoir IP complaint")}&body=${encodeURIComponent(body)}`);
  } catch {
    Alert.alert("Email an IP complaint", `Email ${SUPPORT_EMAIL} with the subject DirectMemoir IP complaint. Include your contact details, the original work, the disputed content, your authority to act, and your signature. The full requirements are in Copyright & IP Policy.`);
  }
}

export function LegalDocumentModal({ document, onClose }: { document: LegalDocumentKey | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  if (!document) return null;
  const content = documents[document];
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[styles.page, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
        <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close legal document" style={styles.button}>
          <Text style={styles.link}>Close</Text>
        </TouchableOpacity>
        <ScrollView key={document} contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.title}>{content.title}</Text>
          <Text style={styles.copy}>Updated {content.updated}</Text>
          {content.sections.map(section => (
            <View key={section.title}>
              <Text accessibilityRole="header" style={styles.heading}>{section.title}</Text>
              {section.paragraphs.map(paragraph => <Text selectable key={paragraph} style={styles.copy}>{paragraph}</Text>)}
            </View>
          ))}
          {document === "ip" && (
            <TouchableOpacity onPress={() => void contactIPSupport()} accessibilityRole="button" style={styles.button}>
              <Text style={styles.link}>Email an IP complaint</Text>
            </TouchableOpacity>
          )}
          {document === "terms" && providerLinks.map(([label, url]) => (
            <TouchableOpacity key={url} accessibilityRole="link" style={styles.button} onPress={() => void Linking.openURL(url).catch(() => Alert.alert(label, url))}>
              <Text style={styles.link}>{label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: THEME.colors.background },
  content: { paddingHorizontal: 24, paddingBottom: 24 },
  button: { padding: 16, minHeight: 48 },
  link: { color: THEME.colors.accentCyan, fontSize: 16, fontWeight: "600" },
  title: { color: THEME.colors.text, fontSize: 26, fontWeight: "700", marginVertical: 16 },
  heading: { color: THEME.colors.text, fontSize: 18, fontWeight: "600", marginTop: 18, marginBottom: 10 },
  copy: { color: THEME.colors.textMuted, fontSize: 15, lineHeight: 23, marginBottom: 14 },
});
