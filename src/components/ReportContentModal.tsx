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
import { useRoomStore } from "../stores/roomStore";
import { supabase } from "../services/supabase";

export function ReportContentModal({ target, onClose, onBlocked }: {
  target: ReportTarget;
  onClose: () => void;
  onBlocked?: () => void;
}) {
  const [reason, setReason] = useState<string>("");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const submit = async () => {
    if (!reason || sending || blocking) return;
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
  const blockMember = async () => {
    if (target.type !== "member" || !target.userId || blocking || sending) return;
    setBlocking(true);
    try {
      const { data, error } = await supabase.rpc("block_crew_member", {
        p_room_id: target.roomId,
        p_blocked_user_id: target.userId,
      });
      if (error) throw error;
      if (!data?.success) throw new Error("Could not block this member. Please try again.");
      await Promise.all([
        useRoomStore.getState().loadRoomDetails(target.roomId),
        useRoomStore.getState().fetchUserRooms(),
        useReportedMemberStore.getState().refresh(target.roomId),
      ]);
      if (onBlocked) {
        onBlocked();
      } else {
        onClose();
        Alert.alert("User blocked", "The member was removed from crews you share.");
      }
    } catch (error) {
      Alert.alert(
        "Could not block member",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setBlocking(false);
    }
  };
  const confirmBlockMember = () => {
    if (target.type !== "member" || !target.userId || blocking || sending) return;
    Alert.alert(
      "Block and remove this member?",
      "They will be removed from every crew you share, and you will not see their contributions. If they host a shared crew, you will become its host. They cannot join a crew you are in unless you unblock them. Unblocking does not restore membership, and other crew members may still see existing contributions.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Block and Remove", style: "destructive", onPress: () => void blockMember() },
      ],
    );
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => !sending && !blocking && onClose()}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.card}>
          <View style={styles.row}>
            <Flag size={20} color={THEME.colors.primaryLight} />
            <Text style={styles.title}>Report {target.type === "member" ? "member" : "content"}</Text>
            <TouchableOpacity onPress={onClose} disabled={sending || blocking} accessibilityLabel="Close report" style={styles.close}>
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
              <TouchableOpacity key={option.value} onPress={() => setReason(option.value)} disabled={sending || blocking}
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
              editable={!sending && !blocking} placeholder="Additional details (optional)" placeholderTextColor={THEME.colors.textDim}
              accessibilityLabel="Report details" textAlignVertical="top" />
            <TouchableOpacity style={[styles.submit, (!reason || sending || blocking) && styles.disabled]} onPress={() => void submit()}
              disabled={!reason || sending || blocking} accessibilityRole="button">
              {sending ? <ActivityIndicator color="#FFF" /> : <Text style={styles.submitText}>Submit report</Text>}
            </TouchableOpacity>
            {target.type === "member" && target.userId && (
              <TouchableOpacity
                style={[styles.block, (sending || blocking) && styles.disabled]}
                onPress={confirmBlockMember}
                disabled={sending || blocking}
                accessibilityRole="button"
                accessibilityLabel="Block and remove this member from shared crews"
              >
                {blocking ? (
                  <ActivityIndicator color="#F87171" />
                ) : (
                  <Text style={styles.blockText}>Block and remove from shared crews</Text>
                )}
              </TouchableOpacity>
            )}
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
  block: { padding: 14, borderRadius: 10, borderWidth: 1, borderColor: "rgba(248,113,113,0.55)", marginTop: 10, alignItems: "center" },
  blockText: { color: "#F87171", fontSize: 14, fontWeight: "800" },
  disabled: { opacity: 0.5 },
});
