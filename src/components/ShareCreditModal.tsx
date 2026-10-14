import React, { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Alert,
} from "react-native";
import { ArrowRight, X, Zap } from "lucide-react-native";
import { RoomMember } from "../types";
import { THEME } from "../constants/theme";
import { defaultDirectorAvatarUrl } from "../constants/avatar";
import { supabase } from "../services/supabase";
import { useAuthStore } from "../stores/authStore";
import { useRoomStore } from "../stores/roomStore";

interface ShareCreditModalProps {
  visible: boolean;
  recipient: RoomMember | null;
  roomId: string;
  hostUserId: string | null;
  onClose: () => void;
}

export const ShareCreditModal: React.FC<ShareCreditModalProps> = ({
  visible,
  recipient,
  roomId,
  hostUserId,
  onClose,
}) => {
  const [isSending, setIsSending] = useState(false);
  const [isKicking, setIsKicking] = useState(false);
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const canKick = !!currentUserId && !!recipient && recipient.user_id !== currentUserId;
  const credits = useAuthStore((state) => state.user?.credits_balance ?? 0);
  const recipientName = recipient?.profile?.username || "crew member";

  const sendOneCredit = async () => {
    if (!recipient || isSending || isKicking) return;
    setIsSending(true);
    try {
      const { data, error } = await supabase.rpc("share_crew_credit", {
        p_room_id: roomId,
        p_recipient_id: recipient.user_id,
      });

      if (error) throw error;
      if (!data?.success) {
        const message =
          data?.error === "insufficient_credits"
            ? "You need at least 1 credit to share."
            : data?.error === "recipient_not_member"
              ? "That person is no longer in this crew."
              : data?.error === "room_not_found"
                ? "This crew room could not be found."
                : "Could not share a credit. Please try again.";
        Alert.alert("Credit not sent", message);
        return;
      }

      await useAuthStore.getState().refreshProfile();
      onClose();
      Alert.alert("Credit sent", `You sent 1 credit to ${recipientName}.`);
    } catch (error) {
      Alert.alert(
        "Credit not sent",
        error instanceof Error
          ? error.message
          : "Could not share a credit. Please try again.",
      );
    } finally {
      setIsSending(false);
    }
  };

  const kickMember = async () => {
    if (!recipient || !canKick || isKicking || isSending) return;
    setIsKicking(true);
    try {
      const { error } = await supabase.rpc("kick_crew_member", {
        p_room_id: roomId,
        p_user_id: recipient.user_id,
      });
      if (error) throw error;
      await useRoomStore.getState().loadRoomDetails(roomId);
      onClose();
      Alert.alert("Member removed", `${recipientName} has been removed from this crew.`);
    } catch (error) {
      Alert.alert("Could not remove member", error instanceof Error ? error.message : "Please try again.");
    } finally { setIsKicking(false); }
  };
  const confirmKick = () => {
    if (!canKick || isKicking || isSending) return;
    const ownershipMessage = recipient?.user_id === hostUserId ? " You will become the crew host." : "";
    Alert.alert(`Kick ${recipientName}?`, `They will lose access to this crew and need approval to rejoin. Their existing contributions will stay in the crew.${ownershipMessage}`, [
      { text: "Cancel", style: "cancel" },
      { text: "Kick Member", style: "destructive", onPress: () => void kickMember() },
    ]);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => { if (!isSending && !isKicking) onClose(); }}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Share a credit</Text>
            <TouchableOpacity
              onPress={onClose}
              disabled={isSending || isKicking}
              style={styles.closeButton}
              accessibilityRole="button"
              accessibilityLabel="Close credit sharing"
            >
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

          {recipient && (
            <View style={styles.recipientRow}>
              <Image
                source={{
                  uri:
                    recipient.profile?.avatar_url ||
                    defaultDirectorAvatarUrl(recipient.user_id),
                }}
                style={styles.avatar}
              />
              <View style={styles.recipientText}>
                <Text style={styles.recipientLabel}>Send to</Text>
                <Text style={styles.recipientName} numberOfLines={1}>
                  {recipientName}
                </Text>
              </View>
              <ArrowRight size={18} color={THEME.colors.textMuted} />
              <View style={styles.creditIcon}>
                <Zap size={18} color={THEME.colors.secondaryLight} fill={THEME.colors.secondaryLight} />
              </View>
            </View>
          )}

          <View style={styles.balanceCard}>
            <Text style={styles.balanceLabel}>Your available credits</Text>
            <Text style={styles.balanceValue}>{credits}</Text>
          </View>

          <TouchableOpacity
            style={[styles.sendButton, (isSending || isKicking || credits < 1) && styles.disabledButton]}
            onPress={sendOneCredit}
            disabled={isSending || isKicking || credits < 1 || !recipient}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={`Send plus one credit to ${recipientName}`}
          >
            {isSending ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Text style={styles.sendAmount}>+1</Text>
                <Text style={styles.sendLabel}>Send 1 credit</Text>
              </>
            )}
          </TouchableOpacity>

          <Text style={styles.note}>
            One credit will move from your balance to theirs.
          </Text>
          {credits < 1 && (
            <Text style={styles.noCredits}>You don’t have a credit to share.</Text>
          )}

          {canKick && (
            <TouchableOpacity style={[styles.kickButton, (isKicking || isSending) && styles.disabledButton]}
              onPress={confirmKick} disabled={isKicking || isSending}
              accessibilityRole="button" accessibilityLabel={`Kick ${recipientName} from crew`}>
              {isKicking ? <ActivityIndicator color="#F87171" /> : <Text style={styles.kickButtonText}>Kick Member</Text>}
            </TouchableOpacity>
          )}

        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 20,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 18,
  },
  title: {
    color: THEME.colors.text,
    fontSize: 18,
    fontWeight: "800",
  },
  closeButton: {
    padding: 4,
  },
  recipientRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 12,
    marginBottom: 16,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: THEME.colors.surfaceHighlight,
  },
  recipientText: {
    flex: 1,
  },
  recipientLabel: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    marginBottom: 2,
  },
  recipientName: {
    color: THEME.colors.text,
    fontSize: 14,
    fontWeight: "700",
  },
  creditIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(245, 158, 11, 0.16)",
  },
  balanceCard: {
    alignItems: "center",
    paddingVertical: 12,
    marginBottom: 14,
  },
  balanceLabel: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  balanceValue: {
    color: THEME.colors.text,
    fontSize: 28,
    fontWeight: "800",
    marginTop: 3,
  },
  sendButton: {
    minHeight: 58,
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  disabledButton: {
    opacity: 0.45,
  },
  sendAmount: {
    color: "#FFF",
    fontSize: 20,
    fontWeight: "900",
  },
  sendLabel: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  note: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    textAlign: "center",
    lineHeight: 16,
    marginTop: 12,
  },
  noCredits: {
    color: THEME.colors.secondaryLight,
    fontSize: 12,
    textAlign: "center",
    marginTop: 8,
  },
  kickButton: {
    minHeight: 42,
    marginTop: 14,
    borderWidth: 1,
    borderColor: "rgba(248, 113, 113, 0.4)",
    borderRadius: THEME.radius.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  kickButtonText: {
    color: "#F87171",
    fontSize: 13,
    fontWeight: "700",
  },
});
