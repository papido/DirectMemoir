import { introImagePrompt, sceneBackgroundLock } from "../_shared/friendScenePrompt.ts";
/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { uploadToR2 } from "../_shared/r2Storage.ts";
import { moderateText } from "../_shared/textModeration.ts";
import {
  MOVIE_ANALYSIS_SCHEMA, MOVIE_ANALYSIS_INSTRUCTION, MOVIE_SCENE_KEYS,
  isObject as object, validateMovieAnalysis,
} from "../_shared/movieAnalysis.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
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

function outroImagePrompt(plot: string) {
  return `Create a cinematic widescreen 16:9 landscape, text-free epilogue background inspired by this user-submitted plot: ${plot}. Use the plot only to guide the environment, atmosphere, colors, light, weather, and inanimate objects. Show a quiet environment at sunrise, with a gentle transition from shadow to warm light suggesting a thoughtful conclusion. Peaceful stillness, reflective mood, elegant film color grading. Scenery only; do not illustrate people or story actions. No humans or animals of any kind, including people, faces, bodies, silhouettes, reflections, hands, birds, insects, pets, wildlife, or creatures. Keep the center visually simple for a separate lesson text overlay. No text, letters, logos, watermarks, panels, or borders.`;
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
  const scenePlanSchema = MOVIE_ANALYSIS_SCHEMA;
  const instruction = isFriendScene
    ? MOVIE_ANALYSIS_INSTRUCTION
        .replace("Deconstruct the input movie into", "Turn the user's plot into an original story with")
        .replace("Use the movie's characters and settings.", "Create original characters and settings that fit the user's plot.")
        + " This is an original Friend-Scene based on the user's plot. Create an original movie title and story inspired by that plot; do not treat it as a request to recreate a named existing movie. The story has exactly four distinct friends as its recurring cast, with consistent names and appearances. Plan four independent 5-second moments, featuring a different friend alone in each scene. In each scene's visual_description and video_prompt, describe only that scene's featured friend by name; never describe or mention a group or any other character. The video shows exactly one person, with no crowds, bystanders, or background people. Frame the person in a front-facing, eye-level medium close-up, directly facing the camera. Each scene must make sense on its own and scenes can be directed in any order. Keep each video_prompt concise: identify the featured friend by name, give them one simple action beat, and include exactly one short, natural English spoken sentence (about 4–8 words) from that same friend. Write dialogue in English regardless of the plot's language. No other character speaks. No narration or extra dialogue. Also write outro_moral as one concise, complete lesson based only on the planned scenes, with no more than 10 whitespace-separated words. Count the words before returning the JSON."
    : `${MOVIE_ANALYSIS_INSTRUCTION}\nWrite outro_moral as one concise, complete movie lesson with no more than 10 whitespace-separated words. Count the words before returning the JSON and include the field in the supplied schema.`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-luna",
      response_format: {
        type: "json_schema",
        json_schema: { name: "movie_scene_plan", strict: true, schema: scenePlanSchema },
      },
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: isFriendScene
          ? `User Plot (create an original story from this premise): ${JSON.stringify(storySeed)}`
          : `Input Movie: ${JSON.stringify(storySeed)}` },
        { role: "user", content: `${sceneBackgroundLock(storySeed)}\nApply this locked setting to every scene's visual_description and video_prompt. Only the camera directive may vary the view of this background; preserve each scene's own action and dialogue.` },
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

