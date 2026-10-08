// NudgeModal Component: Alert/nudge crew members via WhatsApp, iMessage, and native share to direct their scene
import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
} from 'react-native';
import {
  X,
  Bell,
  MessageCircle,
  MessageSquare,
  Copy,
  Check,
  Share2,
  Users,
  Clapperboard,
} from 'lucide-react-native';
import {
  nudgeViaWhatsApp,
  nudgeViaIMessage,
  copyNudgeMessage,
  shareNudge,
} from '../services/sharing';
import { useAuthStore } from '../stores/authStore';
import { StoryRoom, RoomMember } from '../types';
import { THEME } from '../constants/theme';

interface NudgeModalProps {
  visible: boolean;
  room: StoryRoom | null;
  movieTitle?: string;
  projectType?: 'micro_scene' | 'friend_scene' | 'friends_highlights';
  sceneNum: number;
  targetMember?: RoomMember | null;
  allMembers?: RoomMember[];
  onClose: () => void;
}

export const NudgeModal: React.FC<NudgeModalProps> = ({
  visible,
  room,
  movieTitle,
  projectType,
  sceneNum,
  targetMember,
  allMembers = [],
  onClose,
}) => {
  const currentUser = useAuthStore((s) => s.user);
  const [selectedMember, setSelectedMember] = useState<RoomMember | null>(targetMember || null);
  const [copied, setCopied] = useState(false);
  const [isSending, setIsSending] = useState(false);

  // Filter out the current user so they don't nudge themselves
  const otherMembers = allMembers.filter((m) => m.user_id !== currentUser?.id);

  // Sync selectedMember whenever targetMember changes or modal opens
  useEffect(() => {
    if (targetMember && targetMember.user_id !== currentUser?.id) {
      setSelectedMember(targetMember);
    } else if (otherMembers.length > 0) {
      setSelectedMember(otherMembers[0]);
    } else {
      setSelectedMember(null);
    }
  }, [targetMember, visible]);

  if (!room) return null;

  const effectiveTitle = movieTitle?.trim() || room.title;
  const effectiveProjectType = projectType || room.project_type || 'friend_scene';
  const sceneSeconds = effectiveProjectType === 'friend_scene' ? 5 : 10;
  const formatLabel = effectiveProjectType === 'friend_scene' ? 'Friend-Scene' :
    effectiveProjectType === 'friends_highlights' ? 'Friends Highlights' : 'Micro-Scene';
  const targetName = selectedMember?.profile?.username;
  const senderName = currentUser?.username;

  const handleWhatsApp = async () => {
    setIsSending(true);
    await nudgeViaWhatsApp(
      room,
      sceneNum,
      targetName,
      senderName,
      effectiveTitle,
      effectiveProjectType,
    );
    setIsSending(false);
  };

  const handleIMessage = async () => {
    setIsSending(true);
    await nudgeViaIMessage(
      room,
      sceneNum,
      targetName,
      senderName,
      effectiveTitle,
      effectiveProjectType,
    );
    setIsSending(false);
  };

  const handleCopy = async () => {
    const ok = await copyNudgeMessage(
      room,
      sceneNum,
      targetName,
      senderName,
      effectiveTitle,
      effectiveProjectType,
    );
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleShare = async () => {
    await shareNudge(
      room,
      sceneNum,
      targetName,
      senderName,
      effectiveTitle,
      effectiveProjectType,
    );
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.container}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <View style={styles.badge}>
                <Bell size={15} color="#F59E0B" />
              </View>
              <View>
                <Text style={styles.modalTitle}>Nudge Crew Member</Text>
                <Text style={styles.modalSub}>
                  Scene {sceneNum} ({sceneSeconds}s) • {formatLabel}
                </Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

          {/* Film & Scene Banner */}
          <View style={styles.sceneBanner}>
            <View style={styles.sceneBadge}>
              <Clapperboard size={12} color="#22D3EE" />
              <Text style={styles.sceneBadgeText}>SCENE {sceneNum}</Text>
            </View>
            <Text style={styles.filmTitle} numberOfLines={1}>
              "{effectiveTitle}"
            </Text>
            <Text style={styles.sceneSubtitle}>
              {selectedMember?.profile?.username
                ? `Ready for @${selectedMember.profile.username} to take the director's chair!`
                : 'Ready for a crew member to take the director’s chair!'}
            </Text>
          </View>

          {/* Member Selector (if multiple crew members exist) */}
          {otherMembers.length > 0 && (
            <View style={styles.memberSelectSection}>
              <Text style={styles.sectionLabel}>Select Who to Nudge:</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.memberChipsRow}
              >
                {/* Option: Entire Crew */}
                <TouchableOpacity
                  style={[
                    styles.memberChip,
                    selectedMember === null && styles.memberChipSelected,
                  ]}
                  onPress={() => setSelectedMember(null)}
                  activeOpacity={0.7}
                >
                  <Users size={12} color={selectedMember === null ? '#FFF' : THEME.colors.textMuted} />
                  <Text
                    style={[
                      styles.memberChipText,
                      selectedMember === null && styles.memberChipTextSelected,
                    ]}
                  >
                    All Crew
                  </Text>
                </TouchableOpacity>

                {/* Individual Member Chips */}
                {otherMembers.map((m) => {
                  const isSelected = selectedMember?.user_id === m.user_id;
                  const username = m.profile?.username || 'member';
                  const avatar = m.profile?.avatar_url;

                  return (
                    <TouchableOpacity
                      key={m.user_id}
                      style={[styles.memberChip, isSelected && styles.memberChipSelected]}
                      onPress={() => setSelectedMember(m)}
                      activeOpacity={0.7}
                    >
                      {avatar ? (
                        <Image source={{ uri: avatar }} style={styles.memberChipAvatar} />
                      ) : (
                        <View style={styles.memberChipAvatarFallback}>
                          <Text style={styles.memberChipAvatarText}>
                            {username.charAt(0).toUpperCase()}
                          </Text>
                        </View>
                      )}
                      <Text
                        style={[
                          styles.memberChipText,
                          isSelected && styles.memberChipTextSelected,
                        ]}
                      >
                        @{username}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {otherMembers.length === 0 && (
            <View style={styles.soloCrewNotice}>
              <Text style={styles.soloCrewNoticeText}>
                No other members in this room yet. Alert a friend via WhatsApp or iMessage to join and direct Scene {sceneNum}!
              </Text>
            </View>
          )}

          {/* Action Channels */}
          <View style={styles.actionsList}>
            {/* WhatsApp Button */}
            <TouchableOpacity
              style={styles.whatsAppBtn}
              onPress={handleWhatsApp}
              activeOpacity={0.8}
              disabled={isSending}
            >
              <View style={styles.btnIconWhatsApp}>
                <MessageCircle size={20} color="#FFF" />
              </View>
              <View style={styles.btnTextCol}>
                <Text style={styles.btnTitle}>Nudge via WhatsApp</Text>
                <Text style={styles.btnSub}>
                  Send direct Scene {sceneNum} alert chat to friend or group
                </Text>
              </View>
            </TouchableOpacity>

            {/* iMessage / SMS Button */}
            <TouchableOpacity
              style={styles.iMessageBtn}
              onPress={handleIMessage}
              activeOpacity={0.8}
              disabled={isSending}
            >
              <View style={styles.btnIconIMessage}>
                <MessageSquare size={20} color="#FFF" />
              </View>
              <View style={styles.btnTextCol}>
                <Text style={styles.btnTitle}>Nudge via iMessage</Text>
                <Text style={styles.btnSub}>Send text message with room code & scene instructions</Text>
              </View>
            </TouchableOpacity>

            {/* Bottom Row: Copy Message & System Share Sheet */}
            <View style={styles.secondaryRow}>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={handleCopy}
                activeOpacity={0.7}
              >
                {copied ? <Check size={14} color="#10B981" /> : <Copy size={14} color="#CBD5E1" />}
                <Text style={[styles.secondaryBtnText, copied && { color: '#10B981' }]}>
                  {copied ? 'Copied Message!' : 'Copy Alert'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={handleShare}
                activeOpacity={0.7}
              >
                <Share2 size={14} color="#CBD5E1" />
                <Text style={styles.secondaryBtnText}>More Apps...</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  container: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#1E1B2E',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
    padding: 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  badge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFF',
  },
  modalSub: {
    fontSize: 11,
    color: THEME.colors.textMuted,
    marginTop: 2,
  },
  closeBtn: {
    padding: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  sceneBanner: {
    backgroundColor: 'rgba(245, 158, 11, 0.08)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.2)',
    padding: 12,
    marginBottom: 14,
  },
  sceneBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(6, 182, 212, 0.15)',
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 4,
    marginBottom: 6,
  },
  sceneBadgeText: {
    color: '#22D3EE',
    fontSize: 10,
    fontWeight: '800',
  },
  filmTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFF',
    marginBottom: 3,
  },
  sceneSubtitle: {
    fontSize: 11.5,
    color: '#CBD5E1',
    lineHeight: 16,
  },
  memberSelectSection: {
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  memberChipsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  memberChipSelected: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    borderColor: '#F59E0B',
  },
  memberChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.textMuted,
  },
  memberChipTextSelected: {
    color: '#F59E0B',
    fontWeight: '700',
  },
  memberChipAvatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  memberChipAvatarFallback: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#8B5CF6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberChipAvatarText: {
    color: '#FFF',
    fontSize: 9,
    fontWeight: '800',
  },
  soloCrewNotice: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  soloCrewNoticeText: {
    color: THEME.colors.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
    textAlign: 'center',
  },
  actionsList: {
    gap: 10,
  },
  whatsAppBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(37, 211, 102, 0.12)',
    borderWidth: 1.5,
    borderColor: '#25D366',
    borderRadius: 12,
    padding: 12,
    gap: 12,
  },
  btnIconWhatsApp: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#25D366',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iMessageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 122, 255, 0.12)',
    borderWidth: 1.5,
    borderColor: '#007AFF',
    borderRadius: 12,
    padding: 12,
    gap: 12,
  },
  btnIconIMessage: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#007AFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnTextCol: {
    flex: 1,
  },
  btnTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFF',
  },
  btnSub: {
    fontSize: 10.5,
    color: THEME.colors.textMuted,
    marginTop: 2,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 10,
    paddingVertical: 10,
  },
  secondaryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#CBD5E1',
  },
});
