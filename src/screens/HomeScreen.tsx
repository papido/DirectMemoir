import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  TextInput,
  Share,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import {
  Sparkles,
  UserPlus,
  ArrowRight,
  Clapperboard,
  Users,
  ClipboardPaste,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { useAuthStore } from "../stores/authStore";
import { useRoomStore } from "../stores/roomStore";
import { supabase } from "../services/supabase";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CreditBadge } from "../components/CreditBadge";
import { inviteViaWhatsApp, inviteViaIMessage } from "../services/sharing";
import { StoryRoom } from "../types";
import { THEME } from "../constants/theme";
import { defaultDirectorAvatarUrl } from "../constants/avatar";

interface HomeScreenProps {
  onOpenCreate: () => void;
  onOpenDirectScene: () => void;
  onOpenCrew?: (openCreate?: boolean) => void;
  onOpenCrewRoom?: (roomId: string) => void;
  onOpenRoom: (room: StoryRoom) => void;
  onOpenPremiere: (room: StoryRoom) => void;
  onOpenProfile?: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onOpenCreate,
  onOpenDirectScene,
  onOpenCrew,
  onOpenCrewRoom,
  onOpenRoom,
  onOpenPremiere,
  onOpenProfile,
}) => {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const { userRooms, joinRoomById } = useRoomStore();
  const [joinCode, setJoinCode] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [pendingJoinRoomId, setPendingJoinRoomId] = useState<string | null>(
    null,
  );
  useEffect(() => {
    if (!pendingJoinRoomId || !user?.id) return;
    let cancelled = false;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const { data, error } = await supabase.rpc("get_my_crew_join_status", {
          p_room_id: pendingJoinRoomId,
        });
        if (cancelled || error) return;
        if (data === "rejected") {
          setPendingJoinRoomId(null);
          Alert.alert(
            "Join request declined",
            "A crew member declined your request.",
          );
        } else if (data === "approved") {
          const joined = await joinRoomById(pendingJoinRoomId);
          if (cancelled || !joined) return;
          setPendingJoinRoomId(null);
          setJoinCode("");
          const room = useRoomStore.getState().activeRoom;
          if (room) {
            if (onOpenCrewRoom) onOpenCrewRoom(room.id);
            else if (onOpenCrew) onOpenCrew();
            else onOpenRoom(room);
          }
        }
      } catch (error) {
        console.warn("Join request status unavailable:", error);
      } finally {
        checking = false;
      }
    };
    void check();
    const interval = setInterval(() => void check(), 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    pendingJoinRoomId,
    user?.id,
    joinRoomById,
    onOpenCrewRoom,
    onOpenCrew,
    onOpenRoom,
  ]);

  // Identify latest active room if user is already participating in one
  const activeRoom = userRooms.find((r) => r.status !== "completed");

  const sanitizeRoomCode = (raw: string): string => {
    if (!raw) return "";
    let text = raw.trim();

    // 1. Check if user pasted full message containing "*ROOM CODE:*" or "Room Code: ..."
    const codeMatch = text.match(
      /(?:\*?ROOM\s+CODE:\*?|Room\s+Code:?)\s*([a-zA-Z0-9_-]+)/i,
    );
    if (codeMatch && codeMatch[1]) {
      return codeMatch[1].trim();
    }

    // 2. Check if text contains deep link URL like directmemoir://room/{id} or /room/{id}
    const urlMatch = text.match(
      /(?:directmemoir:\/\/|cinerelay:\/\/|https?:\/\/[^\/\s]+\/)room\/([a-zA-Z0-9_-]+)/i,
    );
    if (urlMatch && urlMatch[1]) {
      return urlMatch[1].trim();
    }

    if (text.includes("/room/")) {
      text = text.split("/room/")[1] || text;
    }

    // 3. Strip trailing parameters, hashes, or path slashes
    text = text.split("?")[0].split("#")[0].replace(/\/$/, "").trim();

    // 4. Extract UUID if present
    const uuidMatch = text.match(
      /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/,
    );
    if (uuidMatch) {
      return uuidMatch[0];
    }

    // 5. If it contains "enter or paste code: abcdef12", extract code
    const pasteCodeMatch = text.match(/(?:code:?\s*)([a-zA-Z0-9_-]{6,12})/i);
    if (pasteCodeMatch && pasteCodeMatch[1]) {
      return pasteCodeMatch[1].trim();
    }

    return text;
  };

  const handlePasteFromClipboard = async () => {
    try {
      const clipText = await Clipboard.getStringAsync();
      if (clipText && clipText.trim()) {
        const cleaned = sanitizeRoomCode(clipText.trim());
        setJoinCode(cleaned);
      }
    } catch (err) {
      console.warn("Failed to read from clipboard:", err);
    }
  };

  const handleJoin = async () => {
    const cleanCode = sanitizeRoomCode(joinCode);
    if (!cleanCode) return;
    setIsJoining(true);
    const ok = await joinRoomById(cleanCode);
    setIsJoining(false);
    if (ok) {
      const active = useRoomStore.getState().activeRoom;
      if (active) {
        setJoinCode("");
        // Navigate to Crew screen showing room crew members, NOT starting short movies automatically
        if (onOpenCrewRoom) {
          onOpenCrewRoom(active.id);
        } else if (onOpenCrew) {
          onOpenCrew();
        } else {
          onOpenRoom(active);
        }
      }
    } else {
      const joinError = useRoomStore.getState().error;
      if (joinError?.startsWith("JOIN_REQUEST_PENDING:")) {
        setPendingJoinRoomId(joinError.split(":")[1]);
        Alert.alert(
          "Join request sent",
          "An existing crew member needs to approve your request before you can join.",
        );
        return;
      }
      if (joinError === "ROOM_NOT_FOUND") {
        Alert.alert(
          "Room Not Found",
          `Could not find room with code "${cleanCode}". Please verify the code or invite link.`,
        );
      } else {
        const title =
          joinError === "This crew is unavailable to your account."
            ? "Crew unavailable"
            : joinError?.includes("maximum limit") ||
                joinError?.includes("Room is full")
              ? "Crew Full"
              : "Unable to Join Room";
        Alert.alert(title, joinError || "Unable to join this crew right now.");
      }
    }
  };

  const handleShareWhatsApp = async () => {
    if (activeRoom) {
      await inviteViaWhatsApp(activeRoom, user?.username);
    } else {
      await Share.share({
        message: `🎬 Hey! Join my Film Crew on DirectMemoir. Let's direct AI short films together! Download & join our writers room: directmemoir://home`,
      });
    }
  };

  const handleShareIMessage = async () => {
    if (activeRoom) {
      await inviteViaIMessage(activeRoom, user?.username);
    } else {
      await Share.share({
        message: `🎬 Hey! Join my Film Crew on DirectMemoir. Let's direct AI short films together! Download & join our writers room: directmemoir://home`,
      });
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Navigation Bar */}
      <View
        style={[styles.topBar, { paddingTop: Math.max(insets.top + 8, 54) }]}
      >
        <TouchableOpacity
          style={styles.userProfile}
          onPress={() => onOpenProfile?.()}
          activeOpacity={0.7}
        >
          <Image
            source={{
              uri: user?.avatar_url || defaultDirectorAvatarUrl(user?.id),
            }}
            style={styles.avatar}
          />
          <View style={{ flexShrink: 1 }}>
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
            >
              <Text style={styles.greeting}>Director 🎬</Text>
            </View>
            <Text style={styles.username} numberOfLines={1}>
              @{user?.username || "Guest"}
            </Text>
          </View>
        </TouchableOpacity>

        <CreditBadge />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces
          overScrollMode="never"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {/* Create Room Hero Banner */}
          <View style={styles.welcomeHeader}>
            <Text style={styles.welcomeTitle}>
              Direct<Text style={styles.welcomeTitleAccent}>Memoir</Text>
              <Text style={styles.welcomeTitleEmoji}> 🎬</Text>
            </Text>
            <Text style={styles.welcomeSubtitle}>
              Lights, friends, action. Make a movie solo or together. 🍿
            </Text>
          </View>

          <View style={styles.heroCard}>
            <View style={styles.heroBadge}>
              <Sparkles size={14} color="#F59E0B" />
              <Text style={styles.heroBadgeText}>AI CINEMA STUDIO</Text>
            </View>

            <TouchableOpacity
              style={[styles.modeToggleTab, styles.soloSceneOption]}
              onPress={onOpenDirectScene}
              activeOpacity={0.82}
              accessibilityRole="button"
              accessibilityLabel="Open Solo-Scene to direct one scene on your own"
            >
              <View style={[styles.modeIconWrap, styles.soloSceneIconWrap]}>
                <Sparkles size={16} color={THEME.colors.background} />
              </View>
              <View style={{ flex: 1 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Text
                    style={[styles.modeToggleTabText, styles.soloSceneTitle]}
                  >
                    Solo-Scene
                  </Text>
                  <View style={styles.durationBadge}>
                    <Text style={styles.durationBadgeText}>5s</Text>
                  </View>
                </View>
                <Text
                  style={[styles.modeToggleSubText, styles.soloSceneSubText]}
                >
                  Direct one scene on your own.
                </Text>
              </View>
              <ArrowRight size={17} color={THEME.colors.background} />
            </TouchableOpacity>

            <View style={styles.modeToggleCol}>
              <TouchableOpacity
                style={[styles.modeToggleTab, styles.crewSceneOption]}
                onPress={() => {
                  if (onOpenCrew) {
                    onOpenCrew(userRooms.length === 0);
                  } else {
                    onOpenCreate();
                  }
                }}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel="Open Crew-Scene creation with friends"
              >
                <View style={[styles.modeIconWrap, styles.crewSceneIconWrap]}>
                  <Clapperboard size={16} color={THEME.colors.background} />
                </View>
                <View style={{ flex: 1 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <Text
                      style={[styles.modeToggleTabText, styles.crewSceneTitle]}
                    >
                      Crew-Scene
                    </Text>
                    <View style={styles.durationBadge}>
                      <Text style={styles.durationBadgeText}>25s</Text>
                    </View>
                  </View>
                  <Text
                    style={[styles.modeToggleSubText, styles.crewSceneSubText]}
                  >
                    Create an intro, four 5-second scenes, and an outro with
                    your friends.
                  </Text>
                </View>
                <ArrowRight size={17} color={THEME.colors.background} />
              </TouchableOpacity>
            </View>

            <Text style={styles.heroTitle}>
              Direct a Crew-Scene With Friends
            </Text>
            <Text style={styles.heroDesc}>
              Make a 25-second movie with friends. Choose a scene and direct it
              with a simple prompt.
            </Text>
          </View>

          {/* Crew Dispatch: Join Room & Assemble Crew */}
          <View style={styles.dispatchCard}>
            <View style={styles.dispatchBadge}>
              <UserPlus size={13} color="#F59E0B" />
              <Text style={styles.dispatchBadgeText}>CREW DISPATCH</Text>
            </View>
            <Text style={styles.dispatchTitle}>Join a Production Crew</Text>
            <Text style={styles.dispatchDesc}>
              Collaborate with friends. Enter a writers room invite code or
              recruit directors to your film set.
            </Text>

            {/* Join Code Input */}
            <View style={styles.joinInputRow}>
              <TextInput
                style={styles.joinInput}
                placeholder="Enter or paste code..."
                placeholderTextColor={THEME.colors.textDim}
                value={joinCode}
                onChangeText={setJoinCode}
                autoCapitalize="none"
              />
              <TouchableOpacity
                style={styles.pasteBtn}
                onPress={handlePasteFromClipboard}
                activeOpacity={0.8}
              >
                <ClipboardPaste size={14} color="#A78BFA" />
                <Text style={styles.pasteBtnText}>Paste</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.joinBtn}
                onPress={handleJoin}
                activeOpacity={0.8}
                disabled={isJoining || !joinCode.trim()}
              >
                <Text style={styles.joinBtnText}>
                  {isJoining ? "Sending..." : "Join"}
                </Text>
                <ArrowRight size={14} color="#FFF" style={{ marginLeft: 4 }} />
              </TouchableOpacity>
            </View>
            {pendingJoinRoomId && (
              <Text style={{ color: THEME.colors.textDim, marginTop: 8 }}>
                Waiting for a crew member to approve your join request.
              </Text>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
    zIndex: 100,
    elevation: 10,
  },
  userProfile: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexShrink: 1,
    marginRight: 10,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceHighlight,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.4)",
  },
  greeting: {
    color: "#FFF",
    fontSize: 18,
    fontWeight: "800",
  },
  username: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  scrollContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 60,
  },
  welcomeHeader: {
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  welcomeEyebrow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    backgroundColor: "rgba(139, 92, 246, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.24)",
    borderRadius: THEME.radius.full,
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginBottom: 7,
  },
  welcomeEyebrowText: {
    color: "#C4B5FD",
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1,
  },
  welcomeTitle: {
    color: "#FFF",
    fontSize: 27,
    fontWeight: "900",
    letterSpacing: -0.7,
    lineHeight: 32,
  },
  welcomeTitleAccent: {
    color: "#C4B5FD",
  },
  welcomeTitleEmoji: {
    fontSize: 23,
  },
  welcomeSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  heroCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.35)",
    marginBottom: 12,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    marginTop: 2,
  },
  heroBadge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: THEME.radius.full,
    marginBottom: 10,
  },
  heroBadgeText: {
    color: "#F59E0B",
    fontSize: 10,
    fontWeight: "800",
    marginLeft: 4,
    letterSpacing: 1,
  },
  modeToggleCol: {
    gap: 8,
    marginBottom: 16,
  },
  modeToggleTab: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.md,
    backgroundColor: "rgba(255, 255, 255, 0.03)",
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    gap: 10,
  },
  modeToggleTabActive: {
    backgroundColor: "rgba(139, 92, 246, 0.12)",
    borderColor: "#8B5CF6",
  },
  soloSceneOption: {
    marginBottom: 8,
    backgroundColor: "#FDBA8C",
    borderColor: "#FDBA8C",
  },
  soloSceneIconWrap: { backgroundColor: "rgba(11, 13, 19, 0.12)" },
  soloSceneTitle: { color: THEME.colors.background },
  soloSceneSubText: { color: "rgba(11, 13, 19, 0.72)" },
  crewSceneOption: {
    backgroundColor: "#A7F3D0",
    borderColor: "#A7F3D0",
  },
  crewSceneIconWrap: { backgroundColor: "rgba(11, 13, 19, 0.12)" },
  crewSceneTitle: { color: THEME.colors.background },
  crewSceneSubText: { color: "rgba(11, 13, 19, 0.72)" },
  modeIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  modeIconWrapActive: {
    backgroundColor: "rgba(139, 92, 246, 0.25)",
  },
  modeToggleTabText: {
    color: THEME.colors.textMuted,
    fontSize: 14,
    fontWeight: "700",
  },
  modeToggleTabTextActive: {
    color: "#FFF",
  },
  modeToggleSubText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginTop: 2,
  },
  durationBadge: {
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  durationBadgeText: {
    color: "#000000",
    fontSize: 10,
    fontWeight: "700",
  },
  heroTitle: {
    color: "#FFF",
    fontSize: 20,
    fontWeight: "800",
    marginBottom: 8,
    lineHeight: 26,
  },
  heroDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  createBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    paddingVertical: 14,
  },
  createBtnText: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
  },
  dispatchCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 18,
    paddingBottom: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginTop: 2,
    marginBottom: 12,
  },
  dispatchBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: THEME.radius.full,
    alignSelf: "flex-start",
    marginBottom: 10,
    gap: 6,
  },
  dispatchBadgeText: {
    color: "#F59E0B",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  dispatchTitle: {
    color: "#FFF",
    fontSize: 20,
    fontWeight: "800",
    marginBottom: 6,
  },
  dispatchDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  joinInputRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  joinInput: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 14,
    height: 44,
    color: "#FFF",
    fontSize: 13,
  },
  pasteBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(139, 92, 246, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(139, 92, 246, 0.35)",
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    height: 44,
    gap: 4,
  },
  pasteBtnText: {
    color: "#A78BFA",
    fontSize: 12,
    fontWeight: "700",
  },
  joinBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 16,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  joinBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
  },
  shareChannelsTitleRow: {
    marginBottom: 8,
    marginTop: 4,
  },
  shareChannelsLabel: {
    color: THEME.colors.textDim,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  channelButtonsRow: {
    flexDirection: "row",
    gap: 8,
  },
  whatsAppActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#25D366",
    borderRadius: THEME.radius.md,
    height: 40,
  },
  iMessageActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#3B82F6",
    borderRadius: THEME.radius.md,
    height: 40,
  },
  actionBtnText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  sectionTitle: {
    color: "#FFF",
    fontSize: 16,
    fontWeight: "700",
    marginLeft: 8,
  },
  badgeCount: {
    color: THEME.colors.textDim,
    fontSize: 12,
    fontWeight: "700",
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  emptyCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 20,
    alignItems: "center",
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  emptyTitle: {
    color: THEME.colors.textMuted,
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 4,
  },
  emptyDesc: {
    color: THEME.colors.textDim,
    fontSize: 12,
    textAlign: "center",
  },
  roomCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  roomLeft: {
    flex: 1,
  },
  genrePill: {
    alignSelf: "flex-start",
    backgroundColor: "rgba(139, 92, 246, 0.2)",
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    marginBottom: 4,
  },
  genrePillText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: "700",
  },
  roomTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 4,
  },
  roomMetaRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  roomMetaText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginLeft: 4,
  },
  statusDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: THEME.colors.textDim,
    marginHorizontal: 6,
  },
  filmVaultCard: {
    flexDirection: "row",
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    overflow: "hidden",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  filmVaultThumb: {
    width: 100,
    height: 84,
    backgroundColor: "#05070A",
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
  },
  durationTag: {
    position: "absolute",
    bottom: 4,
    right: 4,
    backgroundColor: "rgba(0,0,0,0.7)",
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  durationTagText: {
    color: "#FFF",
    fontSize: 9,
    fontWeight: "700",
  },
  filmVaultDetails: {
    flex: 1,
    padding: 12,
    justifyContent: "center",
  },
  filmVaultTitle: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 2,
  },
  filmVaultGenre: {
    color: THEME.colors.accentCyan,
    fontSize: 12,
    marginBottom: 6,
  },
  filmVaultAction: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: "600",
  },
  signOutBtn: {
    alignItems: "center",
    marginTop: 24,
    paddingVertical: 10,
  },
  signOutText: {
    color: THEME.colors.textDim,
    fontSize: 12,
    textDecorationLine: "underline",
  },
});
