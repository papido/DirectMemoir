import { Alert, Linking, Platform, Share } from "react-native";
import * as LinkingExpo from "expo-linking";
import * as Clipboard from "expo-clipboard";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library/legacy";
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
): string {
  const isFriendsHighlights = room.project_type === "friends_highlights";
  const effectiveTitle = movieTitle?.trim() || room.title;
  const shortCode = (room.id || "").slice(0, 8).toLowerCase();
  const formatName = isFriendsHighlights
    ? "Friends Highlights Reel"
    : "23s Micro-Scene";
  const greeting = targetMemberName ? `Hey @${targetMemberName}!` : "Hey Crew!";
  const senderCallout = senderName
    ? `${senderName} is nudging you`
    : "You're up next";

  return `🎬 *Action Call: Your Scene is Ready!* 🍿

${greeting} ${senderCallout} to direct *Scene ${sceneNum}* for *"${effectiveTitle}"* (${formatName})! 🎥✨

The director's chair is waiting — jump in now to write your script & render your 10s video!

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
): Promise<boolean> {
  const message = formatNudgeMessage(
    room,
    sceneNum,
    targetMemberName,
    senderName,
    movieTitle,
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
): Promise<boolean> {
  const message = formatNudgeMessage(
    room,
    sceneNum,
    targetMemberName,
    senderName,
    movieTitle,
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
): Promise<boolean> {
  try {
    const message = formatNudgeMessage(
      room,
      sceneNum,
      targetMemberName,
      senderName,
      movieTitle,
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
): Promise<boolean> {
  try {
    const message = formatNudgeMessage(
      room,
      sceneNum,
      targetMemberName,
      senderName,
      movieTitle,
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
  clipUrls?: string[];
  audioUrl?: string | null;
  isWatermarked?: boolean;
  onStartSaving?: () => void;
  onFinishSaving?: () => void;
  onSuccess?: (isWatermarked: boolean) => void;
  onError?: (error: string) => void;
}

/**
 * Request Modal FFmpeg cloud worker to stitch clips and optionally burn the DirectMemoir watermark.
 */
export async function requestStitchedVideo({
  clipUrls,
  audioUrl,
  roomId,
  movieId,
  isWatermarked = false,
}: {
  clipUrls: string[];
  audioUrl?: string | null;
  roomId?: string;
  movieId?: string;
  isWatermarked?: boolean;
}): Promise<string | null> {
  const supabaseUrl =
    process.env.EXPO_PUBLIC_SUPABASE_URL ||
    "https://xglkynabkhbusmgsnnga.supabase.co";
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || "";
  const modalWebhook =
    "https://papido--cinerelay-ffmpeg-worker-webhook-stitch-film.modal.run";

  const videoClips = (clipUrls || []).filter(Boolean);
  if (videoClips.length === 0) return null;

  try {
    console.log(
      `⚡ [sharing] Requesting Modal FFmpeg stitch (watermarked: ${isWatermarked}, clips: ${videoClips.length})...`,
    );
    const res = await fetch(modalWebhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        room_id: roomId || "export_room",
        movie_id: movieId || roomId || "export_movie",
        video_clip_urls: videoClips,
        master_audio_url: audioUrl || "",
        supabase_url: supabaseUrl,
        service_role_key: anonKey,
        is_watermarked: isWatermarked,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.success && data.master_video_url) {
        console.log(
          `✅ [sharing] Modal FFmpeg returned video: ${data.master_video_url}`,
        );
        return data.master_video_url;
      }
    } else {
      console.warn(
        `Modal stitch worker returned HTTP ${res.status}:`,
        await res.text(),
      );
    }
  } catch (err) {
    console.warn("requestStitchedVideo error:", err);
  }
  return null;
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
  clipUrls,
  audioUrl,
  isWatermarked,
  onStartSaving,
  onFinishSaving,
  onSuccess,
  onError,
}: PromptAndSaveVideoParams): void {
  const targetUrl = videoUrl;
  const hasClips = Array.isArray(clipUrls) && clipUrls.some(Boolean);
  if (
    !targetUrl ||
    (!targetUrl.startsWith("http://") &&
      !targetUrl.startsWith("https://") &&
      !(targetUrl === "master_stitched_playlist" && hasClips))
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

  const executeSave = async (isWatermarkedChoice: boolean) => {
    try {
      onStartSaving?.();
      let saveUrl = targetUrl;

      if (isWatermarkedChoice) {
        // If we already have a pre-rendered watermarked URL that is a real single MP4, use it
        if (
          watermarkedUrl &&
          watermarkedUrl !== "master_stitched_playlist" &&
          (watermarkedUrl.startsWith("http://") ||
            watermarkedUrl.startsWith("https://"))
        ) {
          saveUrl = watermarkedUrl;
        } else {
          // Request cloud FFmpeg worker to burn DirectMemoir preview watermark into video
          const videoClips =
            clipUrls && clipUrls.length > 0
              ? clipUrls.filter(Boolean)
              : targetUrl && targetUrl !== "master_stitched_playlist"
                ? [targetUrl]
                : [];
          if (videoClips.length > 0) {
            const generatedUrl = await requestStitchedVideo({
              clipUrls: videoClips,
              audioUrl,
              roomId,
              movieId,
              isWatermarked: true,
            });
            if (generatedUrl) {
              saveUrl = generatedUrl;
            }
          }
        }
      } else {
        // Clean Cut (1 credit used)
        if (
          targetUrl === "master_stitched_playlist" ||
          targetUrl.includes("_watermarked")
        ) {
          // Need clean stitched MP4
          const videoClips =
            clipUrls && clipUrls.length > 0
              ? clipUrls.filter(Boolean)
              : targetUrl && targetUrl !== "master_stitched_playlist"
                ? [targetUrl]
                : [];
          if (videoClips.length > 0) {
            const generatedCleanUrl = await requestStitchedVideo({
              clipUrls: videoClips,
              audioUrl,
              roomId,
              movieId,
              isWatermarked: false,
            });
            if (generatedCleanUrl) {
              saveUrl = generatedCleanUrl;
            }
          }
        }
      }

      // If saveUrl is still playlist identifier, fall back to first clip
      if (
        saveUrl === "master_stitched_playlist" &&
        clipUrls &&
        clipUrls.length > 0
      ) {
        saveUrl = clipUrls[0];
      }

      const fileSuffix = isWatermarkedChoice
        ? `${cleanTitle}_Preview`
        : `${cleanTitle}_Clean_HD`;
      const result = await saveVideoToDevice(saveUrl, fileSuffix);

      if (result.success) {
        Alert.alert(
          "🎬 Saved to Camera Roll!",
          isWatermarkedChoice
            ? `Saved preview copy of "${title}" with DirectMemoir watermark to your photo gallery for free.`
            : `Saved "${title}" in high definition without watermark to your photo gallery!\n\n(1 credit used)`,
          [{ text: "Great" }],
        );
        onSuccess?.(isWatermarkedChoice);
      } else {
        Alert.alert(
          "Download Failed",
          result.error || "Could not save video to photo gallery.",
        );
        onError?.(result.error || "Could not save video to photo gallery.");
      }
    } catch (err: any) {
      Alert.alert("Save Error", err?.message || "Failed to save video.");
      onError?.(err?.message || "Failed to save video.");
    } finally {
      onFinishSaving?.();
    }
  };

  const handleCleanCut = async () => {
    const user = useAuthStore.getState().user;
    const currentCredits = user?.credits_balance ?? 0;

    if (currentCredits < 1) {
      Alert.alert(
        "🎬 1 Credit Needed to Remove Watermark",
        `You currently have ${currentCredits} credits. Unlocking the pristine watermark-free master cut costs 1 credit.\n\nWould you like to get credits now, or save with a watermark for free?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Save Watermarked (Free)",
            style: "default",
            onPress: () => executeSave(true),
          },
          {
            text: "Get Credits",
            style: "default",
            onPress: () => usePaywallStore.getState().openPaywall(),
          },
        ],
      );
      return;
    }

    // Deduct 1 credit locally and in DB
    useAuthStore.getState().updateCreditsLocally(-1);
    if (user?.id) {
      try {
        await supabase.rpc("deduct_film_credit", { p_user_id: user.id });
      } catch (deductErr) {
        console.warn(
          "Failed to deduct film credit for watermark removal:",
          deductErr,
        );
      }
    }

    await executeSave(false);
  };

  Alert.alert(
    "🎬 Save Video",
    `Save "${title}" with the DirectMemoir watermark for free, or remove the watermark for 1 credit?`,
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Save Watermarked (Free)",
        style: "default",
        onPress: () => executeSave(true),
      },
      {
        text: "Remove Watermark (1 Credit)",
        style: "default",
        onPress: handleCleanCut,
      },
    ],
  );
}
