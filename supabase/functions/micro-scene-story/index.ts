/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { uploadToR2 } from "../_shared/r2Storage.ts";
import {
  MOVIE_ANALYSIS_SCHEMA, MOVIE_ANALYSIS_INSTRUCTION,
  isObject as object, validateMovieAnalysis,
} from "../_shared/movieAnalysis.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
};
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });

async function readProviderError(response: Response): Promise<string> {
  const raw = await response.text().catch(() => "");
  let detail = raw;
  try {
    const payload = JSON.parse(raw);
    const candidate = payload?.detail ?? payload?.error ?? payload?.message ?? payload?.msg;
    if (typeof candidate === "string") detail = candidate;
    else if (Array.isArray(candidate)) {
      detail = candidate.map((item) => typeof item === "string" ? item : item?.msg)
        .filter((item) => typeof item === "string").join("; ");
    } else if (candidate && typeof candidate === "object") {
      detail = JSON.stringify(candidate);
    }
  } catch {
    // Keep a plain-text provider response when it is not JSON.
  }
  detail = detail.replace(/\s+/g, " ").trim().slice(0, 500);
  return detail
    ? `Image provider returned HTTP ${response.status}: ${detail}`
    : `Image provider returned HTTP ${response.status}`;
}

function outroImagePrompt(moral: string) {
  return `Create a cinematic landscape 16:9, text-free epilogue background for a short film. Reflect this story lesson only through scenery, calm color, light, weather, and inanimate objects: ${moral}. Show a quiet environment at sunrise, with a gentle transition from shadow to warm light suggesting a thoughtful conclusion. Peaceful stillness, reflective mood, elegant film color grading. Scenery only; no humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Do not depict story events or action. Keep the center visually simple for a separate text overlay. No text, letters, logos, watermarks, panels, or borders.`;
}

function storySceneCount(story: Record<string, unknown>): number {
  const analysis = object(story.movie_analysis) ? story.movie_analysis : null;
  if (analysis && object(analysis.scene_4_act3)) return 4;
  const blueprint = object(story.blueprint) ? story.blueprint : null;
  return blueprint && Array.isArray(blueprint.scenePlan) && blueprint.scenePlan.length > 0
    ? Math.min(4, blueprint.scenePlan.length)
    : 3;
}

