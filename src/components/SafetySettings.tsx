import React, { useState } from "react";
import { Alert, Linking, Modal, ScrollView, Text, TouchableOpacity, View, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { THEME } from "../constants/theme";

const SUPPORT_EMAIL = "fauzankamadev@gmail.com";
export function SafetySettings() {
  const [rulesOpen, setRulesOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const contact = async () => {
    try { await Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=DirectMemoir%20Support`); }
    catch { Alert.alert("Contact support", `Email ${SUPPORT_EMAIL}. No email app is available on this device.`); }
  };
  return <>
    <TouchableOpacity style={styles.row} onPress={() => void contact()} accessibilityRole="button">
      <Text style={styles.title}>Contact support</Text><Text selectable style={styles.sub}>{SUPPORT_EMAIL}</Text>
    </TouchableOpacity>
    <TouchableOpacity style={styles.row} onPress={() => setRulesOpen(true)}><Text style={styles.title}>Community rules & safety</Text><Text style={styles.sub}>Content rules and how to report concerns</Text></TouchableOpacity>
    <Modal visible={rulesOpen} animationType="slide" onRequestClose={() => setRulesOpen(false)}>
      <View style={[styles.page, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
        <TouchableOpacity style={styles.row} onPress={() => setRulesOpen(false)}><Text style={styles.title}>Close</Text></TouchableOpacity>
        <ScrollView>
          <Text style={styles.heading}>Community rules & safety</Text>
            <Text style={styles.copy}>Do not share nudity or sexually explicit content, graphic violence, threats, hateful content, bullying, scams, or personal information and photos without permission. Child exploitation is prohibited. Only upload media you have the right and consent to use.</Text>
            <Text style={styles.copy}>Photos are sent securely to OpenAI for automated safety checks before upload. Uploads are refused if checks fail. Automated checks can make mistakes; use Report for any content that concerns you.</Text>
            <Text style={styles.copy}>Use Report for possible policy violations. Reporting a member or their content hides the creator's content from the crew while the report is reviewed. Hosts can remove members from the Share a Credit window.</Text>
            <Text style={styles.copy}>We aim to review reports within 24 hours and prioritize urgent safety concerns. Confirmed violations may lead to content removal, crew restriction or account suspension. If someone is in immediate danger, contact local emergency services.</Text>
            <Text selectable style={styles.copy}>Questions or appeals: {SUPPORT_EMAIL}</Text>
            <TouchableOpacity style={styles.row} onPress={() => void contact()}><Text style={styles.title}>Email support</Text></TouchableOpacity>
        </ScrollView>
      </View>
    </Modal>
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
