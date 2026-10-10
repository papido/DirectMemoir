import React, { useEffect, useState } from "react";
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
import { ArrowRight, Ban, Flag, X, Zap } from "lucide-react-native";
import { ReportContentModal } from "./ReportContentModal";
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
  onClose: () => void;
}

export const ShareCreditModal: React.FC<ShareCreditModalProps> = ({
  visible,
  recipient,
  roomId,
  onClose,
}) => {
  const [isSending, setIsSending] = useState(false);
  const [isReporting, setIsReporting] = useState(false);
  const [isBlocking, setIsBlocking] = useState(false);
  const [isCheckingBlock, setIsCheckingBlock] = useState(false);
  const [blockStatus, setBlockStatus] = useState<{
    blockedByMe: boolean;
    blockedYou: boolean;
  } | null>(null);
  const credits = useAuthStore((state) => state.user?.credits_balance ?? 0);
  const recipientName = recipient?.profile?.username || "crew member";

  useEffect(() => {
    if (!visible || !recipient) {
      setBlockStatus(null);
      setIsReporting(false);
      return;
    }

    let cancelled = false;
    setBlockStatus(null);
    setIsCheckingBlock(true);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("get_crew_block_status", {
          p_other_user_id: recipient.user_id,
        });
        if (error) throw error;
        if (!cancelled) {
          setBlockStatus({
            blockedByMe: data?.blocked_by_me === true,
            blockedYou: data?.blocked_you === true,
          });
        }
      } catch (error) {
        console.warn("Could not load crew block status:", error);
        if (!cancelled) {
          Alert.alert("Could not check block status", "Please close and reopen this window to try again.");
        }
      } finally {
        if (!cancelled) setIsCheckingBlock(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visible, recipient?.user_id]);

  const applyBlockChange = async (isUnblocking: boolean) => {
    if (!recipient || isBlocking) return;
    setIsBlocking(true);
    try {
      const { data, error } = await supabase.rpc(
        isUnblocking ? "unblock_crew_member" : "block_crew_member",
        isUnblocking
          ? { p_blocked_user_id: recipient.user_id }
          : { p_room_id: roomId, p_blocked_user_id: recipient.user_id },
      );
      if (error) throw error;
      if (!data?.success) {
        throw new Error(
          data?.error === "room_member_required"
            ? "Both people must still be in this crew to block a member here."
            : "Could not update the block. Please try again.",
        );
      }

      setBlockStatus((current) => ({
        blockedByMe: !isUnblocking,
        blockedYou: current?.blockedYou ?? false,
      }));
      Alert.alert(
        isUnblocking ? "Member unblocked" : "Member blocked",
        isUnblocking
          ? `${recipientName}'s individual content is visible again. Credit sharing is available unless they have also blocked you.`
          : `Their individual scenes are hidden from you and credit sharing is disabled between you. Shared crews and completed group films remain accessible. Manage blocks in Profile.`,
      );
      onClose();
      await useRoomStore.getState().fetchUserRooms();
    } catch (error) {
      Alert.alert(
        isUnblocking ? "Could not unblock member" : "Could not block member",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setIsBlocking(false);
    }
  };

  const confirmBlockChange = () => {
    if (!recipient || isBlocking || !blockStatus) return;
    const isUnblocking = blockStatus.blockedByMe;
    Alert.alert(
      `${isUnblocking ? "Unblock" : "Block"} ${recipientName}?`,
      isUnblocking
        ? `Show ${recipientName}'s individual content again?`
        : `Hide this member's individual scenes from you and stop credit sharing between you. No one is removed from the crew. Completed group films remain visible and may include this member. You can undo this in Profile → Blocked users.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: isUnblocking ? "Unblock" : "Block",
          style: isUnblocking ? "default" : "destructive",
          onPress: () => void applyBlockChange(isUnblocking),
        },
      ],
    );
  };

  const sendOneCredit = async () => {
    if (!recipient || isSending) return;
    setIsSending(true);
    try {
      const { data, error } = await supabase.rpc("share_crew_credit", {
        p_room_id: roomId,
        p_recipient_id: recipient.user_id,
      });

      if (error) throw error;
      if (!data?.success) {
        const message =
          data?.error === "blocked_relationship"
            ? "Credits can't be shared while either member has blocked the other."
            : data?.error === "insufficient_credits"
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

  if (visible && isReporting && recipient) {
    return <ReportContentModal target={{ roomId, type: "member", userId: recipient.user_id, label: recipientName }}
      onClose={() => { setIsReporting(false); onClose(); }} />;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Share a credit</Text>
            <TouchableOpacity
              onPress={onClose}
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
            style={[styles.sendButton, (isSending || credits < 1 || isCheckingBlock || !blockStatus || blockStatus.blockedByMe || blockStatus.blockedYou) && styles.disabledButton]}
            onPress={sendOneCredit}
            disabled={isSending || credits < 1 || isCheckingBlock || !blockStatus || blockStatus.blockedByMe || blockStatus.blockedYou || !recipient}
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

          {recipient && (
            <View style={styles.blockSection}>
              <TouchableOpacity style={styles.blockButton} onPress={() => setIsReporting(true)}
                disabled={isBlocking || isSending} accessibilityRole="button" accessibilityLabel={`Report ${recipientName}`}>
                <Flag size={16} color="#F87171" /><Text style={styles.blockButtonText}>Report member</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.blockButton,
                  blockStatus?.blockedByMe && styles.unblockButton,
                  (isCheckingBlock || isBlocking || !blockStatus) && styles.disabledButton,
                ]}
                onPress={confirmBlockChange}
                disabled={isCheckingBlock || isBlocking || !blockStatus}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`${blockStatus?.blockedByMe ? "Unblock" : "Block"} ${recipientName}`}
              >
                {isBlocking || isCheckingBlock ? (
                  <ActivityIndicator color="#F87171" size="small" />
                ) : (
                  <>
                    <Ban size={16} color={blockStatus?.blockedByMe ? THEME.colors.text : "#F87171"} />
                    <Text style={[styles.blockButtonText, blockStatus?.blockedByMe && styles.unblockButtonText]}>
                      {blockStatus?.blockedByMe ? "Unblock member" : "Block member"}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
              {blockStatus?.blockedYou && !blockStatus.blockedByMe && (
                <Text style={styles.blockStatusNote}>
                  This member has blocked you. Credit sharing is unavailable.
                </Text>
              )}
            </View>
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
  blockSection: {
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
  },
  blockButton: {
    minHeight: 44,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: "rgba(248, 113, 113, 0.4)",
    backgroundColor: "rgba(239, 68, 68, 0.08)",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  blockButtonText: {
    color: "#F87171",
    fontSize: 13,
    fontWeight: "700",
  },
  unblockButton: {
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surfaceSubtle,
  },
  unblockButtonText: {
    color: THEME.colors.text,
  },
  blockStatusNote: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    textAlign: "center",
    marginTop: 8,
  },
});
