// InviteModal Component: Direct invites via WhatsApp, iMessage, and link sharing
import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { X, MessageSquare, MessageCircle, Copy, Check, Share2, Film } from 'lucide-react-native';
import { inviteViaWhatsApp, inviteViaIMessage, copyInviteLink } from '../services/sharing';
import { useAuthStore } from '../stores/authStore';
import { StoryRoom } from '../types';
import { THEME } from '../constants/theme';

interface InviteModalProps {
  visible: boolean;
  room: StoryRoom | null;
  onClose: () => void;
}

export const InviteModal: React.FC<InviteModalProps> = ({ visible, room, onClose }) => {
  const currentUser = useAuthStore((s) => s.user);
  const [copied, setCopied] = useState(false);
  const [isSending, setIsSending] = useState(false);

  if (!room) return null;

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

  const handleCopy = async () => {
    const ok = await copyInviteLink(room);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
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

          {/* Film Summary */}
          <View style={styles.filmCard}>
            <Text style={styles.filmTitle}>"{room.title}"</Text>
            {room.project_type === 'music_video' ? (
              <Text style={styles.filmGenre}>
                {room.genre} • {room.bpm} BPM • {room.musical_key}
              </Text>
            ) : (
              <Text style={[styles.filmGenre, { color: '#22D3EE' }]}>
                🎬 30s Normal Scene (Voice & Lip-Sync)
              </Text>
            )}
            <View style={styles.codeRow}>
              <Text style={styles.codeLabel}>Room Code:</Text>
              <Text style={styles.codeValue}>{room.id.slice(0, 8)}</Text>
            </View>
          </View>

          <Text style={styles.sectionSubtitle}>
            {room.project_type === 'music_video'
              ? 'Direct invites will send friends the room link & movie genre:'
              : 'Direct invites will send friends the room link & project details:'}
          </Text>

          {/* WhatsApp Button */}
          <TouchableOpacity
            style={styles.whatsAppBtn}
            onPress={handleWhatsApp}
            activeOpacity={0.8}
            disabled={isSending}
          >
            <View style={styles.btnIcon}>
              <MessageCircle size={22} color="#FFF" />
            </View>
            <View style={styles.btnTextCol}>
              <Text style={styles.btnTitle}>Invite via WhatsApp</Text>
              <Text style={styles.btnSub}>Opens chat with pre-written film invite</Text>
            </View>
          </TouchableOpacity>

          {/* iMessage / SMS Button */}
          <TouchableOpacity
            style={styles.iMessageBtn}
            onPress={handleIMessage}
            activeOpacity={0.8}
            disabled={isSending}
          >
            <View style={styles.btnIcon}>
              <MessageSquare size={22} color="#FFF" />
            </View>
            <View style={styles.btnTextCol}>
              <Text style={styles.btnTitle}>Invite via iMessage / SMS</Text>
              <Text style={styles.btnSub}>Send text message with direct tap link</Text>
            </View>
          </TouchableOpacity>

          {/* Copy Link Button */}
          <TouchableOpacity
            style={styles.copyBtn}
            onPress={handleCopy}
            activeOpacity={0.8}
          >
            {copied ? (
              <>
                <Check size={18} color="#10B981" />
                <Text style={[styles.copyBtnText, { color: '#10B981' }]}>Link Copied to Clipboard!</Text>
              </>
            ) : (
              <>
                <Copy size={18} color="#A78BFA" />
                <Text style={styles.copyBtnText}>Copy Invite Link</Text>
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
    backgroundColor: 'rgba(5, 7, 10, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  container: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 22,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  badge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  modalTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '700',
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
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  filmGenre: {
    color: THEME.colors.accentCyan,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  codeLabel: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginRight: 6,
  },
  codeValue: {
    color: '#F59E0B',
    fontSize: 13,
    fontWeight: '700',
    fontFamily: 'monospace',
  },
  sectionSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginBottom: 14,
  },
  whatsAppBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#25D366',
    borderRadius: THEME.radius.md,
    padding: 14,
    marginBottom: 10,
  },
  iMessageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#007AFF',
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
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  btnSub: {
    color: 'rgba(255, 255, 255, 0.85)',
    fontSize: 11,
    marginTop: 1,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.surfaceHighlight,
    borderRadius: THEME.radius.md,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
  },
  copyBtnText: {
    color: '#A78BFA',
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 8,
  },
});
