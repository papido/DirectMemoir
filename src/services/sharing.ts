import { Alert, Linking, Platform, Share } from "react-native";
import * as LinkingExpo from "expo-linking";
import * as Clipboard from "expo-clipboard";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Sharing from "expo-sharing";
import { StoryRoom } from "../types";

export function getRoomInviteLink(roomId: string): string {
  try {
    const url = LinkingExpo.createURL(`room/${roomId}`);
    if (url) return url;
  } catch (err) {
    console.warn("Could not create expo deep link:", err);
  }
  return `directmemoir://room/${roomId}`;
}

export function formatInviteMessage(
  room: StoryRoom,
  senderName = "A friend",
): string {
  const isFriendsHighlights = room.project_type === "friends_highlights";
  const modeDetails = isFriendsHighlights
    ? `⭐ Format: Friends Highlights Reel`
    : `🎬 Format: 30-Second Micro-Scene`;
  const shortCode =
    room.invite_code || (room.id || "").slice(0, 8).toLowerCase();

  return `🎬 *DirectMemoir Crew Invite!*

${senderName} invited you to join the Film Crew for *"${room.title}"*!
${modeDetails}

📋 *ROOM CODE:*
${shortCode}

👉 *How to join:*
1. Install or Open DirectMemoir
2. Tap "Join Room" and enter or paste code: ${shortCode}`;
}

/**
 * Open WhatsApp directly with pre-filled room invite message
 */
export async function inviteViaWhatsApp(
  room: StoryRoom,
  senderName?: string,
): Promise<boolean> {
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
    console.warn("Could not open WhatsApp:", err);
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
export async function inviteViaIMessage(
  room: StoryRoom,
  senderName?: string,
): Promise<boolean> {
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
        title: `Join "${room.title}" on DirectMemoir`,
        message,
      });
      return true;
    }
  } catch (err) {
    console.warn("Could not open SMS / iMessage:", err);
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
    console.warn("Could not copy link to clipboard:", err);
    return false;
  }
}

/**
 * Copy 8-character short room code to system clipboard
 */
export async function copyRoomCode(codeOrRoomId: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(codeOrRoomId || "");
    return true;
  } catch (err) {
    console.warn("Could not copy room code to clipboard:", err);
    return false;
  }
}

/**
 * Format alert nudge message to remind/alert crew members to direct their scene
 */
export function formatNudgeMessage(
  room: StoryRoom,
  sceneNum: number,
  targetMemberName?: string,
  senderName?: string,
  movieTitle?: string,
  projectType?: "micro_scene" | "friend_scene" | "friends_highlights",
): string {
  const format = projectType || room.project_type || "micro_scene";
  const isFriendsHighlights = format === "friends_highlights";
  const isFriendScene = format === "friend_scene";
  const effectiveTitle = movieTitle?.trim() || room.title;
  const shortCode =
    room.invite_code || (room.id || "").slice(0, 8).toLowerCase();
  const formatName = isFriendsHighlights
    ? "Friends Highlights Reel"
    : isFriendScene
      ? "25s Friend-Scene"
      : room.scene_count === 4
        ? "25s Micro-Scene"
        : "19s Micro-Scene";
  const sceneSeconds = 5;
  const greeting = targetMemberName ? `Hey @${targetMemberName}!` : "Hey Crew!";
  const senderCallout = senderName
    ? `${senderName} is nudging you`
    : "You're up next";

  return `🎬 *Action Call: Your Scene is Ready!* 🍿

${greeting} ${senderCallout} to direct *Scene ${sceneNum}* for *"${effectiveTitle}"* (${formatName})! 🎥✨

The director's chair is waiting — jump in now to write your script & render your ${sceneSeconds}s video!

📋 *ROOM CODE:*
${shortCode}

👉 *How to join & direct:*
1. Install or Open DirectMemoir
2. Enter room code: *${shortCode}*
3. Tap "Direct Scene ${sceneNum}" to bring your vision to life! 🚀`;
}

/**
 * Open WhatsApp directly with pre-filled scene nudge message
 */
