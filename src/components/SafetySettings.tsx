import React, { useState } from "react";
import { Alert, Linking, Modal, ScrollView, Text, TouchableOpacity, View, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { THEME } from "../constants/theme";
import { LegalDocumentModal, SUPPORT_EMAIL, contactIPSupport, type LegalDocumentKey } from "./LegalDocumentModal";
import { AdPrivacyControls } from './AdPrivacyControls';

export function SafetySettings() {
  const [rulesOpen, setRulesOpen] = useState(false);
  const [legalDocument, setLegalDocument] = useState<LegalDocumentKey | null>(null);
  const insets = useSafeAreaInsets();
  const contact = async () => {
    try { await Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=DirectMemoir%20Support`); }
    catch { Alert.alert("Contact support", `Email ${SUPPORT_EMAIL}. No email app is available on this device.`); }
  };
  const openContactOptions = () => Alert.alert(
    "Contact DirectMemoir",
    "Choose what you need help with.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "General support", onPress: () => void contact() },
      { text: "IP infringement", onPress: () => void contactIPSupport() },
    ],
  );
  return <>
    <AdPrivacyControls />
    <TouchableOpacity style={styles.row} accessibilityRole="button" onPress={() => setLegalDocument("terms")}>
      <Text style={styles.title}>Terms of Service</Text><Text style={styles.sub}>Account, content, credits, and AI output terms</Text>
    </TouchableOpacity>
    <TouchableOpacity style={styles.row} accessibilityRole="button" onPress={() => setLegalDocument("ip")}>
      <Text style={styles.title}>Copyright &amp; IP Policy</Text><Text style={styles.sub}>Rights complaints, removal requests, and appeals</Text>
    </TouchableOpacity>
    <TouchableOpacity style={styles.row} onPress={openContactOptions} accessibilityRole="button">
      <Text style={styles.title}>Contact support</Text><Text style={styles.sub}>General help or report an IP infringement</Text>
    </TouchableOpacity>
    <TouchableOpacity style={styles.row} onPress={() => setRulesOpen(true)}><Text style={styles.title}>Community rules & safety</Text><Text style={styles.sub}>Content rules and how to report concerns</Text></TouchableOpacity>
    <Modal visible={rulesOpen} animationType="slide" onRequestClose={() => setRulesOpen(false)}>
      <View style={[styles.page, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
        <TouchableOpacity style={styles.row} onPress={() => setRulesOpen(false)}><Text style={styles.title}>Close</Text></TouchableOpacity>
        <ScrollView>
          <Text style={styles.heading}>Community rules & safety</Text>
            <Text style={styles.copy}>Do not share nudity or sexually explicit content, graphic violence, threats, hateful content, bullying, scams, or personal information and photos without permission. Child exploitation is prohibited. Only upload media you have the right and consent to use.</Text>
            <Text style={styles.copy}>Do not upload, generate, or share material that infringes copyright, trademarks, or other rights. Obtain permission or another lawful basis for reference photos, artwork, characters, film scenes, logos, music, and recordings. AI generation and purchasing credits do not establish permission or guarantee unrestricted commercial use.</Text>
            <Text style={styles.copy}>Photos are sent securely to OpenAI for automated safety checks before upload. Uploads are refused if checks fail. These checks do not verify ownership or consent. Automated checks can make mistakes; use Report for any content that concerns you.</Text>
            <Text style={styles.copy}>For a rights concern, choose Copyright or intellectual property in Report, or email support identifying the original work and the disputed content. The Copyright &amp; IP Policy in Profile explains how rights holders can submit a complaint without an account, and how to appeal a removal. Repeated substantiated infringement can lead to account suspension or termination.</Text>
            <Text style={styles.copy}>Use Report for possible policy violations. Reporting a member or their content hides the creator's content from the crew while the report is reviewed. Any crew member can kick another member from the Crew member window, including the host. Kicking removes them from that crew; they need approval to rejoin, and their existing contributions remain. Use Block User and Remove from member actions or the member report form to remove someone from every crew you share, hide their contributions from your account, and prevent them from joining crews you are in until you unblock them. Unblocking does not restore crew membership; a fresh join request still needs approval. Other crew members may continue to see existing contributions.</Text>
            <Text style={styles.copy}>We aim to review reports within 24 hours and prioritize urgent safety concerns. Confirmed violations may lead to content removal, crew restriction or account suspension. If someone is in immediate danger, contact local emergency services.</Text>
            <Text selectable style={styles.copy}>Questions or appeals: {SUPPORT_EMAIL}</Text>
            <TouchableOpacity style={styles.row} onPress={() => void contact()}><Text style={styles.title}>Email support</Text></TouchableOpacity>
        </ScrollView>
      </View>
    </Modal>
    <LegalDocumentModal document={legalDocument} onClose={() => setLegalDocument(null)} />
  </>;
}
const styles = StyleSheet.create({
  row: { paddingVertical: 18, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: THEME.colors.border, minHeight: 48 },
  title: { color: THEME.colors.text, fontSize: 15, fontWeight: "600" },
  sub: { color: THEME.colors.textMuted, fontSize: 12, marginTop: 5 },
  page: { flex: 1, backgroundColor: THEME.colors.background, paddingHorizontal: 20 },
  heading: { color: THEME.colors.text, fontSize: 25, fontWeight: "700", marginVertical: 20 },
  copy: { color: THEME.colors.textMuted, fontSize: 15, lineHeight: 23, marginBottom: 20 },
});
