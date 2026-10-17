/// <reference path="../deno.d.ts" />

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { deleteShortMovieMedia } from "../_shared/r2Storage.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const movieIdPattern = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|movie_[a-zA-Z0-9_-]{1,80})$/i;

function response(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function objectKeyFromVideoUrl(value: unknown): string | null {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return null;
  try {
    const pathname = decodeURIComponent(new URL(value).pathname).replace(/^\/+/, "");
    const storageMarker = "storage/v1/object/public/story-media/";
    const markerIndex = pathname.indexOf(storageMarker);
    return markerIndex >= 0
      ? pathname.slice(markerIndex + storageMarker.length)
      : pathname.startsWith("rooms/")
        ? pathname
        : null;
  } catch {
    return null;
  }
}

function isMovieMediaKey(key: string | null, roomId: string, movieId: string) {
  if (!key) return false;
  if (key.startsWith(`rooms/${roomId}/movies/${movieId}/`)) return true;
  if (movieId !== roomId || !key.startsWith(`rooms/${roomId}/`)) return false;
  const filename = key.slice(`rooms/${roomId}/`.length);
  return !filename.includes("/") &&
    /^(?:scene_\d+_[^/]+|master_film[^/]*|watermarked_\d+)\.mp4$/i.test(filename);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response(405, { error: "Method not allowed" });

  let stage = "authorization";
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return response(401, { error: "Authentication required" });

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !serviceKey) {
      throw new Error("Supabase service configuration is missing.");
    }
    const supabase = createClient(supabaseUrl, serviceKey);
    const { data: authData, error: authError } = await supabase.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return response(401, { error: "Session expired. Sign in again." });

    const body = await req.json().catch(() => null);
    const roomId = body?.roomId;
    const movieId = body?.movieId;
    if (
      typeof roomId !== "string" || !uuidPattern.test(roomId) ||
      typeof movieId !== "string" || !movieIdPattern.test(movieId)
    ) {
      return response(400, { error: "Invalid room or movie id." });
    }

    stage = "loading crew room";
    const { data: room, error: roomError } = await supabase
      .from("story_rooms")
      .select("id, created_by, final_video_url, master_video_url, master_watermarked_url, block_video_urls, final_stitch_at, last_scene_rendered_at, video_expires_at, video_expired")
      .eq("id", roomId)
      .maybeSingle();
    if (roomError) throw roomError;
    if (!room) return response(404, { error: "Crew room not found." });

    if (room.created_by !== user.id) {
      const { data: member, error: memberError } = await supabase
        .from("room_members")
        .select("user_id")
        .eq("room_id", roomId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (memberError) throw memberError;
      if (!member) return response(403, { error: "You are not a member of this crew room." });
    }

    stage = "loading movie references";
    const { data: pendingJobs, error: pendingError } = await supabase.from("background_jobs")
      .select("id").eq("room_id", roomId).eq("movie_id", movieId).in("status", ["queued", "running"]).limit(1);
    if (pendingError) throw pendingError;
    if (pendingJobs?.length) return response(409, { error: "Wait for this movie's background processing to finish before deleting it." });
    const { data: turns, error: turnsError } = await supabase
      .from("story_turns")
      .select("id, clip_video_url, shot_1_video_url, shot_2_video_url, watermarked_clip_url")
      .eq("room_id", roomId);
    if (turnsError) throw turnsError;

    const legacyKeys = new Set<string>();
    if (movieId === roomId) {
      const roomUrls = [
        room.final_video_url,
        room.master_video_url,
        room.master_watermarked_url,
        ...(Array.isArray(room.block_video_urls) ? room.block_video_urls : []),
      ];
      const turnUrls = (turns || []).flatMap((turn: any) => [
        turn.clip_video_url,
        turn.shot_1_video_url,
        turn.shot_2_video_url,
        turn.watermarked_clip_url,
      ]);
      for (const url of [...roomUrls, ...turnUrls]) {
        const key = objectKeyFromVideoUrl(url);
        if (key && isMovieMediaKey(key, roomId, movieId) &&
          !key.startsWith(`rooms/${roomId}/movies/${movieId}/`)) {
          legacyKeys.add(key);
        }
      }
    }

    stage = "deleting stored videos";
    const deletion = await deleteShortMovieMedia({
      roomId,
      movieId,
      legacyKeys: Array.from(legacyKeys),
      supabase,
    });

    stage = "clearing scene references";
    let clearedTurnCount = 0;
    for (const turn of turns || []) {
      const updates: Record<string, null> = {};
      for (const field of [
        "clip_video_url",
        "shot_1_video_url",
        "shot_2_video_url",
        "watermarked_clip_url",
      ]) {
        if (isMovieMediaKey(objectKeyFromVideoUrl((turn as any)[field]), roomId, movieId)) {
          updates[field] = null;
        }
      }
      if (Object.keys(updates).length) {
        const { error } = await supabase.from("story_turns").update({
          ...updates,
          generated_at: null,
        }).eq("id", turn.id);
        if (error) throw error;
        clearedTurnCount += 1;
      }
    }

    const roomUpdates: Record<string, unknown> = {};
    if (movieId === roomId) {
      roomUpdates.active_claim_scene_index = null;
      roomUpdates.active_claim_user_id = null;
      roomUpdates.active_claim_username = null;
      roomUpdates.active_claim_expires_at = null;
    }
    for (const field of ["final_video_url", "master_video_url", "master_watermarked_url"]) {
      if (isMovieMediaKey(objectKeyFromVideoUrl(room[field]), roomId, movieId)) {
        roomUpdates[field] = null;
      }
    }

    const roomBlocks = Array.isArray(room.block_video_urls) ? room.block_video_urls : [];
    const cleanedBlocks = roomBlocks.map((url: unknown) =>
      isMovieMediaKey(objectKeyFromVideoUrl(url), roomId, movieId) ? "" : url,
    );
    const clearedRoomBlocks = cleanedBlocks.some((url: unknown, index: number) => url !== roomBlocks[index]);
    if (clearedRoomBlocks) {
      roomUpdates.block_video_urls = cleanedBlocks.some(Boolean) ? cleanedBlocks : [];
    }

    const clearedMaster = [
      "final_video_url",
      "master_video_url",
      "master_watermarked_url",
    ].some((field) => Object.hasOwn(roomUpdates, field));
    if (clearedMaster) {
      roomUpdates.final_stitch_at = null;
      roomUpdates.video_expires_at = null;
      roomUpdates.video_expired = false;
    }
    if (clearedRoomBlocks || clearedTurnCount > 0) {
      roomUpdates.last_scene_rendered_at = null;
    }

    stage = "clearing room references";
    if (Object.keys(roomUpdates).length) {
      const { error } = await supabase.from("story_rooms").update(roomUpdates).eq("id", roomId);
      if (error) throw error;
    }

    const { error: usageError } = await supabase.from("movie_stitch_usage")
      .delete().eq("room_id", roomId).eq("movie_id", movieId);
    if (usageError) throw usageError;

    const { error: storyError } = await supabase.from("micro_scene_stories")
      .delete().eq("room_id", roomId).eq("movie_id", movieId);
    if (storyError) throw storyError;
    const { error: jobDeleteError } = await supabase.from("background_jobs").delete()
      .eq("room_id", roomId).eq("movie_id", movieId);
    if (jobDeleteError) throw jobDeleteError;

    return response(200, {
      success: true,
      ...deletion,
      clearedTurnCount,
      clearedRoomReferences: Object.keys(roomUpdates).length,
    });
  } catch (error) {
    console.error(`delete-short-movie failed while ${stage}:`, error);
    const details = error instanceof Error ? error.message : String(error);
    return response(500, {
      error: `Could not finish ${stage}: ${details || "Unknown error"}`,
    });
  }
});
