/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { uploadToR2 } from "../_shared/r2Storage.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
};
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

async function lunaJson(key: string, instruction: string, input: unknown) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-luna",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `${instruction}\nReturn only a valid JSON object. Keep every text field concise and filmable in three scenes.` },
        { role: "user", content: JSON.stringify(input) },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Story generation failed (${response.status})`);
  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Story generation returned no JSON");
  const parsed = JSON.parse(content);
  if (!object(parsed)) throw new Error("Story generation returned invalid JSON");
  return parsed;
}

async function generateCard(falKey: string, roomId: string, movieId: string, kind: "intro" | "outro", prompt: string) {
  const response = await fetch("https://fal.run/fal-ai/flux/schnell", {
    method: "POST",
    headers: { Authorization: `Key ${falKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      image_size: "landscape_16_9",
      num_inference_steps: 4,
      num_images: 1,
      output_format: "png",
      enable_safety_checker: true,
    }),
  });
  if (!response.ok) throw new Error(`${kind} image generation failed (${response.status})`);
  const result = await response.json();
  const imageUrl = result.images?.[0]?.url;
  if (typeof imageUrl !== "string" || !imageUrl.startsWith("https://")) {
    throw new Error(`${kind} image returned no hosted image`);
  }
  const imageResponse = await fetch(imageUrl);
  if (!imageResponse.ok) throw new Error(`${kind} image download failed (${imageResponse.status})`);
  const contentType = imageResponse.headers.get("content-type")?.split(";")[0] || "image/png";
  if (!contentType.startsWith("image/")) throw new Error(`${kind} image returned an invalid file`);
  const bytes = new Uint8Array(await imageResponse.arrayBuffer());
  const extension = contentType === "image/jpeg" ? "jpg" : contentType === "image/webp" ? "webp" : "png";
  return uploadToR2({
    key: `rooms/${roomId}/movies/${movieId}/${kind}_${crypto.randomUUID()}.${extension}`,
    data: bytes,
    contentType,
  });
}

