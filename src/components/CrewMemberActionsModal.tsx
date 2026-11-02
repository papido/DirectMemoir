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
import { X } from "lucide-react-native";
import { RoomMember } from "../types";
import { THEME } from "../constants/theme";
import { defaultDirectorAvatarUrl } from "../constants/avatar";
import { supabase } from "../services/supabase";
import { useAuthStore } from "../stores/authStore";
import { useRoomStore } from "../stores/roomStore";
import { useReportedMemberStore } from "../stores/reportedMemberStore";
import { ReportContentModal } from "./ReportContentModal";

interface CrewMemberActionsModalProps {
  visible: boolean;
  recipient: RoomMember | null;
  roomId: string;
  hostUserId: string | null;
  onClose: () => void;
}

export const CrewMemberActionsModal: React.FC<CrewMemberActionsModalProps> = ({
  visible,
  recipient,
  roomId,
  hostUserId,
  onClose,
}) => {
  const [isKicking, setIsKicking] = useState(false);
  const [isBlocking, setIsBlocking] = useState(false);
  const [isReporting, setIsReporting] = useState(false);
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const canKick = !!currentUserId && !!recipient && recipient.user_id !== currentUserId;
  const recipientName = recipient?.profile?.username || "crew member";

  const kickMember = async () => {
    if (!recipient || !canKick || isKicking || isBlocking) return;
    setIsKicking(true);
    try {
      const { error } = await supabase.rpc("kick_crew_member", {
        p_room_id: roomId,
        p_user_id: recipient.user_id,
      });
      if (error) throw error;
      await Promise.all([
        useRoomStore.getState().loadRoomDetails(roomId),
        useRoomStore.getState().fetchUserRooms(),
      ]);
      onClose();
      Alert.alert("Member removed", `${recipientName} has been removed from this crew.`);
    } catch (error) {
      Alert.alert("Could not remove member", error instanceof Error ? error.message : "Please try again.");
    } finally { setIsKicking(false); }
  };
  const confirmKick = () => {
    if (!canKick || isKicking || isBlocking) return;
    const ownershipMessage = recipient?.user_id === hostUserId ? " You will become the crew host." : "";
    Alert.alert(`Kick ${recipientName}?`, `They will lose access to this crew and need approval to rejoin. Their existing contributions will stay in the crew.${ownershipMessage}`, [
      { text: "Cancel", style: "cancel" },
      { text: "Kick Member", style: "destructive", onPress: () => void kickMember() },
    ]);
  };
  const blockAndRemoveMember = async () => {
    if (!recipient || !canKick || isBlocking || isKicking) return;
    setIsBlocking(true);
    try {
      const { data, error } = await supabase.rpc("block_crew_member", {
        p_room_id: roomId,
        p_blocked_user_id: recipient.user_id,
      });
      if (error) throw error;
      if (!data?.success) throw new Error("Could not block this crew member. Please try again.");
      await Promise.all([
        useRoomStore.getState().loadRoomDetails(roomId),
        useRoomStore.getState().fetchUserRooms(),
      ]);
      await useReportedMemberStore.getState().refresh(roomId);
      onClose();
      Alert.alert(
        "User blocked",
        `${recipientName} was removed from the crews you share. Their existing contributions remain visible to other crew members.`,
      );
    } catch (error) {
      Alert.alert(
        "Could not block user",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setIsBlocking(false);
    }
  };
  const confirmBlock = () => {
    if (!canKick || isBlocking || isKicking) return;
    Alert.alert(
      `Block @${recipientName}?`,
      "They will be removed from every crew you share, and you will not see their contributions. They cannot rejoin a crew you are in unless you unblock them. If they host a shared crew, you will become its host. Their existing contributions remain visible to other crew members.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Block and Remove",
          style: "destructive",
          onPress: () => void blockAndRemoveMember(),
        },
      ],
    );
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => { if (!isKicking && !isBlocking) onClose(); }}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Crew member</Text>
            <TouchableOpacity
              onPress={onClose}
              disabled={isKicking || isBlocking}
              style={styles.closeButton}
              accessibilityRole="button"
              accessibilityLabel="Close crew member actions"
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
                <Text style={styles.recipientLabel}>Crew member</Text>
                <Text style={styles.recipientName} numberOfLines={1}>
                  {recipientName}
                </Text>
              </View>
            </View>
          )}

          {canKick && (
            <TouchableOpacity style={[styles.kickButton, (isKicking || isBlocking) && styles.disabledButton]}
              onPress={confirmKick} disabled={isKicking || isBlocking}
              accessibilityRole="button" accessibilityLabel={`Kick ${recipientName} from crew`}>
              {isKicking ? <ActivityIndicator color="#F87171" /> : <Text style={styles.kickButtonText}>Kick Member</Text>}
            </TouchableOpacity>
          )}
          {canKick && (
            <TouchableOpacity
              style={[styles.blockButton, (isBlocking || isKicking) && styles.disabledButton]}
              onPress={confirmBlock}
              disabled={isBlocking || isKicking}
              accessibilityRole="button"
              accessibilityLabel={`Block ${recipientName} and remove them from shared crews`}
            >
              {isBlocking ? (
                <ActivityIndicator color="#F87171" />
              ) : (
                <Text style={styles.kickButtonText}>Block User and Remove</Text>
              )}
            </TouchableOpacity>
          )}
          {canKick && recipient && (
            <TouchableOpacity
              style={[styles.reportButton, (isKicking || isBlocking) && styles.disabledButton]}
              onPress={() => setIsReporting(true)}
              disabled={isKicking || isBlocking}
              accessibilityRole="button"
              accessibilityLabel={`Report ${recipientName}`}
            >
              <Text style={styles.reportButtonText}>Report Member</Text>
            </TouchableOpacity>
          )}

        </View>
      </View>
      {isReporting && recipient && (
        <ReportContentModal
          target={{
            roomId,
            type: "member",
            userId: recipient.user_id,
            label: recipientName,
          }}
          onClose={() => setIsReporting(false)}
          onBlocked={() => {
            setIsReporting(false);
            onClose();
            Alert.alert(
              "User blocked",
              `${recipientName} was removed from the crews you share. Their existing contributions remain visible to other crew members.`,
            );
          }}
        />
      )}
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
  disabledButton: {
    opacity: 0.45,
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
  blockButton: {
    minHeight: 42,
    marginTop: 10,
    borderWidth: 1,
    borderColor: "rgba(248, 113, 113, 0.65)",
    borderRadius: THEME.radius.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(239, 68, 68, 0.16)",
  },
  reportButton: {
    minHeight: 42,
    marginTop: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.surfaceHighlight,
  },
  reportButtonText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: "700",
  },
});
