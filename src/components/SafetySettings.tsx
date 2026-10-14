import React, { useState } from "react";
import { Alert, Linking, Modal, ScrollView, Text, TouchableOpacity, View, StyleSheet, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "../services/supabase";
import { useRoomStore } from "../stores/roomStore";
import { usePersonalBlockStore } from "../stores/personalBlockStore";
import { reportErrorMessage } from "../services/reporting";
import { THEME } from "../constants/theme";

const SUPPORT_EMAIL = "fauzankamadev@gmail.com";
type Block = { user_id: string; username: string };
export function SafetySettings() {
  const [page, setPage] = useState<"rules" | "blocks" | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [busy, setBusy] = useState(false);
  const insets = useSafeAreaInsets();
  const openBlocks = async () => {
    setPage("blocks"); setBusy(true); setBlocks([]);
    try {
      const { data, error } = await supabase.rpc("get_my_blocked_users");
      if (error) throw error;
      setBlocks(data ?? []);
    } catch (error) { Alert.alert("Could not load blocked users", reportErrorMessage(error)); }
    finally { setBusy(false); }
  };
  const unblock = (block: Block) => Alert.alert(`Unblock ${block.username}?`, "Their individual content will be visible again. Credit sharing remains disabled if they have also blocked you.", [
    { text: "Cancel", style: "cancel" }, { text: "Unblock", onPress: async () => {
      setBusy(true);
      try {
        const result = await supabase.rpc("unblock_crew_member", { p_blocked_user_id: block.user_id });
        if (result.error || result.data?.success !== true) throw result.error ?? new Error("Unblocking was not confirmed.");
        setBlocks((current) => current.filter((item) => item.user_id !== block.user_id));
        await usePersonalBlockStore.getState().refresh();
        await useRoomStore.getState().fetchUserRooms();
      } catch (error) { Alert.alert("Could not unblock", reportErrorMessage(error)); }
      finally { setBusy(false); }
    } },
  ]);
  const contact = async () => {
    try { await Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=DirectMemoir%20Support`); }
    catch { Alert.alert("Contact support", `Email ${SUPPORT_EMAIL}. No email app is available on this device.`); }
  };
  return <>
    <TouchableOpacity style={styles.row} onPress={() => void contact()} accessibilityRole="button">
      <Text style={styles.title}>Contact support</Text><Text selectable style={styles.sub}>{SUPPORT_EMAIL}</Text>
    </TouchableOpacity>
    <TouchableOpacity style={styles.row} onPress={() => setPage("rules")}><Text style={styles.title}>Community rules & safety</Text><Text style={styles.sub}>Content rules and how to report concerns</Text></TouchableOpacity>
    <TouchableOpacity style={styles.row} onPress={() => void openBlocks()}><Text style={styles.title}>Blocked users</Text><Text style={styles.sub}>Manage hidden content and credit-sharing restrictions</Text></TouchableOpacity>
    <Modal visible={page !== null} animationType="slide" onRequestClose={() => !busy && setPage(null)}>
      <View style={[styles.page, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
        <TouchableOpacity disabled={busy} style={styles.row} onPress={() => setPage(null)}><Text style={styles.title}>Close</Text></TouchableOpacity>
        <ScrollView>
          <Text style={styles.heading}>{page === "blocks" ? "Blocked users" : "Community rules & safety"}</Text>
          {busy && <ActivityIndicator color={THEME.colors.primaryLight} />}
          {page === "blocks" ? <>
            <Text style={styles.copy}>Blocking hides the member's individual scenes, movie intro/outro pictures, and completed films that include their content. It also prevents credit sharing between you. Downloads already saved outside the app cannot be removed.</Text>
            {!busy && blocks.length === 0 && <Text style={styles.copy}>No blocked users.</Text>}
            {blocks.map((block) => <TouchableOpacity key={block.user_id} disabled={busy} style={styles.row} onPress={() => unblock(block)}><Text style={styles.title}>{block.username}</Text><Text style={styles.sub}>Tap to unblock</Text></TouchableOpacity>)}
          </> : <>
            <Text style={styles.copy}>Do not share nudity or sexually explicit content, graphic violence, threats, hateful content, bullying, scams, or personal information and photos without permission. Child exploitation is prohibited. Only upload media you have the right and consent to use.</Text>
            <Text style={styles.copy}>Photos are sent securely to OpenAI for automated safety checks before upload. Uploads are refused if checks fail. Automated checks can make mistakes; use Report for any content that concerns you.</Text>
            <Text style={styles.copy}>Use Report on crew content or a member's credit-sharing menu. Choose a reason and add details. Reports are private and reviewed by the administrator. Reporting a member hides their content from everyone in that crew while the report is reviewed, and blocks them for you. You can undo your block in Blocked users.</Text>
            <Text style={styles.copy}>We aim to review reports within 24 hours and prioritize urgent safety concerns. Confirmed violations may lead to content removal, crew restriction or account suspension. If someone is in immediate danger, contact local emergency services.</Text>
            <Text selectable style={styles.copy}>Questions or appeals: {SUPPORT_EMAIL}</Text>
            <TouchableOpacity style={styles.row} onPress={() => void contact()}><Text style={styles.title}>Email support</Text></TouchableOpacity>
          </>}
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
