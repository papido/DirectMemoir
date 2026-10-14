// LobbyScreen: Pre-game room lobby with Turn Order & Direct WhatsApp/iMessage invites
import React, { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
} from "react-native";
import {
  ArrowLeft,
  Users,
  MessageCircle,
  MessageSquare,
  Play,
  Share2,
  Sparkles,
  CheckCircle2,
  UserCheck,
} from "lucide-react-native";
import { InviteModal } from "../components/InviteModal";
import { JoinRoomAuthModal } from "../components/JoinRoomAuthModal";
import { CreditBadge } from "../components/CreditBadge";
import { inviteViaWhatsApp, inviteViaIMessage } from "../services/sharing";
import { useAuthStore } from "../stores/authStore";
import { useRoomStore } from "../stores/roomStore";
import { StoryRoom } from "../types";
import { THEME } from "../constants/theme";

interface LobbyScreenProps {
  room: StoryRoom;
  onBack: () => void;
  onStartStory: () => void;
  openCheckInOnLoad?: boolean;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  room,
  onBack,
  onStartStory,
  openCheckInOnLoad = false,
}) => {
  const currentUser = useAuthStore((s) => s.user);
  const members = useRoomStore((s) => s.members);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const needsAccountCheckIn = !currentUser || currentUser.id.startsWith("guest_");
  const isMember = members.some((m) => m.user_id === currentUser?.id);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(
    openCheckInOnLoad || (needsAccountCheckIn && !isMember),
  );

  // Dynamic turn slots: If more than 2 friends joined (>3 total), expand slots for ensemble directing
  const isEnsemble = members.length > 3;
  const totalSlotsCount = isEnsemble
    ? Math.min(12, Math.max(members.length, 4))
    : 3;

  const turnSlots = Array.from({ length: totalSlotsCount }).map((_, i) => ({
    index: i + 1,
    title: `Scene ${i + 1} (${i * 5}s - ${(i + 1) * 5}s)`,
    desc:
      i === 0
        ? "The Hook & Exposition"
        : i === totalSlotsCount - 1
          ? "The Climax & Resolution"
          : `Scene ${i + 1} Progression`,
  }));

  return (
    <View style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={onBack}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <ArrowLeft size={20} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {room.title}
        </Text>
        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Movie Billboard Card */}
        <View style={styles.billboardCard}>
          {room.project_type === "friends_highlights" ? (
            <View
              style={[
                styles.genreBadge,
                {
                  backgroundColor: "rgba(245, 158, 11, 0.15)",
                  borderColor: "rgba(245, 158, 11, 0.3)",
                },
              ]}
            >
              <Sparkles size={12} color="#F59E0B" />
              <Text style={[styles.genreBadgeText, { color: "#F59E0B" }]}>
                ⭐ Friends Highlights • Single/Multi-Character Cuts
              </Text>
            </View>
          ) : (
            <View
              style={[
                styles.genreBadge,
                {
                  backgroundColor: "rgba(6, 182, 212, 0.15)",
                  borderColor: "rgba(6, 182, 212, 0.3)",
                },
              ]}
            >
              <Text style={[styles.genreBadgeText, { color: "#22D3EE" }]}>
                {room.project_type === "friend_scene"
                  ? "🎬 25s Friend-Scene (4 Scenes • 5 seconds each)"
                  : `🎬 ${room.scene_count === 4 ? 25 : 19}s Micro-Scene (${room.scene_count === 4 ? 4 : 3} Scenes • 5 seconds each)`}
              </Text>
            </View>
          )}
          <Text style={styles.billboardTitle}>"{room.title}"</Text>
          <Text style={styles.billboardSub}>
            {isEnsemble
              ? `Ensemble Directing Room (${members.length} Directors)`
              : room.project_type === "friend_scene"
                ? "Friend-Scene crew room (4 scenes, 25s movie)"
                : `Turn-Based Writers Room (${room.scene_count === 4 ? "4 Scenes = 25s" : "3 Scenes = 19s"} Micro-Scene)`}
          </Text>
        </View>

        {/* Dedicated WhatsApp & iMessage Invite Bar */}
        <View style={styles.inviteCard}>
          <View style={styles.inviteHeader}>
            <Users size={16} color="#F59E0B" />
            <Text style={styles.inviteHeaderText}>
              Invite Friends to Direct With You
            </Text>
          </View>
          <Text style={styles.inviteDesc}>
            Send your room link so friends can take turn writing scenes:
          </Text>

          <View style={styles.inviteActions}>
            <TouchableOpacity
              style={styles.whatsAppBtn}
              activeOpacity={0.8}
              onPress={() => inviteViaWhatsApp(room, currentUser?.username)}
            >
              <MessageCircle size={18} color="#FFF" />
              <Text style={styles.inviteBtnText}>WhatsApp</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.iMessageBtn}
              activeOpacity={0.8}
              onPress={() => inviteViaIMessage(room, currentUser?.username)}
            >
              <MessageSquare size={18} color="#FFF" />
              <Text style={styles.inviteBtnText}>iMessage</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.shareMoreBtn}
              activeOpacity={0.8}
              onPress={() => setInviteModalOpen(true)}
            >
              <Share2 size={18} color="#A78BFA" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Turn Sequence Board */}
        <Text style={styles.sectionTitle}>Turn Order & Storyboard Slots</Text>

        {turnSlots.map((slot) => {
          const assignedMember = members[slot.index - 1];
          const isMe = assignedMember?.user_id === currentUser?.id;

          return (
            <View key={slot.index} style={styles.turnCard}>
              <View style={styles.turnIndexBadge}>
                <Text style={styles.turnIndexText}>{slot.index}</Text>
              </View>

              <View style={styles.turnInfo}>
                <Text style={styles.turnSlotTitle}>{slot.title}</Text>
                <Text style={styles.turnSlotDesc}>{slot.desc}</Text>
                <View style={styles.memberTagRow}>
                  {assignedMember ? (
                    <>
                      <Image
                        source={{
                          uri:
                            assignedMember.profile?.avatar_url ||
                            `https://api.dicebear.com/7.x/bottts/png?seed=${assignedMember.user_id}`,
                        }}
                        style={styles.memberAvatar}
                      />
                      <Text style={styles.memberName}>
                        @{assignedMember.profile?.username || "Writer"}{" "}
                        {isMe && "(You)"}
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.waitingText}>
                      Waiting for friend or solo relay...
                    </Text>
                  )}
                </View>
              </View>

              {assignedMember && <CheckCircle2 size={18} color="#10B981" />}
            </View>
          );
        })}

        {/* Sign-in CTA for invited users who are not signed in yet */}
        {needsAccountCheckIn && (
          <TouchableOpacity
            style={styles.guestCheckInBanner}
            onPress={() => setAuthModalOpen(true)}
            activeOpacity={0.8}
          >
            <View style={styles.guestCheckInLeft}>
              <UserCheck size={18} color="#F59E0B" />
              <View style={{ marginLeft: 10, flex: 1 }}>
                <Text style={styles.guestCheckInTitle}>Account Check-In</Text>
                <Text style={styles.guestCheckInSub}>
                  {currentUser
                    ? `Playing as @${currentUser.username}. Sign in or create an account to join.`
                    : "Sign in or create an account to join this crew."}
                </Text>
              </View>
            </View>
            <Text style={styles.guestCheckInAction}>Continue →</Text>
          </TouchableOpacity>
        )}

        {/* Start Game CTA */}
        <TouchableOpacity
          style={styles.startBtn}
          onPress={onStartStory}
          activeOpacity={0.8}
        >
          <Play size={18} color="#FFF" fill="#FFF" style={{ marginRight: 8 }} />
          <Text style={styles.startBtnText}>Lock In & Start Writing</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Invite Modal */}
      <InviteModal
        visible={inviteModalOpen}
        room={room}
        memberCount={Math.max(1, members.length)}
        onClose={() => setInviteModalOpen(false)}
      />

      {/* In-Room Check-In Modal (Sign In / Sign Up) */}
      <JoinRoomAuthModal
        visible={authModalOpen}
        room={room}
        onClose={() => setAuthModalOpen(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
  },
  backBtn: {
    padding: 6,
  },
  headerTitle: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "700",
    flex: 1,
    marginHorizontal: 10,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  billboardCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 16,
  },
  genreBadge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 4,
    marginBottom: 8,
  },
  genreBadgeText: {
    color: "#A78BFA",
    fontSize: 11,
    fontWeight: "700",
    marginLeft: 5,
  },
  billboardTitle: {
    color: "#FFF",
    fontSize: 22,
    fontWeight: "800",
    marginBottom: 4,
  },
  billboardSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  ensembleBadgeWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    borderRadius: THEME.radius.sm,
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginTop: 8,
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
  },
  ensembleBadgeText: {
    color: "#F59E0B",
    fontSize: 11,
    fontWeight: "700",
    marginLeft: 5,
  },
  inviteCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
    marginBottom: 20,
  },
  inviteHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 4,
  },
  inviteHeaderText: {
    color: "#F59E0B",
    fontSize: 13,
    fontWeight: "700",
    marginLeft: 6,
  },
  inviteDesc: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginBottom: 14,
  },
  inviteActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  whatsAppBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#25D366",
    borderRadius: THEME.radius.md,
    paddingVertical: 10,
    marginRight: 8,
  },
  iMessageBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#007AFF",
    borderRadius: THEME.radius.md,
    paddingVertical: 10,
    marginRight: 8,
  },
  inviteBtnText: {
    color: "#FFF",
    fontSize: 12,
    fontWeight: "700",
    marginLeft: 6,
  },
  shareMoreBtn: {
    backgroundColor: THEME.colors.surfaceHighlight,
    width: 42,
    height: 42,
    borderRadius: THEME.radius.md,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.3)",
  },
  sectionTitle: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 12,
  },
  turnCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  turnIndexBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.colors.surfaceHighlight,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  turnIndexText: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
  },
  turnInfo: {
    flex: 1,
  },
  turnSlotTitle: {
    color: "#FFF",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 2,
  },
  turnSlotDesc: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginBottom: 6,
  },
  memberTagRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  memberAvatar: {
    width: 18,
    height: 18,
    borderRadius: 9,
    marginRight: 6,
  },
  memberName: {
    color: THEME.colors.accentCyan,
    fontSize: 12,
    fontWeight: "600",
  },
  waitingText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontStyle: "italic",
  },
  startBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    paddingVertical: 16,
    marginTop: 16,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  startBtnText: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "700",
  },
  guestCheckInBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(245, 158, 11, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.35)",
    borderRadius: THEME.radius.md,
    padding: 14,
    marginTop: 14,
  },
  guestCheckInLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  guestCheckInTitle: {
    color: "#F59E0B",
    fontSize: 13,
    fontWeight: "700",
    marginBottom: 2,
  },
  guestCheckInSub: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 15,
  },
  guestCheckInAction: {
    color: "#F59E0B",
    fontSize: 12,
    fontWeight: "700",
    marginLeft: 8,
  },
});
