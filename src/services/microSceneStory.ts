import { supabase } from "./supabase";
import { MicroSceneStory } from "../types";
import { enqueueBackgroundJob, waitForBackgroundJob } from "./backgroundJobs";

function getServerErrorMessage(payload: unknown): string | undefined {
  if (typeof payload === "string") {
    try {
      return getServerErrorMessage(JSON.parse(payload));
    } catch {
      return payload.trim() || undefined;
    }
  }
  if (!payload || typeof payload !== "object") return undefined;

  const body = payload as Record<string, unknown>;
  for (const key of ["error", "message", "msg", "details"]) {
    const value = body[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

async function readFunctionError(context: unknown): Promise<string | undefined> {
  if (!context || typeof context !== "object") return undefined;

  // Avoid instanceof Response: React Native can provide a Response-like object
  // from a different JS realm, which fails that check even though it has json().
  const response = context as {
    json?: () => Promise<unknown>;
    text?: () => Promise<string>;
    status?: number;
  };

  if (typeof response.json === "function") {
    try {
      const message = getServerErrorMessage(await response.json());
      if (message) return message;
    } catch {
      // Fall through to text/status details when the body is not JSON.
    }
  }

  if (typeof response.text === "function") {
    try {
      const message = getServerErrorMessage(await response.text());
      if (message) return message;
    } catch {
      // Fall through to the HTTP status below.
    }
  }

  return response.status ? `Edge Function failed with HTTP ${response.status}` : undefined;
}

async function invokeStory(body: Record<string, unknown>): Promise<{
  story: MicroSceneStory;
}> {
  const { data, error } = await supabase.functions.invoke("micro-scene-story", { body });
  if (error || !data?.story) {
    const serverMessage = getServerErrorMessage(data) || await readFunctionError(error?.context);
    throw new Error(serverMessage || error?.message || "Could not generate the movie story");
  }
  return data;
}

export async function createMicroSceneStory(
  roomId: string,
  movieId: string,
  movieTitle: string,
  projectType: "micro_scene" | "friend_scene" = "friend_scene",
) {
  const jobId = await enqueueBackgroundJob("story", {
    roomId,
    movieId,
    movieTitle: projectType === "micro_scene" ? movieTitle : undefined,
    storyPlot: projectType === "friend_scene" ? movieTitle : undefined,
    projectType,
  });
  return (await waitForBackgroundJob(jobId)).story as MicroSceneStory;
}

export async function recordMicroSceneInput(roomId: string, movieId: string, scene: number, prompt: string) {
  return invokeStory({ action: "scene", roomId, movieId, scene, prompt });
}

export async function moderateUserSubmittedText(text: string) {
  const { data, error } = await supabase.functions.invoke("micro-scene-story", {
    body: { action: "moderate_text", text },
  });
  if (error || data?.ok !== true) {
    const serverMessage = getServerErrorMessage(data) || await readFunctionError(error?.context);
    throw new Error(serverMessage || error?.message || "Could not check this text for safety");
  }
}

export async function refreshSoloFriendScene(roomId: string, movieId: string, scene: number) {
  return (await invokeStory({ action: "refresh_solo_scene", roomId, movieId, scene })).story;
}

export async function retryMicroSceneIntroImage(roomId: string, movieId: string) {
  return waitForBackgroundJob(await enqueueBackgroundJob("intro", { roomId, movieId })) as Promise<{ story: MicroSceneStory }>;
}

export async function updateMicroSceneIntroTitle(
  roomId: string,
  movieId: string,
  title: string,
) {
  return invokeStory({ action: "update_title", roomId, movieId, title });
}

export async function updateMicroSceneEpilogue(
  roomId: string,
  movieId: string,
  epilogue: string,
) {
  return invokeStory({ action: "update_epilogue", roomId, movieId, epilogue });
}

export async function retryMicroSceneOutroImage(roomId: string, movieId: string) {
  return waitForBackgroundJob(await enqueueBackgroundJob("outro", { roomId, movieId })) as Promise<{ story: MicroSceneStory }>;
}



export interface PersonalScenePicture { imageUrl: string; referenceId: string }

async function invokePersonalPicture(body: Record<string, unknown>): Promise<PersonalScenePicture | null> {
  const { data, error } = await supabase.functions.invoke("micro-scene-story", { body });
  if (error || !data || !("picture" in data)) {
    throw new Error(getServerErrorMessage(data) || await readFunctionError(error?.context) || "Could not load your private picture");
  }
  return data.picture;
}

export function loadPersonalScenePicture(roomId: string, movieId: string) {
  return invokePersonalPicture({ action: "get_personal_picture", roomId, movieId });
}

export function savePersonalScenePicture(roomId: string, movieId: string, storagePath: string | null) {
  return invokePersonalPicture({ action: "set_personal_picture", roomId, movieId, storagePath });
}
