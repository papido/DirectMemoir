/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const uuid = (value: unknown): value is string => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const kinds = new Set(["story", "intro", "outro", "scene", "stitch"]);

export async function handleBackgroundJob(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db = createClient(url, key);
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return reply({ error: "Sign in to start a job" }, 401);
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) return reply({ error: "Your session expired. Sign in again." }, 401);
    const input = await req.json();
    let payload = input.payload;
    let kind = input.kind;
    let polledJob: any = null;
    if (input.jobId) {
      if (!uuid(input.jobId)) return reply({ error: "Invalid job" }, 400);
      const { data, error } = await db.from("background_jobs")
        .select("id,user_id,room_id,movie_id,kind,scene_index,status,message,result")
        .eq("id", input.jobId).eq("user_id", auth.user.id).maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "This job is no longer available" }, 404);
      polledJob = data;
      kind = data.kind;
    }
    if (input.retryJobId) {
      const { data: previous, error } = await db.from("background_jobs").select("*")
        .eq("id", input.retryJobId).eq("user_id", auth.user.id).eq("status", "failed").maybeSingle();
      if (error) throw error;
      if (!previous?.payload?.roomId) return reply({ error: "This job cannot be retried" }, 404);
      payload = previous.payload;
      kind = previous.kind;
    }
    if (!polledJob && (!kinds.has(kind) || !payload || typeof payload !== "object" || !uuid(input.requestId) ||
        !uuid(payload.roomId) || typeof payload.movieId !== "string" ||
        !/^(?:[0-9a-f-]{36}|movie_[0-9]+)$/.test(payload.movieId))) {
      return reply({ error: "Invalid background job" }, 400);
    }
    const { data: room, error: roomError } = await db.from("story_rooms")
      .select("id, created_by, is_solo").eq("id", polledJob?.room_id || payload.roomId).maybeSingle();
    if (roomError) throw roomError;
    if (!room) return reply({ error: "Crew not found" }, 404);
    if (room.created_by !== auth.user.id) {
      const { data: member, error } = await db.from("room_members").select("user_id")
        .eq("room_id", room.id).eq("user_id", auth.user.id).maybeSingle();
      if (error) throw error;
      if (!member) return reply({ error: "Crew membership required" }, 403);
    }
    const moderation = await db.rpc("get_moderation_access_for_user", {
      p_user_id: auth.user.id, p_room_id: room.id,
    });
    if (moderation.error) throw moderation.error;
    if (moderation.data !== true) return reply({ error: "This account or crew is restricted" }, 403);
    if (room.is_solo === true) {
      const { data: solo, error } = await db.from("solo_scenes").select("generation_request_id")
        .eq("id", room.id).eq("user_id", auth.user.id).maybeSingle();
      if (error) throw error;
      if (!solo || kind !== "scene" || solo.generation_request_id !== (polledJob?.id || input.requestId) ||
        (!polledJob && (payload.movieId !== room.id || payload.turnIndex !== 1))) {
        return reply({ error: "Solo projects can only render their saved single scene." }, 400);
      }
    }
    const sceneIndex = polledJob?.scene_index ?? (kind === "scene" ? Number(payload.turnIndex ?? payload.room?.target_scene_index) : 0);
    if (!Number.isInteger(sceneIndex) || sceneIndex < 0 || sceneIndex > 6 || (kind === "scene" && !sceneIndex)) {
      return reply({ error: "Invalid scene" }, 400);
    }
    let job = polledJob;
    if (!job) {
      payload = { ...payload, requestId: input.requestId, isFinal: kind === "stitch",
        exportClean: false, exportWatermarked: false };
      if (JSON.stringify(payload).length > 5_000_000) return reply({ error: "The job input is too large" }, 413);
      const { data: saved, error: saveError } = await db.rpc("enqueue_background_job", {
        p_id: input.requestId, p_user_id: auth.user.id, p_room_id: room.id,
        p_movie_id: payload.movieId, p_kind: kind, p_scene_index: sceneIndex, p_payload: payload,
      });
      if (saveError) return reply({ error: saveError.message }, 409);
      job = Array.isArray(saved) ? saved[0] : saved;
    }
    if (!job) throw new Error("Could not save background job");
    // The render can finish even if its worker stops before updating this
    // checkpoint. Recover only this owner's exact metered request, after all
    // membership/moderation checks; never submit another provider request.
    if (["queued", "running"].includes(job.status) && ["scene", "stitch"].includes(kind)) {
      const { data: generation, error: generationError } = await db.from("generation_jobs")
        .select("status,response").eq("id", job.id).eq("user_id", auth.user.id)
        .eq("room_id", room.id).maybeSingle();
      if (generationError) throw generationError;
      if (generation?.response && ["succeeded", "refunded"].includes(generation.status)) {
        const succeeded = generation.status === "succeeded";
        const now = new Date().toISOString();
        const { data: recovered, error: recoveryError } = await db.from("background_jobs")
          .update({ status: succeeded ? "succeeded" : "failed", result: generation.response,
            message: succeeded ? "Ready to view" : generation.response.error || "Generation failed",
            ...(succeeded ? { payload: {} } : {}), completed_at: now, updated_at: now })
          .eq("id", job.id).eq("user_id", auth.user.id).in("status", ["queued", "running"])
          .select("*").maybeSingle();
        if (recoveryError) throw recoveryError;
        // A concurrent deletion or moderation action takes precedence over a
        // saved result. Do not replay media from an outdated job snapshot.
        if (!recovered) return reply({ status: "in_progress", jobId: job.id }, 202);
        job = recovered;
      }
    }
    if (job.status === "succeeded") return reply({ ...job.result, jobId: job.id });
    if (job.status === "failed") return reply({ error: job.message, jobId: job.id,
      ...(job.result?.code ? { code: job.result.code } : {}) }, 409);
    if (job.status === "queued") {
      const workerUrl = Deno.env.get("MODAL_BACKGROUND_JOB_URL") ||
        "https://papido--cinerelay-ffmpeg-worker-webhook-background-job.modal.run";
      // Await Modal's durable spawn acknowledgement, not the actual generation.
      // The caller JWT is passed transiently to Modal; it is never stored in Postgres.
      const response = await fetch(workerUrl, {
        method: "POST", headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ job_id: job.id, supabase_url: url, service_role_key: key,
          access_token: token, runner_id: crypto.randomUUID(),
          internal_stitch_key: Deno.env.get("MODAL_STITCH_SHARED_SECRET") || Deno.env.get("R2_SECRET_ACCESS_KEY") || "" }),
      });
      const accepted = await response.json().catch(() => ({}));
      if (!response.ok || accepted.success !== true) throw new Error("Could not start the background worker");
    }
    return reply({ status: "in_progress", requestId: job.id, jobId: job.id }, 202);
  } catch (error) {
    console.error("Background job admission failed", error instanceof Error ? error.message : "unknown error");
    return reply({ error: "Could not confirm the background job. Please try again." }, 503);
  }
}

Deno.serve(handleBackgroundJob);
