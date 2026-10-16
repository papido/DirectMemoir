import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { X } from "lucide-react-native";
import { THEME } from "../constants/theme";
import { supabase } from "../services/supabase";
import { useRoomStore } from "../stores/roomStore";
import { useReportedMemberStore } from "../stores/reportedMemberStore";

interface BlockedUser {
  user_id: string;
  username: string;
}

interface BlockedUsersModalProps {
  visible: boolean;
  onClose: () => void;
}

export const BlockedUsersModal: React.FC<BlockedUsersModalProps> = ({
  visible,
  onClose,
}) => {
  const [users, setUsers] = useState<BlockedUser[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    const { data, error: loadError } = await supabase.rpc("get_my_blocked_users");
    if (loadError) {
      setError("Could not load blocked users. Please try again.");
      setIsLoading(false);
      return;
    }
    setUsers((data ?? []) as BlockedUser[]);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    if (visible) void loadUsers();
  }, [loadUsers, visible]);

  const unblockUser = (user: BlockedUser) => {
    Alert.alert(
      `Unblock @${user.username}?`,
      "They may be able to join a crew you are in again, but crew membership still requires approval.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unblock",
          onPress: async () => {
            setBusyUserId(user.user_id);
            try {
              const { data, error: unblockError } = await supabase.rpc(
                "unblock_crew_member",
                { p_blocked_user_id: user.user_id },
              );
              if (unblockError) throw unblockError;
              if (!data?.success) throw new Error("The block could not be removed.");
              const activeRoomId = useRoomStore.getState().activeRoom?.id;
              if (activeRoomId) {
                await useReportedMemberStore.getState().refresh(activeRoomId);
              }
              await loadUsers();
            } catch (unblockFailure) {
              Alert.alert(
                "Could not unblock user",
                unblockFailure instanceof Error
                  ? unblockFailure.message
                  : "Please try again.",
              );
            } finally {
              setBusyUserId(null);
            }
          },
        },
      ],
    );
  };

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
            <Text style={styles.title}>Blocked Users</Text>
            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel="Close blocked users"
            >
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>
          <Text style={styles.subtitle}>
            Blocked users are removed from crews you share with them. You will not
            see their crew content, and they cannot rejoin a crew you are in unless
            you unblock them first.
          </Text>

          {isLoading ? (
            <View style={styles.stateBox}>
              <ActivityIndicator color={THEME.colors.primaryLight} />
              <Text style={styles.stateText}>Loading blocked users…</Text>
            </View>
          ) : error ? (
            <View style={styles.stateBox}>
              <Text style={styles.stateText}>{error}</Text>
              <TouchableOpacity onPress={() => void loadUsers()}>
                <Text style={styles.retryText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : users.length === 0 ? (
            <View style={styles.stateBox}>
              <Text style={styles.stateText}>You have not blocked anyone.</Text>
            </View>
          ) : (
            <ScrollView style={styles.list}>
              {users.map((user) => (
                <View key={user.user_id} style={styles.userRow}>
                  <Text style={styles.username} numberOfLines={1}>
                    @{user.username}
                  </Text>
                  <TouchableOpacity
                    style={styles.unblockButton}
                    onPress={() => unblockUser(user)}
                    disabled={busyUserId === user.user_id}
                    accessibilityRole="button"
                    accessibilityLabel={`Unblock ${user.username}`}
                  >
                    {busyUserId === user.user_id ? (
                      <ActivityIndicator size="small" color={THEME.colors.accentCyan} />
                    ) : (
                      <Text style={styles.unblockText}>Unblock</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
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
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    maxHeight: "78%",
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
  },
  title: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
  },
  subtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 10,
    marginBottom: 14,
  },
  stateBox: {
    minHeight: 110,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  stateText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  retryText: {
    color: THEME.colors.accentCyan,
    fontWeight: "700",
    padding: 6,
  },
  list: {
    flexGrow: 0,
  },
  userRow: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    gap: 12,
  },
  username: {
    flex: 1,
    color: "#FFF",
    fontSize: 14,
    fontWeight: "600",
  },
  unblockButton: {
    minWidth: 78,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: "rgba(34, 211, 238, 0.4)",
    backgroundColor: "rgba(6, 182, 212, 0.08)",
  },
  unblockText: {
    color: THEME.colors.accentCyan,
    fontSize: 12,
    fontWeight: "700",
  },
});