async function analyzeMovie(key: string, storySeed: string, isFriendScene = false) {
  const instruction = isFriendScene
    ? MOVIE_ANALYSIS_INSTRUCTION
        .replace("Deconstruct the input movie into", "Turn the user's plot into an original story with")
        .replace("one coherent 10-second cinematic shot", "one coherent 5-second cinematic shot")
        .replace("Use the movie's characters and settings.", "Create original characters and settings that fit the user's plot.")
        + " This is an original Friend-Scene based on the user's plot. Create an original movie title and story inspired by that plot; do not treat it as a request to recreate a named existing movie. Plan four independent 5-second moments featuring the same group of friends. Each scene must make sense on its own and scenes can be directed in any order. Keep video_prompt as an optional simple hint, with no mandatory dialogue."
    : `${MOVIE_ANALYSIS_INSTRUCTION}\nFor this Micro-Scene, count the words in outro_moral before responding. If it has more than 10 words, rewrite it to 10 words or fewer.`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-luna",
      response_format: {
        type: "json_schema",
        json_schema: { name: "movie_analysis", strict: true, schema: MOVIE_ANALYSIS_SCHEMA },
      },
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: isFriendScene
          ? `User Plot (create an original story from this premise): ${JSON.stringify(storySeed)}`
          : `Input Movie: ${JSON.stringify(storySeed)}` },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Movie analysis failed (${response.status})`);
  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Movie analysis returned no JSON");
  const parsed = JSON.parse(content);
  if (object(parsed) && typeof parsed.outro_moral === "string") {
    parsed.outro_moral = parsed.outro_moral.trim().split(/\s+/u).slice(0, 10).join(" ");
  }
  return validateMovieAnalysis(parsed);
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
  if (!response.ok) {
    throw new Error(`${kind} image generation failed: ${await readProviderError(response)}`);
  }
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
      .select("id, created_by, project_type")
      .eq("id", roomId).single();
    if (roomError || !room || !["micro_scene", "friend_scene"].includes(room.project_type)) return reply({ error: "Movie crew room not found" }, 404);
    const { data: member } = await admin.from("room_members").select("room_id")
      .eq("room_id", roomId).eq("user_id", auth.user.id).maybeSingle();
    if (room.created_by !== auth.user.id && !member) return reply({ error: "Crew membership required" }, 403);

    const { data: existing, error: lookupError } = await admin.from("micro_scene_stories")
      .select("*").eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
    if (lookupError) throw lookupError;

    if (body.action === "retry_outro") {
      if (!existing) return reply({ error: "Movie story not found" }, 404);
      if (existing.outro_image_url) return reply({ story: existing });
      const inputs = object(existing.scene_inputs) ? existing.scene_inputs : {};
      const endingScene = storySceneCount(existing);
      const prompt = typeof inputs[String(endingScene)] === "string" ? inputs[String(endingScene)] : "";
      if (!prompt) return reply({ error: `Save the Scene ${endingScene} prompt before generating its epilogue image` }, 409);
      const analysis = object(existing.movie_analysis) ? existing.movie_analysis : null;
      const moral = analysis?.outro_moral || existing.epilogue || "Every choice shapes the ending.";
      const outroUrl = await generateCard(falKey, roomId, movieId, "outro", outroImagePrompt(moral));
      const { data: story, error } = await admin.from("micro_scene_stories").update({
        outro_image_url: outroUrl,
        updated_at: new Date().toISOString(),
      }).eq("room_id", roomId).eq("movie_id", movieId).select().single();
      if (error) throw error;
      return reply({ story });
    }

    if (body.action === "create") {
      if (existing) return reply({ story: existing });
      if (body.projectType !== "friend_scene") {
        return reply({ error: "New movies must use Friend-Scene. Update DirectMemoir to continue." }, 400);
      }
      const storySeed = typeof body.storyPlot === "string" ? body.storyPlot.trim().slice(0, 1000) : "";
      if (!storySeed) return reply({ error: "Describe a plot for your Friend-Scene" }, 400);
      const analysis = await analyzeMovie(openaiKey, storySeed, true);
      const introUrl = await generateCard(falKey, roomId, movieId, "intro",
        `Create a cinematic landscape 16:9 opening image for "${analysis.movie_title}". Use the intro hook and opening scene only to guide the scenery, setting, architecture, weather, lighting, and inanimate objects. Make it an environment-only establishing image; do not illustrate people or actions described in the story. No humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Fill the frame naturally with scenery; do not reserve blank space for text. No title band, black bar, banner, plaque, text panel, border, text, letters, logos, or watermark.`);
      const { data: story, error } = await admin.from("micro_scene_stories").insert({
        room_id: roomId, movie_id: movieId, seed_text: storySeed, project_type: "friend_scene",
        created_by: auth.user.id,
        movie_analysis: analysis, epilogue: analysis.outro_moral,
        intro_image_url: introUrl,
      }).select().single();
      if (error) throw error;
      return reply({ story });
    }

    if (body.action === "scene") {
      if (!existing) return reply({ error: "Create the movie story first" }, 409);
      const scene = Number(body.scene);
      const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 6000) : "";
      const totalScenes = storySceneCount(existing);
      if (!Number.isInteger(scene) || scene < 1 || scene > totalScenes || !prompt) return reply({ error: "Invalid scene" }, 400);
      const isFriendScene = existing.project_type === "friend_scene";
      const inputs = object(existing.scene_inputs) ? { ...existing.scene_inputs } : {};
      if (!isFriendScene && scene > 1 && !inputs[String(scene - 1)]) return reply({ error: "Finish the previous scene first" }, 409);
      if (inputs[String(scene)] === prompt && (scene !== totalScenes || existing.outro_image_url)) {
        return reply({ story: existing });
      }
      inputs[String(scene)] = prompt;
      const analysis = object(existing.movie_analysis) ? existing.movie_analysis : null;
      const legacy = object(existing.blueprint) ? existing.blueprint : {};
      const moral = analysis?.outro_moral || existing.epilogue || "Every choice shapes the ending.";
      let outroUrl = existing.outro_image_url || null;
      if (scene === totalScenes) {
        try {
          outroUrl = await generateCard(falKey, roomId, movieId, "outro", outroImagePrompt(moral));
        } catch (imageError) {
          // Saving the final scene must not depend on the optional carousel artwork.
          // Keep any prior outro image and allow scene video generation to run.
          console.error(`Scene ${scene} outro image generation failed:`, imageError);
        }
      }
      const { data: story, error } = await admin.from("micro_scene_stories").update({
        scene_inputs: inputs, epilogue: moral, outro_image_url: outroUrl,
        updated_at: new Date().toISOString(),
      }).eq("room_id", roomId).eq("movie_id", movieId).select().single();
      if (error) throw error;
      return reply({ story });
    }
    return reply({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("micro-scene-story:", error);
    return reply({ error: error instanceof Error ? error.message : "Movie analysis failed" }, 502);
  }
});