async function rewriteFriendScenePrompt(
  key: string,
  story: Record<string, any>,
  sceneIndex: number,
) {
  const sceneKey = MOVIE_SCENE_KEYS[sceneIndex - 1];
  const previousScene = story.movie_analysis?.[sceneKey];
  if (!sceneKey || !object(previousScene)) throw new Error("Saved scene prompt is unavailable");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5.6-luna",
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "solo_friend_scene",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["title", "visual_description", "video_prompt"],
            properties: {
              title: { type: "string" },
              visual_description: { type: "string" },
              video_prompt: { type: "string" },
            },
          },
        },
      },
      messages: [
        {
          role: "system",
          content: "Rewrite this saved Friend-Scene as one solo shot. The overall plot has four friends, but this scene must mention and show only one friend: the person who speaks in the saved prompt. Preserve that speaker's name, one action, and dialogue meaning. Use the locked background from the intro picture prompt for this scene. Keep the same establishment, layout, props, colors, and lighting. Adapt conflicting scene locations to it. Change only the camera directive relative to the intro framing. Remove all other names, group references, and actions involving other people from both scene fields. The video prompt must include exactly one short natural English sentence spoken by the featured person and no other dialogue. Keep the featured person clearly visible; vary only the camera angle, framing, lens, or movement while keeping the locked background unchanged. Do not add characters, crowds, narration, or extra actions. Return concise text in the supplied JSON schema.",
        },
        {
          role: "user",
          content: JSON.stringify({
            locked_background: sceneBackgroundLock(story.seed_text || ""),
            scene: previousScene,
          }),
        },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Scene prompt refresh failed (${response.status})`);
  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Scene prompt refresh returned no JSON");
  const rewritten = JSON.parse(content);
  if (!object(rewritten) || ["title", "visual_description", "video_prompt"].some((field) =>
    typeof rewritten[field] !== "string" || !rewritten[field].trim())) {
    throw new Error("Scene prompt refresh returned incomplete scene text");
  }
  return { sceneKey, rewritten };
}

async function generateCard(falKey: string, roomId: string, movieId: string, kind: "intro" | "outro", prompt: string) {
  const response = await fetch("https://fal.run/fal-ai/flux/schnell", {
    method: "POST",
    headers: { Authorization: `Key ${falKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      // Keep both story cards in the same widescreen format as the movie.
      image_size: "landscape_16_9",
      num_inference_steps: 4,
      num_images: 1,
      // JPEG keeps generated story cards much smaller, which speeds up their
      // download when users blend a personal picture into a scene.
      output_format: "jpeg",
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
    if (body.action === "moderate_text") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > 12000) return reply({ error: "Invalid text" }, 400);
      const result = await moderateText(text, openaiKey);
      if (!result.passed) {
        return reply({ error: result.reason }, result.unavailable ? 503 : 400);
      }
      return reply({ ok: true });
    }
    const roomId = body.roomId;
    const movieId = body.movieId;
    if (typeof roomId !== "string" || !/^[0-9a-f-]{36}$/i.test(roomId) ||
        typeof movieId !== "string" || !/^(?:[0-9a-f-]{36}|movie_[0-9]+)$/.test(movieId)) {
      return reply({ error: "Invalid movie" }, 400);
    }
    const { data: moderationAllowed, error: moderationError } = await admin.rpc("get_moderation_access_for_user", {
      p_user_id: auth.user.id, p_room_id: roomId,
    });
    if (moderationError) throw moderationError;
    if (moderationAllowed !== true) return reply({ error: "This account or crew has been restricted by moderation." }, 403);
    const { data: room, error: roomError } = await admin.from("story_rooms")
      .select("id, created_by, project_type, final_video_url, master_video_url, final_stitch_at")
      .eq("id", roomId).single();
    if (roomError || !room || !["micro_scene", "friend_scene"].includes(room.project_type)) return reply({ error: "Movie crew room not found" }, 404);
    const { data: member } = await admin.from("room_members").select("room_id")
      .eq("room_id", roomId).eq("user_id", auth.user.id).maybeSingle();
    if (room.created_by !== auth.user.id && !member) return reply({ error: "Crew membership required" }, 403);

    const { data: existing, error: lookupError } = await admin.from("micro_scene_stories")
      .select("*").eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
    if (lookupError) throw lookupError;

    const checkText = async (text: string) => {
      const result = await moderateText(text, openaiKey);
      if (!result.passed) {
        return reply({ error: result.reason }, result.unavailable ? 503 : 400);
      }
      return null;
    };
    const editorUsername = async () => {
      const { data: profile, error } = await admin.from("profiles")
        .select("username").eq("id", auth.user.id).maybeSingle();
      if (error) throw error;
      return profile?.username || null;
    };
    const isMovieStitched = async () => {
      const { data: stitchUsage, error: stitchUsageError } = await admin.from("movie_stitch_usage")
        .select("successful_stitches, reserved_request_id, reserved_at")
        .eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
      if (stitchUsageError) throw stitchUsageError;
      const reservationTime = stitchUsage?.reserved_at
        ? Date.parse(stitchUsage.reserved_at)
        : NaN;
      const activeStitch = Boolean(stitchUsage?.reserved_request_id) &&
        Number.isFinite(reservationTime) && reservationTime > Date.now() - 20 * 60 * 1000;
      const hasStitchedMovie = Number(stitchUsage?.successful_stitches || 0) > 0;
      const hasStitchedRoom = movieId === roomId && (
        Boolean(room.final_stitch_at) ||
        (typeof room.master_video_url === "string" && room.master_video_url.startsWith("https://")) ||
        (typeof room.final_video_url === "string" && room.final_video_url.startsWith("https://"))
      );
      return { complete: hasStitchedMovie || hasStitchedRoom, active: activeStitch };
    };
    if (existing?.created_by && existing.created_by !== auth.user.id) {
      const [blockedByActor, actorBlocked] = await Promise.all([
        admin.from("user_blocks").select("blocker_id").eq("blocker_id", auth.user.id)
          .eq("blocked_id", existing.created_by).eq("is_active", true).maybeSingle(),
        admin.from("user_blocks").select("blocker_id").eq("blocker_id", existing.created_by)
          .eq("blocked_id", auth.user.id).eq("is_active", true).maybeSingle(),
      ]);
      if (blockedByActor.error) throw blockedByActor.error;
      if (actorBlocked.error) throw actorBlocked.error;
      if (blockedByActor.data || actorBlocked.data) {
        return reply({ error: "This movie is unavailable because of a block between members." }, 404);
      }
    }

    if (["get_personal_picture", "set_personal_picture"].includes(body.action)) {
      if (!existing) return reply({ error: "Movie story not found" }, 404);
      const pictures = admin.from("personal_scene_pictures");
      if (body.action === "set_personal_picture") {
        const path = body.storagePath;
        const previous = await admin.from("personal_scene_pictures").select("storage_path")
          .eq("user_id", auth.user.id).eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
        if (previous.error) throw previous.error;
        if (path !== null && (typeof path !== "string" ||
            !path.startsWith(`${auth.user.id}/${roomId}/`) || path.includes("..") ||
            !/\/[0-9a-f-]{36}\.jpg$/i.test(path))) {
          return reply({ error: "A private upload from your account is required." }, 400);
        }
        if (path === null) {
          const removed = await pictures.delete().eq("user_id", auth.user.id).eq("room_id", roomId).eq("movie_id", movieId);
          if (removed.error) throw removed.error;
        } else {
          const check = await admin.storage.from("personal-scene-pictures").download(path);
          if (check.error) return reply({ error: "Private picture not found. Upload it again." }, 422);
          const saved = await pictures.upsert({ user_id: auth.user.id, room_id: roomId, movie_id: movieId,
            storage_path: path, updated_at: new Date().toISOString() });
          if (saved.error) throw saved.error;
        }
        if (previous.data?.storage_path && previous.data.storage_path !== path) {
          const cleanup = await admin.storage.from("personal-scene-pictures").remove([previous.data.storage_path]);
          if (cleanup.error) console.warn("Private picture cleanup failed:", cleanup.error.message);
        }
      }
      const personal = await admin.from("personal_scene_pictures").select("storage_path")
        .eq("user_id", auth.user.id).eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
      if (personal.error) throw personal.error;
      if (!personal.data) return reply({ picture: null });
      const signed = await admin.storage.from("personal-scene-pictures").createSignedUrl(personal.data.storage_path, 3600);
      if (signed.error) throw signed.error;
      return reply({ picture: { imageUrl: signed.data.signedUrl, referenceId: personal.data.storage_path } });
    }

    if (body.action === "retry_intro") {
      if (!existing) return reply({ error: "Movie story not found" }, 404);
      if (existing.project_type !== "friend_scene") {
        return reply({ error: "Intro image retry is only available for Friend-Scene movies." }, 400);
      }
      if (existing.intro_image_url) return reply({ story: existing });
      const plot = typeof existing.seed_text === "string" ? existing.seed_text : "";
      const moderationResponse = await checkText(plot);
      if (moderationResponse) return moderationResponse;
      const introUrl = await generateCard(
        falKey,
        roomId,
        movieId,
        "intro",
        introImagePrompt(plot),
      );
      const { data: savedStory, error: saveError } = await admin.from("micro_scene_stories")
        .update({ intro_image_url: introUrl, updated_at: new Date().toISOString() })
        .eq("room_id", roomId).eq("movie_id", movieId).is("intro_image_url", null)
        .select().maybeSingle();
      if (saveError) throw saveError;
      if (savedStory) return reply({ story: savedStory });
      const { data: latestStory, error: latestError } = await admin.from("micro_scene_stories")
        .select("*").eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
      if (latestError) throw latestError;
      if (!latestStory) return reply({ error: "Movie story not found" }, 404);
      return reply({ story: latestStory });
    }

    if (body.action === "update_title") {
      if (!existing) return reply({ error: "Movie story not found" }, 404);
      const title = typeof body.title === "string" ? body.title.trim().slice(0, 80) : "";
      if (!title) return reply({ error: "Enter a title for the intro picture" }, 400);
      const moderationResponse = await checkText(title);
      if (moderationResponse) return moderationResponse;
      const stitchState = await isMovieStitched();
      if (stitchState.complete || stitchState.active) {
        return reply({ error: stitchState.active
          ? "The intro title cannot be changed while the final stitch is in progress."
          : "The intro title cannot be changed after the final stitch is generated." }, 409);
      }
      const analysis = object(existing.movie_analysis) ? existing.movie_analysis : {};
      const previousTitle = analysis.intro_title || analysis.movie_title || existing.blueprint?.title || "";
      if (title === previousTitle.trim()) return reply({ story: existing });
      let save = admin.from("micro_scene_stories").update({
        movie_analysis: { ...analysis, intro_title: title },
        intro_title_edited_by: auth.user.id,
        intro_title_editor_username: await editorUsername(),
        updated_at: new Date().toISOString(),
      }).eq("room_id", roomId).eq("movie_id", movieId);
      if (existing.updated_at) save = save.eq("updated_at", existing.updated_at);
      const { data: story, error } = await save.select().maybeSingle();
      if (error) throw error;
      if (!story) return reply({ error: "This movie changed while you were editing. Reload the crew and try again." }, 409);
      return reply({ story });
    }

    if (body.action === "update_epilogue") {
      if (!existing) return reply({ error: "Movie story not found" }, 404);
      const epilogue = typeof body.epilogue === "string" ? body.epilogue.trim().slice(0, 240) : "";
      if (!epilogue) return reply({ error: "Enter an epilogue for the outro card" }, 400);
      const moderationResponse = await checkText(epilogue);
      if (moderationResponse) return moderationResponse;
      const stitchState = await isMovieStitched();
      if (stitchState.complete || stitchState.active) {
        return reply({ error: stitchState.active
          ? "The epilogue cannot be changed while the final stitch is in progress."
          : "The epilogue cannot be changed after the final stitch is generated." }, 409);
      }
      const analysis = object(existing.movie_analysis) ? existing.movie_analysis : {};
      if (epilogue === String(analysis.outro_moral || existing.epilogue || "").trim()) return reply({ story: existing });
      let save = admin.from("micro_scene_stories").update({
        movie_analysis: { ...analysis, outro_moral: epilogue },
        epilogue,
        epilogue_edited_by: auth.user.id,
        epilogue_editor_username: await editorUsername(),
        updated_at: new Date().toISOString(),
      }).eq("room_id", roomId).eq("movie_id", movieId);
      if (existing.updated_at) save = save.eq("updated_at", existing.updated_at);
      const { data: story, error } = await save.select().maybeSingle();
      if (error) throw error;
      if (!story) return reply({ error: "This movie changed while you were editing. Reload the crew and try again." }, 409);
      return reply({ story });
    }

    if (body.action === "retry_outro") {
      if (!existing) return reply({ error: "Movie story not found" }, 404);
      if (existing.outro_image_url) return reply({ story: existing });
      const plot = typeof existing.seed_text === "string" ? existing.seed_text.trim() : "";
      if (!plot) return reply({ error: "The submitted plot is unavailable for the outro picture." }, 409);
      const plotModerationResponse = await checkText(plot);
      if (plotModerationResponse) return plotModerationResponse;
      const outroUrl = await generateCard(falKey, roomId, movieId, "outro", outroImagePrompt(plot));
      const { data: story, error } = await admin.from("micro_scene_stories").update({
        outro_image_url: outroUrl,
        updated_at: new Date().toISOString(),
      }).eq("room_id", roomId).eq("movie_id", movieId).select().single();
      if (error) throw error;
      return reply({ story });
    }

    if (body.action === "refresh_solo_scene") {
      if (!existing || existing.project_type !== "friend_scene") {
        return reply({ error: "Friend-Scene story not found" }, 404);
      }
      const scene = Number(body.scene);
      if (!Number.isInteger(scene) || scene < 1 || scene > 4) {
        return reply({ error: "Invalid scene" }, 400);
      }
      const sourceSceneKey = MOVIE_SCENE_KEYS[scene - 1];
      const previousScene = existing.movie_analysis?.[sourceSceneKey];
      const sourceModerationResponse = await checkText(
        `${existing.seed_text || ""}\n${JSON.stringify(previousScene || {})}`,
      );
      if (sourceModerationResponse) return sourceModerationResponse;
      const { sceneKey, rewritten } = await rewriteFriendScenePrompt(openaiKey, existing, scene);
      const moderationResponse = await checkText(JSON.stringify(rewritten));
      if (moderationResponse) return moderationResponse;
      const analysis = { ...existing.movie_analysis, [sceneKey]: rewritten };
      const { data: story, error } = await admin.from("micro_scene_stories").update({
        movie_analysis: analysis,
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
      const inputModerationResponse = await checkText(storySeed);
      if (inputModerationResponse) return inputModerationResponse;
      const analysis = await analyzeMovie(openaiKey, storySeed, true);
      const analysisModerationResponse = await checkText(JSON.stringify(analysis));
      if (analysisModerationResponse) return analysisModerationResponse;

      // Persist the complete story as soon as its single AI response is
      // approved. The worker generates both pictures as retryable follow-up
      // tasks, so the crew can view the movie while artwork is still running.
      if (body.deferImages === true) {
        const { data: story, error } = await admin.from("micro_scene_stories").insert({
          room_id: roomId, movie_id: movieId, seed_text: storySeed, project_type: "friend_scene",
          created_by: auth.user.id,
          movie_analysis: analysis, epilogue: analysis.outro_moral,
          intro_image_url: null, outro_image_url: null,
        }).select().single();
        if (error) throw error;
        return reply({ story });
      }

      const introCardPromise = generateCard(falKey, roomId, movieId, "intro",
        introImagePrompt(storySeed)).then(
          (value) => ({ status: "fulfilled" as const, value }),
          (reason) => ({ status: "rejected" as const, reason }),
        );
      const outroCardPromise = generateCard(falKey, roomId, movieId, "outro",
        outroImagePrompt(storySeed)).then(
          (value) => ({ status: "fulfilled" as const, value }),
          (reason) => ({ status: "rejected" as const, reason }),
        );
      const [introCard, outroCard] = await Promise.all([introCardPromise, outroCardPromise]);
      if (introCard.status === "rejected") {
        // Save the plan so a failed intro image can be retried by the worker.
        console.error("Initial intro image generation failed:", introCard.reason);
      }
      if (outroCard?.status === "rejected") {
        // Save the plan and successful artwork so either card can be retried.
        console.error("Initial outro image generation failed:", outroCard.reason);
      }
      const introUrl = introCard.status === "fulfilled" ? introCard.value : null;
      const outroUrl = outroCard.status === "fulfilled" ? outroCard.value : null;
      const { data: story, error } = await admin.from("micro_scene_stories").insert({
        room_id: roomId, movie_id: movieId, seed_text: storySeed, project_type: "friend_scene",
        created_by: auth.user.id,
        movie_analysis: analysis, epilogue: analysis.outro_moral,
        intro_image_url: introUrl, outro_image_url: outroUrl,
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
      const moderationResponse = await checkText(prompt);
      if (moderationResponse) return moderationResponse;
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
      const plot = typeof existing.seed_text === "string" ? existing.seed_text.trim() : "";
      let outroUrl = existing.outro_image_url || null;
      if (scene === totalScenes && !outroUrl) {
        if (!plot) return reply({ error: "The submitted plot is unavailable for the outro picture." }, 409);
        const plotModerationResponse = await checkText(plot);
        if (plotModerationResponse) return plotModerationResponse;
        try {
          outroUrl = await generateCard(falKey, roomId, movieId, "outro", outroImagePrompt(plot));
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