type State = Record<string, unknown>;
function applyDelta(state: State, delta: State, scene: number): State {
  const priorKnowledge = object(state.characterKnowledge) ? state.characterKnowledge : {};
  const knowledge = object(delta.newKnowledge) ? delta.newKnowledge : {};
  const characterKnowledge: Record<string, string[]> = {};
  for (const name of new Set([...Object.keys(priorKnowledge), ...Object.keys(knowledge)])) {
    characterKnowledge[name] = [...new Set([
      ...strings(priorKnowledge[name]), ...strings(knowledge[name]),
    ])];
  }
  const resolved = new Set(strings(delta.resolvedThreads));
  return {
    ...state,
    currentScene: scene,
    events: [...strings(state.events), ...strings(delta.newEvents)],
    characterKnowledge,
    unresolvedThreads: [...new Set([
      ...strings(state.unresolvedThreads).filter((thread) => !resolved.has(thread)),
      ...strings(delta.newThreads),
    ])],
    userChoices: [...strings(state.userChoices), ...strings(delta.userChoices)],
    relationshipChanges: [...strings(state.relationshipChanges), ...strings(delta.relationshipChanges)],
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return reply({ error: "Sign in required" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const openaiKey = Deno.env.get("OPENAI_API_KEY")!;
    const falKey = Deno.env.get("FAL_KEY")!;
    if (!url || !serviceKey || !openaiKey || !falKey) throw new Error("Story service needs Supabase, OpenAI, and FAL_KEY configuration");
    const admin = createClient(url, serviceKey);
    const { data: auth, error: authError } = await admin.auth.getUser(token);
    if (authError || !auth.user) return reply({ error: "Invalid session" }, 401);
    const body = await req.json();
    const roomId = body.roomId;
    const movieId = body.movieId;
    if (typeof roomId !== "string" || !/^[0-9a-f-]{36}$/i.test(roomId) ||
        typeof movieId !== "string" || !/^(?:[0-9a-f-]{36}|movie_[0-9]+)$/.test(movieId)) {
      return reply({ error: "Invalid movie" }, 400);
    }
    const { data: room, error: roomError } = await admin.from("story_rooms")
      .select("id, created_by, project_type, character_a_desc, character_b_desc")
      .eq("id", roomId).single();
    if (roomError || !room || room.project_type !== "micro_scene") return reply({ error: "Micro-scene room not found" }, 404);
    const { data: member } = await admin.from("room_members").select("room_id")
      .eq("room_id", roomId).eq("user_id", auth.user.id).maybeSingle();
    if (room.created_by !== auth.user.id && !member) return reply({ error: "Crew membership required" }, 403);

    const { data: existing, error: lookupError } = await admin.from("micro_scene_stories")
      .select("*").eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
    if (lookupError) throw lookupError;

    if (body.action === "create") {
      if (existing) return reply({ story: existing });
      if (room.created_by !== auth.user.id) return reply({ error: "Only the room creator can start a movie" }, 403);
      const seed = typeof body.seedText === "string" ? body.seedText.trim().slice(0, 2000) : "";
      if (!seed) return reply({ error: "Enter a title or plot summary" }, 400);
      const { data: crewRows } = await admin.from("room_members").select("user_id")
        .eq("room_id", roomId);
      const crewIds = (crewRows || []).map((row) => row.user_id);
      const { data: profiles } = crewIds.length
        ? await admin.from("profiles").select("id, username").in("id", crewIds)
        : { data: [] };
      const generated = await lunaJson(openaiKey,
        `Create a coherent short movie blueprint and initial state from the user's title or plot summary. The characters must be the named crew members; use casting descriptions when supplied. Keep the title under 60 characters. Return JSON with exactly two objects: blueprint {title, premise, characters: array of {name, role, description}, endingTarget, scenePlan: [{scene: 1, beat: setup}, {scene: 2, beat: complication}, {scene: 3, beat: reveal and ending}], genre, worldRules: string array, importantObjects: string array}; storyState {currentScene: 0, events: [], characterKnowledge: object keyed by character name with string arrays, unresolvedThreads: string array, userChoices: [], relationshipChanges: []}.`,
        { seed, crewMembers: profiles || [], castingDescriptions: [room.character_a_desc, room.character_b_desc].filter(Boolean) });
      const blueprint = generated.blueprint;
      const initialState = generated.storyState;
      if (!object(blueprint) || !object(initialState) ||
          ["title", "premise", "endingTarget", "genre"].some((field) =>
            typeof blueprint[field] !== "string" || !(blueprint[field] as string).trim()) ||
          !Array.isArray(blueprint.characters) || !Array.isArray(blueprint.worldRules) ||
          !Array.isArray(blueprint.importantObjects) ||
          !Array.isArray(blueprint.scenePlan) || blueprint.scenePlan.length !== 3 ||
          blueprint.scenePlan.some((item, index) => !object(item) ||
            Number(item.scene) !== index + 1 || typeof item.beat !== "string") ||
          !Array.isArray(initialState.events) || !object(initialState.characterKnowledge) ||
          !Array.isArray(initialState.unresolvedThreads) || !Array.isArray(initialState.userChoices) ||
          !Array.isArray(initialState.relationshipChanges)) {
        throw new Error("Story blueprint was incomplete");
      }
      const introUrl = await generateCard(falKey, roomId, movieId, "intro",
        `Create a cinematic landscape 16:9 opening image for the short film "${blueprint.title}". Use its initial story state as the visual source of truth: ${JSON.stringify(initialState)}. Premise: ${String(blueprint.premise || "")}. Genre: ${String(blueprint.genre || "cinematic")}. Show only the world, environment, objects, mood, and starting situation. Do not show any people or human forms: no characters, humans, faces, bodies, silhouettes, hands, or figures. Leave the upper third uncluttered for a small title overlay. Do not add a title band, black bar, banner, plaque, text panel, or border. No text, letters, logos, or watermark.`);
      const { data: story, error } = await admin.from("micro_scene_stories").insert({
        room_id: roomId, movie_id: movieId, seed_text: seed,
        blueprint, initial_state: initialState, story_state: initialState,
        intro_image_url: introUrl,
      }).select().single();
      if (error) throw error;
      return reply({ story });
    }

    if (body.action === "scene") {
      if (!existing) return reply({ error: "Create the movie story first" }, 409);
      const scene = Number(body.scene);
      const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 6000) : "";
      if (!Number.isInteger(scene) || scene < 1 || scene > 3 || !prompt) return reply({ error: "Invalid scene" }, 400);
      const deltas = object(existing.scene_deltas) ? { ...existing.scene_deltas } : {};
      const inputs = object(existing.scene_inputs) ? { ...existing.scene_inputs } : {};
      if (scene > 1 && !deltas[String(scene - 1)]) return reply({ error: "Finish the previous scene first" }, 409);
      if (inputs[String(scene)] === prompt && deltas[String(scene)]) {
        return reply({ story: existing, state_delta: deltas[String(scene)] });
      }
      // A retake replays the later directors' prompts against the new state.
      let priorState = existing.initial_state as State;
      for (let index = 1; index < scene; index++) priorState = applyDelta(priorState, deltas[String(index)] as State, index);
      inputs[String(scene)] = prompt;
      const lastScene = Math.max(scene, ...Object.keys(deltas).map(Number).filter(Number.isInteger));
      let currentState = priorState;
      let epilogue: string | null = null;
      let finalDelta: State | null = null;
      for (let index = scene; index <= lastScene; index++) {
        const directorPrompt = inputs[String(index)];
        if (typeof directorPrompt !== "string" || !directorPrompt) break;
        const generated = await lunaJson(openaiKey,
          `Update a three-scene movie after a director's prompt. Respect the blueprint, current state, and scene beat. Return JSON {state_delta: {newEvents: string[], newKnowledge: object keyed by character name with string arrays, resolvedThreads: string[], newThreads: string[], userChoices: string[], relationshipChanges: string[]}, epilogue: string}. Keep epilogue to one short sentence for scene 3; otherwise empty. Return only changes, never the full state.`,
          { blueprint: existing.blueprint, storyState: currentState, scene: index, directorPrompt });
        const delta = generated.state_delta;
        if (!object(delta) || !Array.isArray(delta.newEvents) || !object(delta.newKnowledge) ||
            !Array.isArray(delta.resolvedThreads) || !Array.isArray(delta.newThreads) ||
            !Array.isArray(delta.userChoices) || !Array.isArray(delta.relationshipChanges)) {
          throw new Error("Story delta was incomplete");
        }
        deltas[String(index)] = delta;
        currentState = applyDelta(currentState, delta, index);
        if (index === 3) {
          finalDelta = delta;
          epilogue = typeof generated.epilogue === "string"
            ? generated.epilogue.trim().slice(0, 240) : "";
          if (!epilogue) epilogue = "Their story finds its ending.";
        }
      }
      const outroUrl = finalDelta ? await generateCard(falKey, roomId, movieId, "outro",
        `Create a cinematic landscape 16:9 closing image for "${String((existing.blueprint as State).title || "a short film")}". Use this ending story state after Scene 3 as the source of truth: ${JSON.stringify(currentState)}. Epilogue: ${epilogue}. Depict the final outcome through the setting, atmosphere, and important objects only. Do not show any people or human forms: no characters, humans, faces, bodies, silhouettes, hands, or figures. Leave the center uncluttered for an epilogue text overlay. Do not add a title band, black bar, banner, plaque, text panel, or border. No text, letters, logos, or watermark.`) : null;
      const { data: story, error } = await admin.from("micro_scene_stories").update({
        scene_deltas: deltas, scene_inputs: inputs, story_state: currentState, epilogue,
        outro_image_url: outroUrl, updated_at: new Date().toISOString(),
      }).eq("room_id", roomId).eq("movie_id", movieId).select().single();
      if (error) throw error;
      return reply({ story, state_delta: deltas[String(scene)] });
    }
    return reply({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("micro-scene-story:", error);
    return reply({ error: error instanceof Error ? error.message : "Story generation failed" }, 502);
  }
});