export async function nudgeViaWhatsApp(
  room: StoryRoom,
  sceneNum: number,
  targetMemberName?: string,
  senderName?: string,
  movieTitle?: string,
  projectType?: "micro_scene" | "friend_scene" | "friends_highlights",
): Promise<boolean> {
  const message = formatNudgeMessage(
    room,
    sceneNum,
    targetMemberName,
    senderName,
    movieTitle,
    projectType,
  );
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
    console.warn("Could not open WhatsApp for nudge:", err);
    try {
      await Linking.openURL(webUrl);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Open iMessage / SMS with pre-filled scene nudge message
 */
export async function nudgeViaIMessage(
  room: StoryRoom,
  sceneNum: number,
  targetMemberName?: string,
  senderName?: string,
  movieTitle?: string,
  projectType?: "micro_scene" | "friend_scene" | "friends_highlights",
): Promise<boolean> {
  const message = formatNudgeMessage(
    room,
    sceneNum,
    targetMemberName,
    senderName,
    movieTitle,
    projectType,
  );
  const encoded = encodeURIComponent(message);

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
      await Share.share({
        title: `Action Call: Scene ${sceneNum} on CineRelay`,
        message,
      });
      return true;
    }
  } catch (err) {
    console.warn("Could not open SMS / iMessage for nudge:", err);
    return false;
  }
}

/**
 * Copy pre-formatted scene nudge message to clipboard
 */
export async function copyNudgeMessage(
  room: StoryRoom,
  sceneNum: number,
  targetMemberName?: string,
  senderName?: string,
  movieTitle?: string,
  projectType?: "micro_scene" | "friend_scene" | "friends_highlights",
): Promise<boolean> {
  try {
    const message = formatNudgeMessage(
      room,
      sceneNum,
      targetMemberName,
      senderName,
      movieTitle,
      projectType,
    );
    await Clipboard.setStringAsync(message);
    return true;
  } catch (err) {
    console.warn("Could not copy nudge message to clipboard:", err);
    return false;
  }
}

/**
 * Open native share sheet for scene nudge
 */
export async function shareNudge(
  room: StoryRoom,
  sceneNum: number,
  targetMemberName?: string,
  senderName?: string,
  movieTitle?: string,
  projectType?: "micro_scene" | "friend_scene" | "friends_highlights",
): Promise<boolean> {
  try {
    const message = formatNudgeMessage(
      room,
      sceneNum,
      targetMemberName,
      senderName,
      movieTitle,
      projectType,
    );
    await Share.share({
      title: `Direct Scene ${sceneNum} for "${movieTitle || room.title}"`,
      message,
    });
    return true;
  } catch (err) {
    console.warn("Share nudge error:", err);
    return false;
  }
}

/**
 * Share completed film cut to social apps
 */
export async function shareCompletedFilm(room: StoryRoom): Promise<boolean> {
  const isFriendsHighlights = room.project_type === "friends_highlights";
  const shareText = `🍿 Just premiered our collaborative ${isFriendsHighlights ? "Friends Highlights" : "30-second Micro-Scene"} "${room.title}" on DirectMemoir!\n🎬 Watch now: ${room.final_video_url || "https://directmemoir.com"}`;

  try {
    await Share.share({
      title: `Watch "${room.title}" on DirectMemoir`,
      message: shareText,
      url: room.final_video_url || undefined,
    });
    return true;
  } catch (err) {
    console.warn("Share error:", err);
    return false;
  }
}

/**
 * Download and save the final master video directly to the device's photo gallery / camera roll
 */
export async function saveVideoToDevice(
  videoUrl: string,
  fileName = "DirectMemoir_Movie",
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!videoUrl) {
      return { success: false, error: "No video URL available to download." };
    }

    // 1. Request Media Library permissions
    const { status } = await MediaLibrary.requestPermissionsAsync();
    if (status !== "granted") {
      return {
        success: false,
        error:
          "Permission to access your photo gallery was denied. Please allow access in Settings to save your video.",
      };
    }

    // 2. Download remote video file to local temporary filesystem
    const sanitizedFileName = `${fileName.replace(/[^a-zA-Z0-9_-]/g, "_")}_${Date.now()}.mp4`;
    const localUri = `${FileSystem.documentDirectory || FileSystem.cacheDirectory}${sanitizedFileName}`;

    console.log(`📥 Downloading video from ${videoUrl} to ${localUri}...`);
    const downloadResult = await FileSystem.downloadAsync(videoUrl, localUri);

    if (downloadResult.status !== 200) {
      return {
        success: false,
        error: `Download failed with status ${downloadResult.status}`,
      };
    }

    // 3. Save file into the device photo library / camera roll
    const asset = await MediaLibrary.createAssetAsync(downloadResult.uri);

    // Attempt to organize into a dedicated "DirectMemoir" album
    try {
      const album = await MediaLibrary.getAlbumAsync("DirectMemoir");
      if (album) {
        await MediaLibrary.addAssetsToAlbumAsync([asset], album, false);
      } else {
        await MediaLibrary.createAlbumAsync("DirectMemoir", asset, false);
      }
    } catch (albumErr) {
      console.warn(
        "Album organization warning (saved to camera roll):",
        albumErr,
      );
    }

    return { success: true };
  } catch (err: any) {
    console.error("saveVideoToDevice error:", err);
    return {
      success: false,
      error: err?.message || "Failed to save video to device.",
    };
  }
}

