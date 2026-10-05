import { supabase } from "./supabase";
import { MicroSceneStory } from "../types";

async function invokeStory(body: Record<string, unknown>): Promise<{
  story: MicroSceneStory;
  state_delta?: Record<string, unknown>;
}> {
  const { data, error } = await supabase.functions.invoke("micro-scene-story", { body });
  if (error || !data?.story) {
    let serverMessage = data?.error;
    if (!serverMessage && error?.context instanceof Response) {
      const response = await error.context.json().catch(() => null);
      serverMessage = response?.error;
    }
    throw new Error(serverMessage || error?.message || "Could not generate the movie story");
  }
  return data;
}

export async function createMicroSceneStory(roomId: string, movieId: string, seedText: string) {
  return (await invokeStory({ action: "create", roomId, movieId, seedText })).story;
}

export async function advanceMicroSceneStory(roomId: string, movieId: string, scene: number, prompt: string) {
  return invokeStory({ action: "scene", roomId, movieId, scene, prompt });
}
