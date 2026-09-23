// Supabase Client Configuration with AsyncStorage & Storage Upload Helpers
import "react-native-url-polyfill/auto";
import "expo-blob";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import * as FileSystem from "expo-file-system/legacy";

// Environment variables or fallback defaults for zero-friction setup
const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  "https://xglkynabkhbusmgsnnga.supabase.co";
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || "";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

/**
 * Pure JS Base64 to Uint8Array decoder for reliable native React Native & iOS binary uploads
 */
const B64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
function decodeBase64ToUint8Array(input: string): Uint8Array {
  const str = input.replace(/=+$/, "");
  const bytes = new Uint8Array((str.length * 3) >> 2);
  let byteIndex = 0;
  for (let i = 0; i < str.length; i += 4) {
    const encoded1 = B64_CHARS.indexOf(str.charAt(i));
    const encoded2 = B64_CHARS.indexOf(str.charAt(i + 1));
    const encoded3 = B64_CHARS.indexOf(str.charAt(i + 2));
    const encoded4 = B64_CHARS.indexOf(str.charAt(i + 3));

    const byte1 = (encoded1 << 2) | (encoded2 >> 4);
    bytes[byteIndex++] = byte1;

    if (encoded3 !== -1) {
      const byte2 = ((encoded2 & 15) << 4) | (encoded3 >> 2);
      bytes[byteIndex++] = byte2;
    }
    if (encoded4 !== -1) {
      const byte3 = ((encoded3 & 3) << 6) | encoded4;
      bytes[byteIndex++] = byte3;
    }
  }
  return bytes.subarray(0, byteIndex);
}

/**
 * Upload a local reference image to Supabase Storage bucket 'story-media'
 */
export async function uploadReferenceImage(
  roomId: string,
  imageUri: string,
  index: number,
): Promise<string> {
  // If already a remote URL, no upload required
  if (imageUri.startsWith("http://") || imageUri.startsWith("https://")) {
    return imageUri;
  }

  try {
    const filename = `reference_${index + 1}_${Date.now()}.jpg`;
    const filePath = `reference-images/${roomId}/${filename}`;
    const cleanUrl = SUPABASE_URL.replace(/\/$/, "");

    // Strategy 1 (Preferred for iOS & Android): Native FileSystem upload directly to Supabase Storage API.
    // This bypasses the React Native JS bridge serialization / fetch timeout (Promise.swift:56).
    if (
      imageUri.startsWith("file://") ||
      imageUri.startsWith("ph://") ||
      imageUri.startsWith("content://")
    ) {
      try {
        const uploadEndpoint = `${cleanUrl}/storage/v1/object/story-media/${filePath}`;
        const uploadResponse = await FileSystem.uploadAsync(
          uploadEndpoint,
          imageUri,
          {
            httpMethod: "POST",
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            headers: {
              Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
              apikey: SUPABASE_ANON_KEY,
              "Content-Type": "image/jpeg",
              "x-upsert": "true",
            },
          },
        );

        if (uploadResponse.status >= 200 && uploadResponse.status < 300) {
          const {
            data: { publicUrl },
          } = supabase.storage.from("story-media").getPublicUrl(filePath);
          return publicUrl || imageUri;
        } else {
          console.warn(
            `Native upload returned status ${uploadResponse.status}: ${uploadResponse.body}. Falling back to standard upload.`,
          );
        }
      } catch (nativeUploadErr) {
        console.warn(
          "Native FileSystem.uploadAsync encountered error, trying fallback:",
          nativeUploadErr,
        );
      }
    }

    // Strategy 2 (Fallback): ArrayBuffer via readAsStringAsync or fetch blob
    let fileBody: any;
    try {
      const base64 = await FileSystem.readAsStringAsync(imageUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      fileBody = decodeBase64ToUint8Array(base64);
    } catch {
      const response = await fetch(imageUri);
      fileBody = await response.blob();
    }

    const { error: uploadError } = await supabase.storage
      .from("story-media")
      .upload(filePath, fileBody, {
        contentType: "image/jpeg",
        upsert: true,
      });

    if (uploadError) {
      console.warn(
        "Supabase storage upload warning (using local URI fallback):",
        uploadError,
      );
      return imageUri;
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from("story-media").getPublicUrl(filePath);

    return publicUrl || imageUri;
  } catch (err) {
    console.warn("Error uploading reference image, using image URI:", err);
    return imageUri;
  }
}

/**
 * Invoke the orchestrate-media Supabase Edge Function
 */
export async function invokeOrchestrateMedia(
  roomId: string,
  blockIndex = 1,
  forceMock = false,
  turnIndex?: number,
  room?: any,
  turns?: any[],
  isFinal = false,
  movieId?: string,
) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error("Start a guest session or sign in before generating.");
    const requestId = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
    const targetMovieId = movieId || room?.movie_id;
    const { data, error } = await supabase.functions.invoke(
      "orchestrate-media",
      {
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: {
          requestId,
          roomId,
          movieId: targetMovieId,
          blockIndex,
          forceMock,
          turnIndex,
          room,
          turns,
          isFinal,
          is_watermarked:
            room?.is_watermarked !== undefined ? room.is_watermarked : true,
        },
      },
    );

    if (error) {
      // In @supabase/supabase-js, FunctionsHttpError contains the response context
      if ((error as any).context) {
        try {
          const errorContext = (error as any).context;
          if (typeof errorContext.json === "function") {
            const jsonBody = await errorContext.json();
            console.error(
              "🔴 [orchestrate-media] Edge function error response body:",
              jsonBody,
            );
            if (jsonBody?.error === "content_policy_violation") {
              const violationErr = new Error(
                jsonBody.reason || "Prompt violated content safety policy.",
              );
              (violationErr as any).isContentViolation = true;
              (violationErr as any).contentViolation = jsonBody;
              throw violationErr;
            }
          } else if (typeof errorContext.text === "function") {
            const textBody = await errorContext.text();
            console.error(
              "🔴 [orchestrate-media] Edge function error response text:",
              textBody,
            );
          }
        } catch (parseErr: any) {
          if (parseErr?.isContentViolation) throw parseErr;
        }
      }
      throw error;
    }
    const { useAuthStore } = await import("../stores/authStore");
    await useAuthStore.getState().refreshProfile();
    return data;
  } catch (err: any) {
    console.error("🔴 [orchestrate-media] Edge function invoke error:", err);
    throw err;
  }
}