/** Download a rendered video to a temporary file and open the native share sheet. */
export async function shareVideoFromUrl(
  videoUrl: string,
  fileName = "DirectMemoir_Video",
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!videoUrl)
      return { success: false, error: "No video URL available to share." };
    if (!(await Sharing.isAvailableAsync())) {
      return {
        success: false,
        error: "Sharing is not available on this device.",
      };
    }

    const directory = FileSystem.cacheDirectory || FileSystem.documentDirectory;
    if (!directory)
      return { success: false, error: "Temporary storage is unavailable." };
    const sanitizedFileName = `${fileName.replace(/[^a-zA-Z0-9_-]/g, "_")}_${Date.now()}.mp4`;
    const downloadResult = await FileSystem.downloadAsync(
      videoUrl,
      `${directory}${sanitizedFileName}`,
    );
    // Some video hosts answer a successful file transfer with 206 when they
    // serve media through byte ranges. Treat all 2xx responses as success.
    if (downloadResult.status < 200 || downloadResult.status >= 300) {
      return {
        success: false,
        error: `Download failed with status ${downloadResult.status}`,
      };
    }

    await Sharing.shareAsync(downloadResult.uri, {
      mimeType: "video/mp4",
      dialogTitle: "Share scene video",
      UTI: "public.movie",
    });
    return { success: true };
  } catch (error: any) {
    console.error("shareVideoFromUrl error:", error);
    return {
      success: false,
      error: error?.message || "Failed to share video.",
    };
  }
}

export interface PromptAndSaveVideoParams {
  videoUrl: string;
  watermarkedUrl?: string | null;
  title: string;
  roomId?: string;
  movieId?: string;
  projectType?: "friends_highlights" | "micro_scene" | "friend_scene";
  clipUrls?: string[];
  audioUrl?: string | null;
  isWatermarked?: boolean;
  exportAction?: "save" | "share";
  isFinalStitch?: boolean;
  autoWatermarked?: boolean;
  onPaywallRequired?: () => void;
  onStartSaving?: () => void;
  onFinishSaving?: () => void;
  onSuccess?: (isWatermarked: boolean) => void;
  onError?: (error: string) => boolean | void;
}

/** Export the rendered scene or final cut directly, without another render or credit charge. */
export function promptAndSaveVideo({
  videoUrl,
  title,
  isWatermarked = false,
  exportAction = "save",
  onStartSaving,
  onFinishSaving,
  onSuccess,
  onError,
}: PromptAndSaveVideoParams): void {
  if (!videoUrl || !/^https?:\/\//.test(videoUrl)) {
    Alert.alert(
      "Download Unavailable",
      "No playable video URL is available to download.",
    );
    return;
  }

  const exportVideo = async () => {
    onStartSaving?.();
    try {
      const result =
        exportAction === "share"
          ? await shareVideoFromUrl(videoUrl, title || "DirectMemoir_Video")
          : await saveVideoToDevice(videoUrl, title || "DirectMemoir_Video");
      if (!result.success)
        throw new Error(
          result.error ||
            (exportAction === "share"
              ? "Could not share video."
              : "Could not save video to photo gallery."),
        );
      if (exportAction === "save") onSuccess?.(isWatermarked);
    } catch (error: any) {
      const message = error?.message || "Failed to save video.";
      if (onError?.(message) !== true)
        Alert.alert(
          exportAction === "share" ? "Share Error" : "Save Error",
          message,
        );
    } finally {
      onFinishSaving?.();
    }
  };

  void exportVideo();
}
