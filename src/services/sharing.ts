// Sharing & Inviting Service: WhatsApp, iMessage, SMS, and Deep Linking

import { Linking, Platform, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { StoryRoom } from '../types';

export function getRoomInviteLink(roomId: string): string {
  return `cinerelay://room/${roomId}`;
}

export function formatInviteMessage(room: StoryRoom, senderName = 'A friend'): string {
  return `🎬 CineRelay Invite!\n\n${senderName} invited you to direct a 30-second short film together!\n\n🎞️ Film: "${room.title}"\n🎵 Genre: ${room.genre} (${room.bpm} BPM in ${room.musical_key})\n\n👉 Join Room Code: ${room.id}\nOr tap link: ${getRoomInviteLink(room.id)}`;
}

/**
 * Open WhatsApp directly with pre-filled room invite message
 */
export async function inviteViaWhatsApp(room: StoryRoom, senderName?: string): Promise<boolean> {
  const message = formatInviteMessage(room, senderName);
  const encoded = encodeURIComponent(message);
  
  const appUrl = `whatsapp://send?text=${encoded}`;
  const webUrl = `https://api.whatsapp.com/send?text=${encoded}`;

  try {
    const canOpen = await Linking.canOpenURL(appUrl);
    if (canOpen) {
      await Linking.openURL(appUrl);
      return true;
    } else {
      await Linking.openURL(webUrl);
      return true;
    }
  } catch (err) {
    console.warn('Could not open WhatsApp:', err);
    // Fallback to web URL
    try {
      await Linking.openURL(webUrl);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Open iMessage / SMS with pre-filled room invite message
 */
export async function inviteViaIMessage(room: StoryRoom, senderName?: string): Promise<boolean> {
  const message = formatInviteMessage(room, senderName);
  const encoded = encodeURIComponent(message);
  
  // iOS uses '&body=' while Android uses '?body='
  const smsUrl = Platform.select({
    ios: `sms:&body=${encoded}`,
    android: `sms:?body=${encoded}`,
    default: `sms:?body=${encoded}`,
  });

  try {
    const canOpen = await Linking.canOpenURL(smsUrl);
    if (canOpen) {
      await Linking.openURL(smsUrl);
      return true;
    } else {
      // Fallback to native system share sheet
      await Share.share({
        title: `Join "${room.title}" on CineRelay`,
        message,
      });
      return true;
    }
  } catch (err) {
    console.warn('Could not open SMS / iMessage:', err);
    return false;
  }
}

/**
 * Copy room invite link to system clipboard
 */
export async function copyInviteLink(room: StoryRoom): Promise<boolean> {
  try {
    const link = getRoomInviteLink(room.id);
    await Clipboard.setStringAsync(link);
    return true;
  } catch (err) {
    console.warn('Could not copy link to clipboard:', err);
    return false;
  }
}

/**
 * Share completed film cut to social apps
 */
export async function shareCompletedFilm(room: StoryRoom): Promise<boolean> {
  const shareText = `🍿 Just premiered our collaborative 30-second AI movie "${room.title}" on CineRelay!\n\n🎵 Music: ${room.genre} @ ${room.bpm} BPM\n🎬 Watch now: ${room.final_video_url || 'https://cinerelay.app'}`;

  try {
    await Share.share({
      title: `Watch "${room.title}" on CineRelay`,
      message: shareText,
      url: room.final_video_url || undefined,
    });
    return true;
  } catch (err) {
    console.warn('Share error:', err);
    return false;
  }
}
