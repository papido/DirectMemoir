// Supabase Client Configuration with AsyncStorage & Storage Upload Helpers
import "react-native-url-polyfill/auto";
import "expo-blob";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { AppState, Platform } from "react-native";
import { uploadLocalMediaToR2 } from "./r2Upload";
import { createBackgroundTransferFetch } from "./backgroundTransfer";
import { subscribeToBackgroundJobResult, type BackgroundJobResult } from "./backgroundJobResults";
import { acquireBackgroundExecution } from "./backgroundExecution";

// Environment variables or fallback defaults for zero-friction setup
const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  "https://xglkynabkhbusmgsnnga.supabase.co";
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || "";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  global: { fetch: createBackgroundTransferFetch(SUPABASE_URL) },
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
const GENERATION_POLL_INTERVAL_MS = 1_000;
const GENERATION_REQUEST_WAKE_MS = 60_000;
export const GENERATION_PENDING_LIFETIME_MS = 2 * 60 * 60 * 1000;
export const GENERATION_PENDING_PREFIX = "@cinerelay_pending_generation_";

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
        candidate.name === "AbortError" ||
        /failed to send a request to the edge function|network request failed|fetch failed/i.test(
          candidate.message || "",
        )),
  );
};

// A native request may never settle after the app has been suspended. On
// foreground return (or a long foreground wait), retry with the same request
// ID so the server returns the existing job instead of starting another one.
const invokeGenerationAttempt = async (
  body: Record<string, unknown>,
  savedResult: Promise<{ kind: "response"; result: BackgroundJobResult }>,
) => {
  let wasBackgrounded = AppState.currentState !== "active";
  let resolveResumed: (value: { kind: "resumed" }) => void = () => {};
  const resumed = new Promise<{ kind: "resumed" }>((resolve) => {
    resolveResumed = resolve;
  });
  const subscription = Platform.OS === "web"
    ? null
    : AppState.addEventListener("change", (state) => {
      if (state !== "active") wasBackgrounded = true;
      else if (wasBackgrounded) resolveResumed({ kind: "resumed" });
    });
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;
  const timedOut = new Promise<{ kind: "timed_out" }>((resolve) => {
    wakeTimer = setTimeout(
      () => resolve({ kind: "timed_out" }),
      GENERATION_REQUEST_WAKE_MS,
    );
  });
  try {
    const outcome = await Promise.race([
      (async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error("Sign in before generating.");
        const result = await supabase.functions.invoke("background-jobs", {
          headers: { Authorization: `Bearer ${session.access_token}` },
          body: body.backgroundJobId ? { jobId: body.backgroundJobId }
            : { requestId: body.requestId, kind: body.isFinal ? "stitch" : "scene", payload: body },
        });
        return { kind: "response" as const, result };
      })(),
      savedResult,
      resumed,
      timedOut,
    ]);
    return { ...outcome, wasBackgrounded };
  } finally {
    subscription?.remove();
    if (wakeTimer) clearTimeout(wakeTimer);
  }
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
  storyCardImages?: {
    introJpegBase64: string;
    outroJpegBase64: string;
  },
) {
  const releaseAdmissionTime = await acquireBackgroundExecution();
  const requestId = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(
    /[xy]/g,
    (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    },
  );
  let recoveryDeadline = Date.now() + GENERATION_RECOVERY_TIMEOUT_MS;
  let wasBackgroundedDuringJob = AppState.currentState !== "active";
  const appStateSubscription = Platform.OS === "web"
    ? null
    : AppState.addEventListener("change", (state) => {
      if (state !== "active") wasBackgroundedDuringJob = true;
      else if (wasBackgroundedDuringJob) {
        recoveryDeadline = Date.now() + GENERATION_RECOVERY_TIMEOUT_MS;
        wasBackgroundedDuringJob = false;
      }
    });
  const targetMovieId = movieId || room?.movie_id || roomId;
  const sceneIndex = turnIndex || room?.target_scene_index || turns?.length || 1;
  const pendingKey = `${GENERATION_PENDING_PREFIX}${roomId}_${targetMovieId}_${sceneIndex}_${isFinal ? "stitch" : "scene"}`;
  let startedAt = Date.now();
  let currentUserId: string | undefined;
  try {
    currentUserId = (await supabase.auth.getSession()).data.session?.user.id;
  } catch (error) {
    releaseAdmissionTime();
    appStateSubscription?.remove();
    throw error;
  }
  let requestBody: Record<string, unknown> = {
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
    ...(storyCardImages ? { storyCardImages } : {}),
  };

  try {
    const saved = await AsyncStorage.getItem(pendingKey);
    if (saved) {
      let pending: any;
      try {
        pending = JSON.parse(saved);
      } catch {
        await AsyncStorage.removeItem(pendingKey);
      }
      if (
        typeof pending?.startedAt === "number" &&
        Date.now() - pending.startedAt < GENERATION_PENDING_LIFETIME_MS &&
        pending.userId === currentUserId &&
        typeof pending?.body?.requestId === "string" &&
        pending.body.roomId === roomId &&
        pending.body.movieId === targetMovieId
      ) {
        requestBody = storyCardImages && !pending.body.storyCardImages
          ? { ...pending.body, storyCardImages }
          : pending.body;
        startedAt = pending.startedAt;
      } else if (pending) {
        await AsyncStorage.removeItem(pendingKey);
      }
    }
    await AsyncStorage.setItem(pendingKey, JSON.stringify({
      startedAt,
      userId: currentUserId,
      sceneIndex,
      body: requestBody,
    }));
  } catch (storageError) {
    console.warn("Could not restore pending generation:", storageError);
  }

  let unsubscribeFromResult: (() => void) | undefined;
  let resolveSavedResult: (value: { kind: "response"; result: BackgroundJobResult }) => void = () => {};
  const savedResult = new Promise<{ kind: "response"; result: BackgroundJobResult }>((resolve) => {
    resolveSavedResult = resolve;
  });
  const watchResult = (jobId: string) => {
    unsubscribeFromResult?.();
    unsubscribeFromResult = subscribeToBackgroundJobResult(jobId, (result) => {
      resolveSavedResult({ kind: "response", result });
    });
  };
  watchResult(String(requestBody.backgroundJobId || requestBody.requestId));

  let firstAttempt = true;
  try {
    while (true) {
      // Submit new work immediately, even if preparation finished after the
      // app became inactive. Only subsequent UI polling waits for foreground.
      if (!firstAttempt || requestBody.backgroundJobId) await waitForForeground();
      firstAttempt = false;
      if (Date.now() >= recoveryDeadline) break;
      let data: any;
      let error: any;
      try {
        const attempt = await invokeGenerationAttempt(
          requestBody,
          savedResult,
        );
        if (attempt.wasBackgrounded) {
          recoveryDeadline = Date.now() + GENERATION_RECOVERY_TIMEOUT_MS;
        }
        if (attempt.kind === "resumed") {
          continue;
        }
        if (attempt.kind === "timed_out") continue;
        data = attempt.result.data;
        error = attempt.result.error;
        if (!error && (data?.status === "in_progress" || data?.success === true)) {
          releaseAdmissionTime();
        }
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
        // An already-running job for this movie may have been submitted from
        // another screen. Poll its canonical ID after it leaves the active set.
        if (data.jobId && data.jobId !== requestBody.backgroundJobId) {
          requestBody = { ...requestBody, requestId: data.jobId, backgroundJobId: data.jobId };
          watchResult(data.jobId);
          await AsyncStorage.setItem(pendingKey, JSON.stringify({
            startedAt, userId: currentUserId, sceneIndex, body: requestBody,
          }));
        }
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
            // Read a clone as text so non-JSON gateway responses are retained
            // too. Calling json() first consumes the response and hides the
            // useful body when Supabase returns plain text or an HTML timeout.
            const response =
              typeof errorContext.clone === "function"
                ? errorContext.clone()
                : errorContext;
            const responseText =
              typeof response.text === "function"
                ? await response.text()
                : "";
            let responseBody: any = null;
            try {
              responseBody = responseText ? JSON.parse(responseText) : null;
            } catch {
              // The gateway may return non-JSON text; show it below.
            }
            const status = response.status;
            const errorCode = response.headers?.get?.("sb-error-code");
            if (responseBody) {
              console.error(
                "🔴 [orchestrate-media] Edge function error response body:",
                responseBody,
              );
              if (responseBody?.error === "content_policy_violation") {
                const violationErr = new Error(
                  responseBody.reason || "Prompt violated content safety policy.",
                );
                (violationErr as any).isContentViolation = true;
                (violationErr as any).contentViolation = responseBody;
                throw violationErr;
              }
              if (responseBody?.code === "generation_timeout_refunded") {
                (error as any).isGenerationTimeout = true;
              }
              if (typeof responseBody?.error === "string") {
                error.message = responseBody.error;
              }
            } else if (responseText) {
              console.error(
                "🔴 [orchestrate-media] Edge function error response text:",
                responseText,
              );
              error.message = responseText.slice(0, 500);
            } else if (status || errorCode) {
              error.message = `Scene rendering request failed${
                status ? ` (HTTP ${status})` : ""
              }${errorCode ? ` [${errorCode}]` : ""}.`;
            }
          } catch (parseErr: any) {
            if (parseErr?.isContentViolation) throw parseErr;
          }
        }
        throw error;
      }

      // The completed video must not wait for profile networking or purchase
      // identification, which may still be recovering after app suspension.
      void import("../stores/authStore")
        .then(({ useAuthStore }) => useAuthStore.getState().refreshProfile())
        .catch((profileError) => console.warn("Could not refresh credits after generation:", profileError));
      await AsyncStorage.removeItem(pendingKey).catch((storageError) =>
        console.warn("Could not clear completed generation:", storageError)
      );
      return data;
    }

    const pendingError = new Error(
      "Video generation is still processing. Reopen this room shortly to refresh the result.",
    );
    (pendingError as any).keepPending = true;
    throw pendingError;
  } catch (err: any) {
    if (
      isFunctionsFetchError(err) ||
      /generation is awaiting confirmation/i.test(err?.message || "")
    ) {
      err.keepPending = true;
    }
    if (!err?.keepPending) {
      await AsyncStorage.removeItem(pendingKey).catch((storageError) =>
        console.warn("Could not clear failed generation:", storageError)
      );
    }
    console.error("🔴 [orchestrate-media] Edge function invoke error:", err);
    throw err;
  } finally {
    releaseAdmissionTime();
    unsubscribeFromResult?.();
    appStateSubscription?.remove();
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
