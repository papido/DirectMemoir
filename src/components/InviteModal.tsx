// InviteModal Component: Direct invites via WhatsApp, iMessage, and link sharing
import React, { useState } from "react";
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from "react-native";
import {
  X,
  MessageSquare,
  MessageCircle,
  Copy,
  Check,
  Share2,
  Film,
  Users,
  User,
  Lock,
  RefreshCw,
} from "lucide-react-native";
import {
  inviteViaWhatsApp,
  inviteViaIMessage,
  copyInviteLink,
  copyRoomCode,
} from "../services/sharing";
import { useAuthStore } from "../stores/authStore";
import { StoryRoom } from "../types";
import { THEME } from "../constants/theme";
import { MAX_CREW_MEMBERS } from "../constants/limits";
import { supabase } from "../services/supabase";
import { useRoomStore } from "../stores/roomStore";

interface InviteModalProps {
  visible: boolean;
  room: StoryRoom | null;
  memberCount: number;
  onClose: () => void;
}

export const InviteModal: React.FC<InviteModalProps> = ({
  visible,
  room,
  memberCount,
  onClose,
}) => {
  const currentUser = useAuthStore((s) => s.user);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isRefreshingCode, setIsRefreshingCode] = useState(false);

  if (!room) return null;

  const roomCode = room.invite_code || room.id.slice(0, 8).toLowerCase();

  const handleWhatsApp = async () => {
    setIsSending(true);
    await inviteViaWhatsApp(room, currentUser?.username);
    setIsSending(false);
  };

  const handleIMessage = async () => {
    setIsSending(true);
    await inviteViaIMessage(room, currentUser?.username);
    setIsSending(false);
  };

  const handleCopyLink = async () => {
    const ok = await copyInviteLink(room);
    if (ok) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleCopyCode = async () => {
    const ok = await copyRoomCode(roomCode);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const handleRefreshCode = async () => {
    if (!currentUser || currentUser.id !== room.created_by || isRefreshingCode) return;
    setIsRefreshingCode(true);
    try {
      const { data, error } = await supabase.rpc("refresh_crew_invite_code", {
        p_room_id: room.id,
      });
      if (error) throw error;
      if (typeof data !== "string" || !data) {
        throw new Error("The room code could not be refreshed.");
      }
      await useRoomStore.getState().updateRoom(room.id, { invite_code: data });
      setCopiedCode(false);
    } catch (error: any) {
      Alert.alert("Could not refresh code", error?.message || "Please try again.");
    } finally {
      setIsRefreshingCode(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.container}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <View style={styles.badge}>
                <Film size={14} color="#8B5CF6" />
              </View>
              <Text style={styles.modalTitle}>Invite Crew</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

          {/* Film Summary & Tap-to-Copy Room Code */}
          <View style={styles.filmCard}>
            <View style={styles.filmTitleRow}>
              <Text style={styles.filmTitle} numberOfLines={1}>
                "{room.title}"
              </Text>
              {currentUser?.id === room.created_by && (
                <TouchableOpacity
                  onPress={handleRefreshCode}
                  disabled={isRefreshingCode}
                  accessibilityRole="button"
                  accessibilityLabel="Refresh room code"
                  style={styles.refreshCodeButton}
                >
                  {isRefreshingCode ? (
                    <ActivityIndicator size="small" color="#A78BFA" />
                  ) : (
                    <View style={styles.refreshCodeContent}>
                      <RefreshCw size={14} color="#A78BFA" />
                      <Text style={styles.refreshCodeText}>Refresh code</Text>
                    </View>
                  )}
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity
              style={styles.codeRow}
              onPress={handleCopyCode}
              activeOpacity={0.7}
            >
              <View style={styles.codeTextGroup}>
                <Text style={styles.codeLabel}>Room Code:</Text>
                <Text style={styles.codeValue}>
                  {roomCode}
                </Text>
              </View>
              <View style={styles.codeCopyBadge}>
                {copiedCode ? (
                  <>
                    <Check size={13} color="#10B981" />
                    <Text
                      style={[styles.codeCopyBadgeText, { color: "#10B981" }]}
                    >
                      Copied
                    </Text>
                  </>
                ) : (
                  <>
                    <Copy size={13} color="#F59E0B" />
                    <Text style={styles.codeCopyBadgeText}>Tap to copy</Text>
                  </>
                )}
              </View>
            </TouchableOpacity>
          </View>

          {/* Crew capacity */}
          {(() => {
            const currentCrewCount = Math.max(1, memberCount);
            const isCrewFull = currentCrewCount >= MAX_CREW_MEMBERS;

            return (
              <>
                {/* Crew capacity visual bar */}
                <View
                  style={{
                    backgroundColor: "rgba(255, 255, 255, 0.04)",
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 14,
                    borderWidth: 1,
                    borderColor: isCrewFull
                      ? "rgba(239, 68, 68, 0.4)"
                      : "rgba(139, 92, 246, 0.2)",
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 8,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <Users
                        size={14}
                        color={isCrewFull ? "#EF4444" : "#A78BFA"}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: "700",
                          color: isCrewFull ? "#EF4444" : "#FFF",
                        }}
                      >
                        Crew Limit: {currentCrewCount} / {MAX_CREW_MEMBERS}{" "}
                        Members
                      </Text>
                    </View>
                    <View
                      style={{
                        paddingVertical: 2,
                        paddingHorizontal: 8,
                        borderRadius: 12,
                        backgroundColor: isCrewFull
                          ? "rgba(239, 68, 68, 0.2)"
                          : "rgba(16, 185, 129, 0.15)",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: "700",
                          color: isCrewFull ? "#EF4444" : "#10B981",
                        }}
                      >
                        {isCrewFull
                          ? "FULL (0 SEATS LEFT)"
                          : `${MAX_CREW_MEMBERS - currentCrewCount} SEATS LEFT`}
                      </Text>
                    </View>
                  </View>

                  {/* Crew seat slots */}
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    {Array.from({ length: MAX_CREW_MEMBERS }, (_, slotIdx) => {
                      const isOccupied = slotIdx < currentCrewCount;
                      return (
                        <View
                          key={slotIdx}
                          style={{
                            flex: 1,
                            height: 28,
                            borderRadius: 6,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: isOccupied
                              ? "rgba(139, 92, 246, 0.25)"
                              : "rgba(255, 255, 255, 0.05)",
                            borderWidth: 1,
                            borderColor: isOccupied
                              ? "#8B5CF6"
                              : "rgba(255, 255, 255, 0.1)",
                            borderStyle: isOccupied ? "solid" : "dashed",
                          }}
                        >
                          {isOccupied ? (
                            <User size={13} color="#A78BFA" />
                          ) : (
                            <Text
                              style={{
                                fontSize: 12,
                                color: "rgba(255, 255, 255, 0.3)",
                              }}
                            >
                              +
                            </Text>
                          )}
                        </View>
                      );
                    })}
                  </View>
                </View>

                {isCrewFull && (
                  <View
                    style={{
                      backgroundColor: "rgba(239, 68, 68, 0.15)",
                      borderWidth: 1,
                      borderColor: "rgba(239, 68, 68, 0.4)",
                      borderRadius: 10,
                      padding: 12,
                      marginBottom: 14,
                    }}
                  >
                    <Text
                      style={{
                        color: "#EF4444",
                        fontWeight: "700",
                        fontSize: 13,
                        marginBottom: 4,
                      }}
                    >
                      ⚠️ Room Has Reached Capacity
                    </Text>
                    <Text
                      style={{
                        color: "#D1D5DB",
                        fontSize: 11.5,
                        lineHeight: 16,
                      }}
                    >
                      This crew room has reached the maximum {MAX_CREW_MEMBERS}
                      -member limit. New directors cannot join until an existing
                      member leaves.
                    </Text>
                  </View>
                )}

                <Text style={styles.sectionSubtitle}>
                  {isCrewFull
                    ? "Invites are currently disabled because the crew is full:"
                    : "Direct invites send friends the room code & project details:"}
                </Text>

                {/* WhatsApp Button */}
                <TouchableOpacity
                  style={[styles.whatsAppBtn, isCrewFull && { opacity: 0.4 }]}
                  onPress={handleWhatsApp}
                  activeOpacity={0.8}
                  disabled={isSending || isCrewFull}
                >
                  <View style={styles.btnIcon}>
                    <MessageCircle size={22} color="#FFF" />
                  </View>
                  <View style={styles.btnTextCol}>
                    <Text style={styles.btnTitle}>Invite via WhatsApp</Text>
                    <Text style={styles.btnSub}>
                      Opens chat with clean copyable room code
                    </Text>
                  </View>
                </TouchableOpacity>

                {/* iMessage Button */}
                <TouchableOpacity
                  style={[styles.iMessageBtn, isCrewFull && { opacity: 0.4 }]}
                  onPress={handleIMessage}
                  activeOpacity={0.8}
                  disabled={isSending || isCrewFull}
                >
                  <View style={styles.btnIcon}>
                    <MessageSquare size={22} color="#FFF" />
                  </View>
                  <View style={styles.btnTextCol}>
                    <Text style={styles.btnTitle}>Invite via iMessage</Text>
                    <Text style={styles.btnSub}>
                      Send text message with room code
                    </Text>
                  </View>
                </TouchableOpacity>
              </>
            );
          })()}

          {/* Copy Room Code Button */}
          <TouchableOpacity
            style={styles.copyBtn}
            onPress={handleCopyCode}
            activeOpacity={0.8}
          >
            {copiedCode ? (
              <>
                <Check size={18} color="#10B981" />
                <Text style={[styles.copyBtnText, { color: "#10B981" }]}>
                  Room Code Copied to Clipboard!
                </Text>
              </>
            ) : (
              <>
                <Copy size={18} color="#A78BFA" />
                <Text style={styles.copyBtnText}>Copy Room Code</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(5, 7, 10, 0.85)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  container: {
    width: "100%",
    maxWidth: 400,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 22,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  badge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  modalTitle: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "700",
  },
  closeBtn: {
    padding: 4,
  },
  filmCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  filmTitle: {
    flex: 1,
    color: "#FFF",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 4,
  },
  filmTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 4,
  },
  refreshCodeButton: {
    padding: 6,
    marginLeft: 8,
    borderRadius: 8,
    backgroundColor: "rgba(167, 139, 250, 0.12)",
  },
  refreshCodeContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  refreshCodeText: {
    color: "#A78BFA",
    fontSize: 10,
    fontWeight: "700",
  },
  filmGenre: {
    color: THEME.colors.accentCyan,
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 8,
  },
  codeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: THEME.colors.surface,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.sm,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.25)",
    marginTop: 6,
  },
  codeTextGroup: {
    flex: 1,
    marginRight: 8,
  },
  codeLabel: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  codeValue: {
    color: "#F59E0B",
    fontSize: 12,
    fontWeight: "700",
    fontFamily: "monospace",
  },
  codeCopyBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
  },
  codeCopyBadgeText: {
    color: "#F59E0B",
    fontSize: 11,
    fontWeight: "600",
  },
  sectionSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginBottom: 14,
  },
  whatsAppBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#25D366",
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 10,
  },
  iMessageBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#007AFF",
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 12,
  },
  btnIcon: {
    marginRight: 12,
  },
  btnTextCol: {
    flex: 1,
  },
  btnTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
  },
  btnSub: {
    color: "rgba(255, 255, 255, 0.85)",
    fontSize: 11,
    marginTop: 1,
  },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.surfaceHighlight,
    borderRadius: THEME.radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.3)",
  },
  copyBtnText: {
    color: "#A78BFA",
    fontSize: 13,
    fontWeight: "600",
    marginLeft: 8,
  },
});
