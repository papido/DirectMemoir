// Supabase Client Configuration with AsyncStorage & Storage Upload Helpers
import "react-native-url-polyfill/auto";
import "expo-blob";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { AppState, Platform } from "react-native";
import { uploadLocalMediaToR2 } from "./r2Upload";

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

// React Native can suspend timers and networking while backgrounded. Keep
// session refresh scoped to foreground activity so a resumed generation poll
// always uses a current access token. This module is a singleton, so the
// listener is registered once.
if (Platform.OS !== "web") {
  if (AppState.currentState === "active") {
    supabase.auth.startAutoRefresh();
  }
  AppState.addEventListener("change", (state) => {
    if (state === "active") {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}

const GENERATION_RECOVERY_TIMEOUT_MS = 15 * 60 * 1000;
const GENERATION_POLL_INTERVAL_MS = 3_000;

const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

const waitForForeground = async (): Promise<void> => {
  if (Platform.OS === "web" || AppState.currentState === "active") return;
  await new Promise<void>((resolve) => {
    let subscription: ReturnType<typeof AppState.addEventListener> | null =
      null;
    const finish = () => {
      subscription?.remove();
      resolve();
    };
    subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") finish();
    });
    // Avoid missing a transition that completed while the listener was added.
    if (AppState.currentState === "active") finish();
  });
};

export const isFunctionsFetchError = (error: unknown): boolean => {
  const candidate = error as { name?: string; message?: string } | null;
  return Boolean(
    candidate &&
      (candidate.name === "FunctionsFetchError" ||
        /failed to send a request to the edge function/i.test(
          candidate.message || "",
        )),
  );
};

/** Upload a local reference image to R2 for use in generated scenes. */
export async function uploadReferenceImage(
  roomId: string,
  imageUri: string,
  _index: number,
): Promise<string> {
  return uploadLocalMediaToR2(supabase, roomId, imageUri, "reference");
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
  const requestId = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(
    /[xy]/g,
    (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    },
  );
  const recoveryDeadline = Date.now() + GENERATION_RECOVERY_TIMEOUT_MS;
  const targetMovieId = movieId || room?.movie_id;

  try {
    while (Date.now() < recoveryDeadline) {
      await waitForForeground();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        throw new Error("Start a guest session or sign in before generating.");
      }

      let data: any;
      let error: any;
      try {
        const result = await supabase.functions.invoke("orchestrate-media", {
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
        });
        data = result.data;
        error = result.error;
      } catch (transportError) {
        if (
          isFunctionsFetchError(transportError) &&
          Date.now() < recoveryDeadline
        ) {
          await waitForForeground();
          await delay(1_000);
          continue;
        }
        throw transportError;
      }

      if (!error && data?.status === "in_progress") {
        await delay(GENERATION_POLL_INTERVAL_MS);
        continue;
      }

      if (error) {
        if (isFunctionsFetchError(error) && Date.now() < recoveryDeadline) {
          await waitForForeground();
          await delay(1_000);
          continue;
        }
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
              if (typeof jsonBody?.error === "string") {
                error.message = jsonBody.error;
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
    }

    throw new Error(
      "Video generation is still processing. Reopen this room shortly to refresh the result.",
    );
  } catch (err: any) {
    console.error("🔴 [orchestrate-media] Edge function invoke error:", err);
    throw err;
  }
}

/** Delete one short movie's stored videos through the membership-checked Edge Function. */
export async function deleteShortMovieVideos(
  roomId: string,
  movieId: string,
) {
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError || !session) {
    throw new Error("Your session expired. Sign in again to delete this movie.");
  }

  const { data, error } = await supabase.functions.invoke("delete-short-movie", {
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: { roomId, movieId },
  });
  if (error) {
    let responseMessage: string | undefined;
    const context = (error as any).context;
    if (context && typeof context.json === "function") {
      try {
        const responseBody = await context.json();
        responseMessage = responseBody?.error || responseBody?.message;
      } catch {
        // The gateway can return plain text or an empty response.
      }
    }
    throw new Error(responseMessage || error.message || "Could not delete this movie's video files.");
  }
  if (data?.success !== true) {
    throw new Error(data?.error || "Could not delete this movie's video files.");
  }
  return data;
}

/** Delete a crew room, its short movies, and all room media on the server. */
export async function deleteCrewRoomWithMedia(roomId: string) {
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError || !session) {
    throw new Error("Your session expired. Sign in again to delete this crew room.");
  }

  const { data, error } = await supabase.functions.invoke("delete-crew-room", {
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: { roomId },
  });
  if (error) {
    let responseMessage: string | undefined;
    const context = (error as any).context;
    if (context && typeof context.json === "function") {
      try {
        const responseBody = await context.json();
        responseMessage = responseBody?.error || responseBody?.message;
      } catch {
        // The gateway can return plain text or an empty response.
      }
    }
    throw new Error(responseMessage || error.message || "Could not delete this crew room.");
  }
  if (data?.success !== true) {
    throw new Error(data?.error || "Could not delete this crew room.");
  }
  return data;
}

/** Upload local voice audio to R2 before transcription or scene generation. */
export async function uploadVoiceAudio(
  roomId: string,
  audioUri: string,
  _shotNumber: number,
): Promise<string> {
  return uploadLocalMediaToR2(supabase, roomId, audioUri, "voice");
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
