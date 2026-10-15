import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuthStore } from "../stores/authStore";
import { useLegalAgreementStore } from "../stores/legalAgreementStore";
import { THEME } from "../constants/theme";
import { LegalDocumentModal, type LegalDocumentKey } from "./LegalDocumentModal";

export function LegalAgreementGate({ accountId, children }: { accountId: string; children: React.ReactNode }) {
  const { acceptedAccountId, load, accept } = useLegalAgreementStore();
  const [loadedAccountId, setLoadedAccountId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [document, setDocument] = useState<LegalDocumentKey | null>(null);
  const insets = useSafeAreaInsets();
  useEffect(() => {
    let active = true;
    setChecked(false);
    void load(accountId).then(() => { if (active) setLoadedAccountId(accountId); });
    return () => { active = false; };
  }, [accountId, load]);
  if (acceptedAccountId === accountId) return <>{children}</>;
  if (loadedAccountId !== accountId) return <View style={[styles.page, { justifyContent: "center" }]}><ActivityIndicator color={THEME.colors.primary} accessibilityLabel="Loading terms acknowledgment" /></View>;
  const confirm = async () => {
    if (!checked || saving) return;
    setSaving(true);
    try { await accept(accountId); }
    catch { Alert.alert("Agreement not saved", "Please try again. We could not save your acknowledgment on this device."); }
    finally { setSaving(false); }
  };
  return (
    <View style={[styles.page, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>Before you continue</Text>
        <Text style={styles.copy}>Please review our terms. Only use media you have permission or another lawful basis to use; AI generation does not clear third-party rights.</Text>
        <View style={styles.legalLinks}>
          <TouchableOpacity style={styles.linkButton} onPress={() => setDocument("terms")} accessibilityRole="button"><Text style={styles.link}>Terms</Text></TouchableOpacity>
          <Text style={styles.separator}>·</Text>
          <TouchableOpacity style={styles.linkButton} onPress={() => setDocument("ip")} accessibilityRole="button"><Text style={styles.link}>Copyright &amp; IP</Text></TouchableOpacity>
          <Text style={styles.separator}>·</Text>
          <TouchableOpacity style={styles.linkButton} accessibilityRole="link" onPress={() => void Linking.openURL("https://recipeflow.top").catch(() => Alert.alert("Privacy Policy", "Visit https://recipeflow.top to read the Privacy Policy."))}><Text style={styles.link}>Privacy</Text></TouchableOpacity>
        </View>
        <TouchableOpacity style={styles.agreementRow} onPress={() => setChecked(value => !value)} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel="I am at least 18 and of legal age of majority, agree to the Terms of Service and Copyright and IP Policy, and acknowledge the Privacy Policy">
          <View style={[styles.checkboxBox, checked && styles.checkboxBoxChecked]}>{checked ? <Text style={styles.checkboxTick}>✓</Text> : null}</View>
          <Text style={styles.copy}>I’m 18+ and agree to the Terms and Copyright &amp; IP Policy, and acknowledge the Privacy Policy.</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.confirm, (!checked || saving) && styles.disabled]} accessibilityRole="button" disabled={!checked || saving} onPress={() => void confirm()}>
          <Text style={styles.confirmText}>{saving ? "Saving…" : "Agree and continue"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.signOut} disabled={saving} accessibilityRole="button" onPress={() => void useAuthStore.getState().signOut()}><Text style={styles.link}>Sign out</Text></TouchableOpacity>
      </ScrollView>
      <LegalDocumentModal document={document} onClose={() => setDocument(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: THEME.colors.background },
  content: { paddingHorizontal: 22, paddingTop: 8, paddingBottom: 20 },
  title: { fontSize: 23, fontWeight: "700", color: THEME.colors.text, marginBottom: 8 },
  copy: { color: THEME.colors.textMuted, fontSize: 13, lineHeight: 19, flex: 1 },
  legalLinks: { flexDirection: "row", alignItems: "center", minHeight: 40, marginTop: 4, marginBottom: 4 },
  linkButton: { minHeight: 36, justifyContent: "center", paddingHorizontal: 6 },
  separator: { color: THEME.colors.textDim, fontSize: 14 },
  agreementRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 8 },
  checkboxBox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: THEME.colors.textMuted, alignItems: "center", justifyContent: "center", marginTop: 1 },
  checkboxBoxChecked: { backgroundColor: THEME.colors.accentCyan, borderColor: THEME.colors.accentCyan },
  checkboxTick: { color: THEME.colors.background, fontSize: 13, lineHeight: 15, fontWeight: "900" },
  signOut: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 16, marginTop: 2 },
  link: { color: THEME.colors.accentCyan, fontSize: 14 },
  confirm: { backgroundColor: THEME.colors.primary, padding: 14, borderRadius: 12, alignItems: "center", marginTop: 8 },
  confirmText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  disabled: { opacity: 0.45 },
});
