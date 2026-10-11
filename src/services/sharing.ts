import { Alert, Linking, Platform, Share, type AlertButton } from "react-native";
import * as LinkingExpo from "expo-linking";
import * as Clipboard from "expo-clipboard";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Sharing from "expo-sharing";
import { StoryRoom } from "../types";
import { useAuthStore } from "../stores/authStore";
import { usePaywallStore } from "../stores/paywallStore";
import { supabase } from "./supabase";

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
  const shortCode = (room.id || "").slice(0, 8).toLowerCase();

  return `🎬 *DirectMemoir Crew Invite!*

${senderName} invited you to join the Film Crew for *"${room.title}"*!
${modeDetails}

📋 *ROOM CODE:*
${shortCode}

👉 *How to join:*
1. Open DirectMemoir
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
export async function copyRoomCode(roomId: string): Promise<boolean> {
  try {
    const shortCode = (roomId || "").slice(0, 8).toLowerCase();
    await Clipboard.setStringAsync(shortCode);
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
  const shortCode = (room.id || "").slice(0, 8).toLowerCase();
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
1. Open DirectMemoir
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
  isFinalStitch?: boolean;
  autoWatermarked?: boolean;
  onPaywallRequired?: () => void;
  onStartSaving?: () => void;
  onFinishSaving?: () => void;
  onSuccess?: (isWatermarked: boolean) => void;
  onError?: (error: string) => boolean | void;
}

/**
 * Export a copy through the metered Edge Function. Clean copies reserve one
 * server-side credit; watermarked copies are free.
 */
export async function requestStitchedVideo({
  clipUrls,
  audioUrl,
  roomId,
  movieId,
  projectType,
  isWatermarked = true,
}: {
  clipUrls: string[];
  audioUrl?: string | null;
  roomId?: string;
  movieId?: string;
  projectType?: "friends_highlights" | "micro_scene" | "friend_scene";
  isWatermarked?: boolean;
}): Promise<string | null> {
  const videoClips = (clipUrls || []).filter(Boolean);
  if (videoClips.length === 0 || !roomId) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) return null;
  const requestId = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
  const body = {
    requestId, roomId, movieId: movieId || roomId, projectType,
    clipUrls: videoClips, audioUrl,
    exportWatermarked: isWatermarked,
    exportClean: !isWatermarked,
  };
  const deadline = Date.now() + 10 * 60 * 1000 + 15_000;

  try {
    while (true) {
      const { data, error } = await supabase.functions.invoke("orchestrate-media", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        body,
      });

      if (error) {
        let message = data?.error || "Could not prepare the video.";
        const context = (error as any)?.context;
        if (context && typeof context.json === "function") {
          const payload = await context.json().catch(() => null);
          if (payload?.error) message = payload.error;
        }
        throw new Error(message);
      }

      if (data?.success === true && data?.exportUrl) {
        return data.exportUrl;
      }

      // Metered exports may return HTTP 202 while the Edge Function finishes
      // the FFmpeg render in the background. Repeating the same request ID is
      // a status poll, so it cannot reserve another credit or start a duplicate.
      if (data?.status === "in_progress") {
        if (Date.now() >= deadline) {
          throw new Error("Video export timed out. Please try saving again.");
        }
        await new Promise((resolve) => setTimeout(resolve, 4_000));
        continue;
      }

      throw new Error(data?.error || "Could not prepare the video.");
    }
  } finally {
    await useAuthStore.getState().refreshProfile();
  }
}

/**
 * Universal Save Prompt: Prompts user to save with watermark for free or remove watermark for 1 credit.
 * Applicable to Scene 1, 2, 3, final stitch master cut, and friends highlights.
 */
export function promptAndSaveVideo({
  videoUrl,
  watermarkedUrl,
  title,
  roomId,
  movieId,
  projectType,
  clipUrls,
  audioUrl,
  isWatermarked,
  isFinalStitch = false,
  autoWatermarked = false,
  onPaywallRequired,
  onStartSaving,
  onFinishSaving,
  onSuccess,
  onError,
}: PromptAndSaveVideoParams): void {
  const targetUrl = videoUrl;
  if (
    !targetUrl ||
    (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))
  ) {
    Alert.alert(
      "Download Unavailable",
      "No playable video URL is available to download.",
    );
    return;
  }

  const cleanTitle = (title || "DirectMemoir_Video").replace(
    /[^a-zA-Z0-9_-]/g,
    "_",
  );

  const prepareWatermarkedVideo = async (): Promise<string> => {
    const existingWatermarkedUrl =
      watermarkedUrl ||
      (isWatermarked || targetUrl.includes("_watermarked") ? targetUrl : null);
    if (
      existingWatermarkedUrl &&
      existingWatermarkedUrl !== "master_stitched_playlist" &&
      existingWatermarkedUrl.startsWith("http")
    ) {
      return existingWatermarkedUrl;
    }

    const generatedUrl = await requestStitchedVideo({
      clipUrls: [targetUrl],
      audioUrl,
      roomId,
      movieId,
      projectType,
      isWatermarked: true,
    });
    if (!generatedUrl) throw new Error("Could not prepare the watermarked video.");
    return generatedUrl;
  };

  const executeSave = async (isWatermarkedChoice: boolean) => {
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") throw new Error("Photo library permission is required to save this video.");
      onStartSaving?.();
      let saveUrl = targetUrl;

      if (isWatermarkedChoice) {
        saveUrl = await prepareWatermarkedVideo();
      } else {
        if ((isWatermarked || targetUrl.includes("_watermarked")) &&
            (!clipUrls || clipUrls.filter(Boolean).length === 0)) {
          throw new Error("The original scene clips are no longer available for a clean save.");
        }
        const videoClips = clipUrls && clipUrls.length > 0
          ? clipUrls.filter(Boolean) : [targetUrl];
        const cleanUrl = await requestStitchedVideo({
          clipUrls: videoClips, audioUrl, roomId, movieId, projectType, isWatermarked: false,
        });
        if (!cleanUrl) throw new Error("Could not prepare the clean video.");
        saveUrl = cleanUrl;
      }

      const fileSuffix = isWatermarkedChoice
        ? `${cleanTitle}_Preview`
        : `${cleanTitle}_Clean_HD`;
      const result = await saveVideoToDevice(saveUrl, fileSuffix);

      if (result.success) {
        // Scene clean exports should complete immediately and use the inline
        // Saved state in the preview. Keep the confirmation for final stitches
        // and free watermarked saves, where the resulting asset may differ.
        if (isFinalStitch || (isWatermarkedChoice && !autoWatermarked)) {
          Alert.alert(
            "🎬 Saved to Camera Roll!",
            isWatermarkedChoice
              ? `Saved preview copy of "${title}" with DirectMemoir watermark to your photo gallery for free.`
              : `Saved "${title}" in high definition without watermark to your photo gallery!\n\n(1 credit used)`,
            [{ text: "Great" }],
          );
        }
        onSuccess?.(isWatermarkedChoice);
      } else {
        Alert.alert(
          "Download Failed",
          result.error || "Could not save video to photo gallery.",
        );
        onError?.(result.error || "Could not save video to photo gallery.");
      }
    } catch (err: any) {
      const message = err?.message || "Failed to save video.";
      if (!isWatermarkedChoice && /credit|insufficient/i.test(message)) {
        onPaywallRequired?.();
        setTimeout(() => usePaywallStore.getState().openPaywall(), 0);
        return;
      }
      const handledByCaller = onError?.(message) === true;
      if (!handledByCaller) Alert.alert("Save Error", message);
    } finally {
      onFinishSaving?.();
    }
  };

  const executeShareWatermarked = async () => {
    try {
      onStartSaving?.();
      const videoUrl = await prepareWatermarkedVideo();
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error("Video sharing is unavailable on this device.");
      }

      const safeName = `${cleanTitle}_Preview_${Date.now()}.mp4`;
      const baseDirectory = FileSystem.cacheDirectory || FileSystem.documentDirectory;
      if (!baseDirectory) throw new Error("Could not access temporary storage to share the video.");
      const localUri = `${baseDirectory}${safeName}`;
      const download = await FileSystem.downloadAsync(videoUrl, localUri);
      if (download.status !== 200) {
        throw new Error(`Could not download the watermarked video (${download.status}).`);
      }

      await Sharing.shareAsync(download.uri, {
        mimeType: "video/mp4",
        UTI: "public.movie",
        dialogTitle: `Share ${title}`,
      });
    } catch (err: any) {
      Alert.alert("Share Error", err?.message || "Could not share the watermarked video.");
    } finally {
      onFinishSaving?.();
    }
  };

  const handleCleanCut = async () => {
    const user = useAuthStore.getState().user;
    const currentCredits = user?.credits_balance ?? 0;

    if (currentCredits < 1) {
      onPaywallRequired?.();
      setTimeout(() => usePaywallStore.getState().openPaywall(), 0);
      return;
    }

    await executeSave(false);
  };

  if (autoWatermarked) {
    void executeSave(true);
    return;
  }

  const saveOptions: AlertButton[] = [
    {
      text: "Share Watermarked",
      onPress: () => void executeShareWatermarked(),
    },
    {
      text: "Save Watermarked (Free)",
      style: "default" as const,
      onPress: () => executeSave(true),
    },
    {
      text: "Remove Watermark (1 Credit)",
      style: "default" as const,
      onPress: handleCleanCut,
    },
  ];
  if (Platform.OS !== "android") {
    saveOptions.unshift({
      text: "Cancel",
      style: "cancel" as const,
      onPress: () => undefined,
    });
  }

  Alert.alert(
    "🎬 Save Video",
    `Share or save "${title}" with the DirectMemoir watermark, or remove the watermark for 1 credit?`,
    saveOptions,
    { cancelable: true },
  );
}
