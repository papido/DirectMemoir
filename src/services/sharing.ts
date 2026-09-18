import { Linking, Platform, Share } from 'react-native';
import * as LinkingExpo from 'expo-linking';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library';
import { StoryRoom } from '../types';

export function getRoomInviteLink(roomId: string): string {
  try {
    const url = LinkingExpo.createURL(`room/${roomId}`);
    if (url) return url;
  } catch (err) {
    console.warn('Could not create expo deep link:', err);
  }
  return `directmemoir://room/${roomId}`;
}

export function formatInviteMessage(room: StoryRoom, senderName = 'A friend'): string {
  const isFriendsHighlights = room.project_type === 'friends_highlights';
  const modeDetails = isFriendsHighlights
    ? `⭐ Format: Friends Highlights Reel`
    : `🎬 Format: 30-Second Micro-Scene`;
  const shortCode = (room.id || '').slice(0, 8).toLowerCase();

  return `🎬 *CineRelay Crew Invite!*

${senderName} invited you to join the Film Crew for *"${room.title}"*!
${modeDetails}

📋 *ROOM CODE:*
${shortCode}

👉 *How to join:*
1. Open CineRelay
2. Tap "Join Room" and enter or paste code: ${shortCode}`;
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
 * Open iMessage with pre-filled room invite message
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
 * Copy 8-character short room code to system clipboard
 */
export async function copyRoomCode(roomId: string): Promise<boolean> {
  try {
    const shortCode = (roomId || '').slice(0, 8).toLowerCase();
    await Clipboard.setStringAsync(shortCode);
    return true;
  } catch (err) {
    console.warn('Could not copy room code to clipboard:', err);
    return false;
  }
}

/**
 * Share completed film cut to social apps
 */
export async function shareCompletedFilm(room: StoryRoom): Promise<boolean> {
  const isFriendsHighlights = room.project_type === 'friends_highlights';
  const shareText = `🍿 Just premiered our collaborative ${isFriendsHighlights ? 'Friends Highlights' : '30-second Micro-Scene'} "${room.title}" on CineRelay!\n🎬 Watch now: ${room.final_video_url || 'https://cinerelay.app'}`;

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

/**
 * Download and save the final master video directly to the device's photo gallery / camera roll
 */
export async function saveVideoToDevice(
  videoUrl: string,
  fileName = 'CineRelay_Movie'
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!videoUrl) {
      return { success: false, error: 'No video URL available to download.' };
    }

    // 1. Request Media Library permissions
    const { status } = await MediaLibrary.requestPermissionsAsync();
    if (status !== 'granted') {
      return {
        success: false,
        error: 'Permission to access your photo gallery was denied. Please allow access in Settings to save your video.',
      };
    }

    // 2. Download remote video file to local temporary filesystem
    const sanitizedFileName = `${fileName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.mp4`;
    const localUri = `${FileSystem.documentDirectory || FileSystem.cacheDirectory}${sanitizedFileName}`;

    console.log(`📥 Downloading video from ${videoUrl} to ${localUri}...`);
    const downloadResult = await FileSystem.downloadAsync(videoUrl, localUri);

    if (downloadResult.status !== 200) {
      return { success: false, error: `Download failed with status ${downloadResult.status}` };
    }

    // 3. Save file into the device photo library / camera roll
    const asset = await MediaLibrary.createAssetAsync(downloadResult.uri);
    
    // Attempt to organize into a dedicated "CineRelay" album
    try {
      const album = await MediaLibrary.getAlbumAsync('CineRelay');
      if (album) {
        await MediaLibrary.addAssetsToAlbumAsync([asset], album, false);
      } else {
        await MediaLibrary.createAlbumAsync('CineRelay', asset, false);
      }
    } catch (albumErr) {
      console.warn('Album organization warning (saved to camera roll):', albumErr);
    }

    return { success: true };
  } catch (err: any) {
    console.error('saveVideoToDevice error:', err);
    return { success: false, error: err?.message || 'Failed to save video to device.' };
  }
}
