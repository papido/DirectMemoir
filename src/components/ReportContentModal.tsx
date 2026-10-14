import React, { useState } from "react";
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform,
  ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { Flag, X } from "lucide-react-native";
import { THEME } from "../constants/theme";
import { REPORT_REASONS, ReportTarget, reportErrorMessage, submitReport } from "../services/reporting";
import { useReportedMemberStore } from "../stores/reportedMemberStore";
import { contactIPSupport } from "./LegalDocumentModal";

export function ReportContentModal({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const [reason, setReason] = useState<string>("");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const submit = async () => {
    if (!reason || sending) return;
    setSending(true);
    try {
      const id = await submitReport(target, reason, details);

      let visibilityMessage = "";
      if (target.type === "member") {
        visibilityMessage = " Their content is now hidden from everyone in this crew while the report is reviewed.";
      }

      if (target.type === "photo") {
        visibilityMessage = " The reported picture creator's content is now hidden from everyone in this crew while the report is reviewed.";
      }
      if (target.type === "scene") {
        visibilityMessage = " The reported scene creator's content is now hidden from everyone in this crew while the report is reviewed.";
      }
      if (target.type === "member" || target.type === "photo" || target.type === "scene") {
        await useReportedMemberStore.getState().refresh(target.roomId);
      }

      onClose();
      Alert.alert("Report received", `Thank you. Your report will be reviewed.${visibilityMessage} Reference: ${id.slice(0, 8)}.`);
    } catch (error) {
      Alert.alert("Report not sent", reportErrorMessage(error));
    } finally {
      setSending(false);
    }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => !sending && onClose()}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.card}>
          <View style={styles.row}>
            <Flag size={20} color={THEME.colors.primaryLight} />
            <Text style={styles.title}>Report {target.type === "member" ? "member" : "content"}</Text>
            <TouchableOpacity onPress={onClose} disabled={sending} accessibilityLabel="Close report" style={styles.close}>
              <X size={22} color={THEME.colors.text} />
            </TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={styles.description}>{target.label}</Text>
            <Text style={styles.description}>Why are you reporting this? Reports are shared with our moderation team, not the reported member.</Text>
            {target.type === "member" && (
              <Text style={styles.description}>Submitting this report hides the member's content from everyone in this crew while the report is reviewed.</Text>
            )}
            {(target.type === "photo" || target.type === "scene") && (
              <Text style={styles.description}>Submitting this report hides the creator's content from everyone in this crew while the report is reviewed.</Text>
            )}
            {REPORT_REASONS.map((option) => (
              <TouchableOpacity key={option.value} onPress={() => setReason(option.value)} disabled={sending}
                accessibilityRole="radio" accessibilityState={{ checked: reason === option.value }}
                style={[styles.option, reason === option.value && styles.selected]}>
                <Text style={styles.text}>{option.label}</Text>
              </TouchableOpacity>
            ))}
            {reason === "copyright" && (
              <View>
                <Text style={styles.description}>Identify the original work or mark, the disputed content, and why you believe the use is unauthorized. Rights holders can also send a full complaint by email without joining this crew. See Copyright &amp; IP Policy in Profile for notice and appeal details.</Text>
                <TouchableOpacity onPress={() => void contactIPSupport([
                  `Reported ${target.type}: ${target.label}`,
                  `Crew ID: ${target.roomId}`,
                  target.movieId ? `Movie ID: ${target.movieId}` : "",
                  target.sceneIndex !== undefined ? `Scene index: ${target.sceneIndex}` : "",
                  details ? `Additional details: ${details}` : "",
                ].filter(Boolean).join("\n"))} accessibilityRole="button" style={styles.option}>
                  <Text style={styles.text}>Email an IP complaint</Text>
                </TouchableOpacity>
              </View>
            )}
            <TextInput style={styles.input} multiline maxLength={2000} value={details} onChangeText={setDetails}
              editable={!sending} placeholder="Additional details (optional)" placeholderTextColor={THEME.colors.textDim}
              accessibilityLabel="Report details" textAlignVertical="top" />
            <TouchableOpacity style={[styles.submit, (!reason || sending) && styles.disabled]} onPress={() => void submit()}
              disabled={!reason || sending} accessibilityRole="button">
              {sending ? <ActivityIndicator color="#FFF" /> : <Text style={styles.submitText}>Submit report</Text>}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "center", alignItems: "center", padding: 20 },
  card: { width: "100%", maxWidth: 440, maxHeight: "90%", padding: 20, borderRadius: 20, backgroundColor: THEME.colors.surface },
  row: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 },
  title: { flex: 1, fontSize: 20, fontWeight: "800", color: THEME.colors.text },
  close: { padding: 10 },
  description: { color: THEME.colors.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 14 },
  option: { padding: 13, borderRadius: 10, borderWidth: 1, borderColor: THEME.colors.border, marginBottom: 7 },
  selected: { borderColor: THEME.colors.primaryLight, backgroundColor: "rgba(139,92,246,0.12)" },
  text: { color: THEME.colors.text, fontSize: 14 },
  input: { color: THEME.colors.text, borderWidth: 1, borderColor: THEME.colors.border, borderRadius: 10, padding: 12, minHeight: 90, marginTop: 8 },
  submit: { backgroundColor: THEME.colors.primary, borderRadius: 12, alignItems: "center", padding: 15, marginTop: 16 },
  submitText: { color: "#FFF", fontWeight: "800" },
  disabled: { opacity: 0.5 },
});
