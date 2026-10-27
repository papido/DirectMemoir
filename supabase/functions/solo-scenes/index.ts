/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { moderateText } from "../_shared/textModeration.ts";
import {
  soloSceneRenderInput,
  type SavedSoloScene,
} from "../_shared/soloScene.ts";
import { deleteReportedItemObject } from "../_shared/r2Storage.ts";

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const styles = new Set(["Cinematic", "Natural", "Dreamy", "Animation"]);
const languages = new Set([
  "Arabic",
  "Chinese",
  "English",
  "French",
  "German",
  "Italian",
  "Japanese",
  "Korean",
  "Portuguese",
  "Russian",
  "Spanish",
]);

export async function handleSoloScenes(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to direct a scene" }, 401);
    const { data: actor, error: authError } = await db.auth.getUser(token);
    if (authError || !actor.user)
      return reply({ error: "Your session expired. Sign in again." }, 401);
    const userId = actor.user.id;
    const scoped = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") || "", {
      global: { headers: { Authorization: authorization } },
    });
    const input = await req.json();
    const allowed = await db.rpc("get_moderation_access_for_user", {
      p_user_id: userId,
      p_room_id: null,
    });
    if (allowed.error) throw allowed.error;
    if (allowed.data !== true)
      return reply(
        { error: "Scene generation is unavailable for this account." },
        403,
      );

    const dispatch = async (scene: SavedSoloScene) => {
      const response = await fetch(`${url}/functions/v1/background-jobs`, {
        method: "POST",
        headers: {
          Authorization: authorization,
          apikey: Deno.env.get("SUPABASE_ANON_KEY") || "",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requestId: scene.generation_request_id,
          kind: "scene",
          payload: soloSceneRenderInput(scene),
        }),
        signal: AbortSignal.timeout(35_000),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result.error ||
            "Could not confirm rendering. Open Solo to resume this scene.",
        );
      return result;
    };

    if (input.action === "create") {
      const dialogueLanguage = input.dialogueLanguage ?? "English";
      if (
        !uuid(input.sceneId) ||
        typeof input.title !== "string" ||
        !input.title.trim() ||
        input.title.trim().length > 80 ||
        typeof input.prompt !== "string" ||
        input.prompt.trim().length < 10 ||
        input.prompt.trim().length > 1000 ||
        !styles.has(input.style) ||
        !languages.has(dialogueLanguage)
      ) {
        return reply(
          {
            error:
              "Add a title, a scene direction of 10–1000 characters, and a valid mood.",
          },
          400,
        );
      }
      const moderation = await moderateText(
        `${input.title}\n${input.prompt}`,
        Deno.env.get("OPENAI_API_KEY") || "",
      );
      if (!moderation.passed)
        return reply(
          { error: moderation.reason },
          moderation.unavailable ? 503 : 422,
        );
      const { data, error } = await db.rpc("create_solo_scene", {
        p_id: input.sceneId,
        p_user_id: userId,
        p_title: input.title.trim(),
        p_prompt: input.prompt.trim(),
        p_style: input.style,
        p_dialogue_language: dialogueLanguage,
      });
      if (error) throw error;
      return reply({ scene: Array.isArray(data) ? data[0] : data });
    }

    if (input.action === "generate") {
      if (
        !uuid(input.sceneId) ||
        (input.picturePath != null && typeof input.picturePath !== "string")
      ) {
        return reply({ error: "Invalid scene or picture" }, 400);
      }
      const { data, error } = await db.rpc("prepare_solo_scene_render", {
        p_id: input.sceneId,
        p_user_id: userId,
        p_picture_path: input.picturePath || null,
      });
      if (error) throw error;
      const scene = (Array.isArray(data) ? data[0] : data) as SavedSoloScene;
      if (!scene?.id || !scene.generation_request_id)
        throw new Error("Could not prepare this scene for rendering.");
      const result = await dispatch(scene);
      return reply({ ...result, sceneId: scene.id });
    }

    if (input.action === "delete") {
      if (!uuid(input.sceneId)) return reply({ error: "Invalid scene" }, 400);
      const { data: scene, error: sceneError } = await db
        .from("solo_scenes")
        .select("id,user_id,picture_path")
        .eq("id", input.sceneId)
        .eq("user_id", userId)
        .maybeSingle();
      if (sceneError) throw sceneError;
      if (!scene) return reply({ deleted: true });
      const { data: story, error: storyError } = await db
        .from("micro_scene_stories")
        .select("scene_clips")
        .eq("room_id", scene.id)
        .eq("movie_id", scene.id)
        .maybeSingle();
      if (storyError) throw storyError;
      const videoUrl = story?.scene_clips?.["1"]?.clip_video_url;
      if (typeof videoUrl !== "string" || !videoUrl)
        return reply(
          { error: "Only completed scenes can be deleted here." },
          409,
        );

      const { error: deleteError } = await db
        .from("story_rooms")
        .delete()
        .eq("id", scene.id)
        .eq("created_by", userId)
        .eq("is_solo", true);
      if (deleteError) throw deleteError;

      // The database cascade removes the Solo scene and its feed records. Clean
      // up separately stored assets after that succeeds; shared demo media is
      // never removed.
      try {
        if (!videoUrl.endsWith("/defaults/sample_scene.mp4"))
          await deleteReportedItemObject(videoUrl, db);
        if (scene.picture_path) {
          const { error } = await db.storage
            .from("personal-scene-pictures")
            .remove([scene.picture_path]);
          if (error) throw error;
        }
      } catch (cleanupError) {
        console.error("Solo scene media cleanup failed", cleanupError);
      }
      return reply({ deleted: true });
    }

    if (input.action === "list") {
      const { data: saved, error } = await scoped
        .from("solo_scenes")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      const scenes = (saved || []) as SavedSoloScene[];
      if (!scenes.length) return reply({ scenes: [] });
      const ids = scenes.map((scene) => scene.id);
      const jobs = scenes
        .map((scene) => scene.generation_request_id)
        .filter(Boolean);
      const [stories, background, generations] = await Promise.all([
        db
          .from("micro_scene_stories")
          .select("room_id,movie_id,scene_clips")
          .in("room_id", ids),
        jobs.length
          ? db
              .from("background_jobs")
              .select("id,status,message")
              .in("id", jobs)
              .eq("user_id", userId)
          : { data: [], error: null },
        jobs.length
          ? db
              .from("generation_jobs")
              .select("id,status,response")
              .in("id", jobs)
              .eq("user_id", userId)
          : { data: [], error: null },
      ]);
      if (stories.error || background.error || generations.error)
        throw stories.error || background.error || generations.error;
      const result = [];
      const recovery: SavedSoloScene[] = [];
      for (const scene of scenes) {
        const story = stories.data?.find(
          (item: any) =>
            item.room_id === scene.id && item.movie_id === scene.id,
        );
        const clip = story?.scene_clips?.["1"];
        const generatedAt =
          typeof clip?.generated_at === "string"
            ? Date.parse(clip.generated_at)
            : NaN;
        const videoExpiresAt = Number.isFinite(generatedAt)
          ? new Date(generatedAt + 7 * 86400000).toISOString()
          : null;
        const job = background.data?.find(
          (item: any) => item.id === scene.generation_request_id,
        );
        const generation = generations.data?.find(
          (item: any) => item.id === scene.generation_request_id,
        );
        const expired =
          (videoExpiresAt !== null &&
            Date.parse(videoExpiresAt) <= Date.now()) ||
          (!clip?.clip_video_url && generation?.status === "succeeded");
        const videoUrl =
          !expired && typeof clip?.clip_video_url === "string"
            ? clip.clip_video_url
            : null;
        const failed =
          job?.status === "failed" || generation?.status === "refunded";
        const status = videoUrl
          ? "ready"
          : expired
            ? "expired"
            : failed
              ? "failed"
              : job?.status === "running" || generation?.status === "reserved"
                ? "generating"
                : scene.generation_request_id
                  ? "queued"
                  : "draft";
        // Recover an acknowledged user submission if the app lost admission's
        // response or the queued worker acknowledgement, using its original ID.
        if (status === "queued" && recovery.length < 3) recovery.push(scene);
        result.push({
          id: scene.id,
          userId: scene.user_id,
          title: scene.title,
          prompt: scene.prompt,
          style: scene.style,
          dialogueLanguage: scene.dialogue_language,
          createdAt: scene.created_at,
          videoUrl,
          videoExpiresAt,
          status,
          error: failed
            ? generation?.response?.error ||
              job?.message ||
              "Scene generation failed."
            : undefined,
        });
      }
      if (recovery.length) {
        const work = Promise.allSettled(recovery.map(dispatch));
        const runtime = (
          globalThis as typeof globalThis & {
            EdgeRuntime?: { waitUntil: (work: Promise<unknown>) => void };
          }
        ).EdgeRuntime;
        if (runtime?.waitUntil) runtime.waitUntil(work);
        else await work;
      }
      return reply({ scenes: result });
    }
    return reply({ error: "Unknown Solo action" }, 400);
  } catch (error) {
    console.error(
      "Solo scene request failed",
      error instanceof Error ? error.message : "unknown error",
    );
    return reply(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not process this scene. Please try again.",
      },
      503,
    );
  }
}

Deno.serve(handleSoloScenes);