/**
 * Upload local voice audio recording to Supabase Storage bucket 'story-media'
 */
export async function uploadVoiceAudio(
  roomId: string,
  audioUri: string,
  shotNumber: number,
): Promise<string> {
  // If already a remote URL, no upload required
  if (audioUri.startsWith("http://") || audioUri.startsWith("https://")) {
    return audioUri;
  }

  try {
    const filename = `voice_shot_${shotNumber}_${Date.now()}.m4a`;
    const filePath = `voice-audio/${roomId}/${filename}`;
    const cleanUrl = SUPABASE_URL.replace(/\/$/, "");

    // Strategy 1: Native FileSystem upload directly to Supabase Storage API
    if (
      audioUri.startsWith("file://") ||
      audioUri.startsWith("ph://") ||
      audioUri.startsWith("content://")
    ) {
      try {
        const uploadEndpoint = `${cleanUrl}/storage/v1/object/story-media/${filePath}`;
        const uploadResponse = await FileSystem.uploadAsync(
          uploadEndpoint,
          audioUri,
          {
            httpMethod: "POST",
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            headers: {
              Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
              apikey: SUPABASE_ANON_KEY,
              "Content-Type": "audio/m4a",
              "x-upsert": "true",
            },
          },
        );

        if (uploadResponse.status >= 200 && uploadResponse.status < 300) {
          const {
            data: { publicUrl },
          } = supabase.storage.from("story-media").getPublicUrl(filePath);
          return publicUrl || audioUri;
        } else {
          console.warn(
            `Native audio upload returned status ${uploadResponse.status}: ${uploadResponse.body}. Falling back to standard upload.`,
          );
        }
      } catch (nativeUploadErr) {
        console.warn(
          "Native FileSystem.uploadAsync encountered error for audio, trying fallback:",
          nativeUploadErr,
        );
      }
    }

    // Strategy 2: ArrayBuffer or Blob fallback
    let fileBody: any;
    try {
      const base64 = await FileSystem.readAsStringAsync(audioUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      fileBody = decodeBase64ToUint8Array(base64);
    } catch {
      const response = await fetch(audioUri);
      fileBody = await response.blob();
    }

    const { error: uploadError } = await supabase.storage
      .from("story-media")
      .upload(filePath, fileBody, {
        contentType: "audio/m4a",
        upsert: true,
      });

    if (uploadError) {
      console.warn(
        "Voice audio upload warning (using local URI fallback):",
        uploadError,
      );
      return audioUri;
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from("story-media").getPublicUrl(filePath);

    return publicUrl || audioUri;
  } catch (err) {
    console.warn("Error uploading voice audio, using local audio URI:", err);
    return audioUri;
  }
}

/**
 * Transcribe recorded voice audio to text using the transcribe-audio edge function (Whisper API)
 */
export async function transcribeVoiceAudio(
  audioUrl: string,
  promptHint?: string,
): Promise<string> {
  try {
    const { data, error } = await supabase.functions.invoke(
      "transcribe-audio",
      {
        body: { audioUrl, promptHint },
      },
    );

    if (error) {
      console.warn("transcribe-audio edge function error:", error);
      return "";
    }

    return (data?.text || "").trim();
  } catch (err) {
    console.warn("Voice transcription failed:", err);
    return "";
  }
}
