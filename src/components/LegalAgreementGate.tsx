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
        <Text style={styles.copy}>Review DirectMemoir's content rules and terms. Only upload or create media you have permission or another lawful basis to use. AI generation does not clear third-party rights.</Text>
        <TouchableOpacity style={styles.button} onPress={() => setDocument("terms")} accessibilityRole="button"><Text style={styles.link}>Terms of Service</Text></TouchableOpacity>
        <TouchableOpacity style={styles.button} onPress={() => setDocument("ip")} accessibilityRole="button"><Text style={styles.link}>Copyright &amp; IP Policy</Text></TouchableOpacity>
        <TouchableOpacity style={styles.button} accessibilityRole="link" onPress={() => void Linking.openURL("https://recipeflow.top").catch(() => Alert.alert("Privacy Policy", "Visit https://recipeflow.top to read the Privacy Policy."))}><Text style={styles.link}>Privacy Policy</Text></TouchableOpacity>
        <TouchableOpacity style={styles.button} onPress={() => setChecked(value => !value)} accessibilityRole="checkbox" accessibilityState={{ checked }}>
          <Text style={styles.copy}>{checked ? "☑" : "☐"} I am at least 18 and of legal age of majority. I agree to the Terms of Service and Copyright &amp; IP Policy and acknowledge the Privacy Policy.</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.confirm, (!checked || saving) && styles.disabled]} accessibilityRole="button" disabled={!checked || saving} onPress={() => void confirm()}>
          <Text style={styles.confirmText}>{saving ? "Saving…" : "Agree and continue"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.button} disabled={saving} accessibilityRole="button" onPress={() => void useAuthStore.getState().signOut()}><Text style={styles.link}>Sign out</Text></TouchableOpacity>
      </ScrollView>
      <LegalDocumentModal document={document} onClose={() => setDocument(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: THEME.colors.background },
  content: { paddingHorizontal: 24, paddingBottom: 24 },
  title: { fontSize: 26, fontWeight: "700", color: THEME.colors.text, marginBottom: 20 },
  copy: { color: THEME.colors.textMuted, fontSize: 15, lineHeight: 23 },
  button: { paddingVertical: 14, minHeight: 48 },
  link: { color: THEME.colors.accentCyan, fontSize: 16 },
  confirm: { backgroundColor: THEME.colors.primary, padding: 16, borderRadius: 12, alignItems: "center", marginTop: 12 },
  confirmText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  disabled: { opacity: 0.45 },
});
