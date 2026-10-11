/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: cleanup-expired-videos
// Enforces lifecycle policies across Cloudflare R2 and Supabase Storage:
// 1. Source scene clips in both modes: deleted 7 days after the latest generation.
// 2. Stitched master cuts expire 90 days after stitching.
// 3. Deletes expired media from Cloudflare R2 and Supabase Storage.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { cleanupStoryImages } from "../_shared/storyImageRetention.ts";
import {
  deleteExpiredMasterCuts,
  deleteFromR2AndSupabase,
  deleteSceneClips,
  isR2Configured,
} from "../_shared/r2Storage.ts";

const MASTER_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

function masterKeyFromUrl(value: unknown, roomId: string): string | null {
  if (typeof value !== "string" || !/^https?:\/\//.test(value)) return null;
  try {
    const pathname = decodeURIComponent(new URL(value).pathname);
    const match = pathname.match(/(?:^|\/)(rooms\/[^/]+\/(?:movies\/[^/]+\/)?master_film_[^/]+\.mp4)$/);
    return match?.[1]?.startsWith(`rooms/${roomId}/`) ? match[1] : null;
  } catch {
    return null;
  }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const cronToken = Deno.env.get("R2_CLEANUP_CRON_TOKEN") || "";
  const authorizedService = Boolean(
    serviceKey && req.headers.get("Authorization") === `Bearer ${serviceKey}`,
  );
  const authorizedCron = Boolean(
    cronToken && req.headers.get("x-cleanup-token") === cronToken,
  );
  if (!serviceKey || (!authorizedService && !authorizedCron)) {
    return new Response("Unauthorized", { status: 401, headers: corsHeaders });
  }

  try {
    if (!isR2Configured()) {
      throw new Error("R2 credentials are required for video cleanup.");
    }
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    console.log(
      "🧹 [cleanup-expired-videos] Running video lifecycle cleanup (R2 + Supabase Storage)...",
    );

    const deletedPaths: string[] = [];

    // Query room metadata before deleting objects. The database cron may have
    // already cleared URLs, so dates and room type are the source of truth.
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const deletedStoryImageCount = await cleanupStoryImages(supabase, now);
    // Both modes use the same 7-day source-clip policy.
    const { data: expiredRooms, error: fetchError } = await supabase
      .from("story_rooms")
      .select(
        "id, project_type, last_scene_rendered_at, video_expires_at, final_video_url",
      )
      .in("project_type", ["micro_scene", "friend_scene", "friends_highlights"])
      .not("video_expires_at", "is", null)
      .not("last_scene_rendered_at", "is", null)
      .lte("video_expires_at", nowIso);
    if (fetchError) throw fetchError;

    if (expiredRooms && expiredRooms.length > 0) {
      for (const room of expiredRooms) {
        const roomPrefix = `rooms/${room.id}`;
        const count = await deleteSceneClips({ prefix: `${roomPrefix}/movies`, supabase });

        const { error: roomError } = await supabase
          .from("story_rooms")
          .update({
            block_video_urls: [],
            final_video_url: /\/scene_\d+_[^/]+\.mp4(?:\?|$)/.test(room.final_video_url || "")
              ? null
              : room.final_video_url,
            last_scene_rendered_at: null,
          })
          .eq("id", room.id);
        if (roomError) throw roomError;

        const { error: turnsError } = await supabase
          .from("story_turns")
          .update({
            clip_video_url: null,
            shot_1_video_url: null,
            shot_2_video_url: null,
          })
          .eq("room_id", room.id);
        if (turnsError) throw turnsError;

        const { error: storiesError } = await supabase.from("micro_scene_stories")
          .update({ scene_clips: {} }).eq("room_id", room.id);
        if (storiesError) throw storiesError;

        deletedPaths.push(`${roomPrefix} (7-day ${room.project_type} clips, ${count} files)`);
      }
    }

    const masterCutoff = new Date(now - MASTER_LIFETIME_MS);
    const { data: undatedMasters, error: undatedError } = await supabase
      .from("story_rooms")
      .select("id, master_video_url")
      .in("project_type", ["micro_scene", "friend_scene", "friends_highlights"])
      .is("final_stitch_at", null)
      .not("master_video_url", "is", null);
    if (undatedError) throw undatedError;
    const protectedKeys = new Set<string>();
    for (const room of undatedMasters || []) {
      const key = masterKeyFromUrl(room.master_video_url, room.id);
      if (!key) continue;
      protectedKeys.add(key);
      const { error } = await supabase.from("story_rooms")
        .update({ final_stitch_at: new Date(now).toISOString() })
        .eq("id", room.id)
        .is("final_stitch_at", null);
      if (error) throw error;
    }

    const { data: expiredMasters, error: masterFetchError } = await supabase
      .from("story_rooms")
      .select("id, final_video_url, master_video_url, master_watermarked_url")
      .in("project_type", ["micro_scene", "friend_scene", "friends_highlights"])
      .not("final_stitch_at", "is", null)
      .lte("final_stitch_at", masterCutoff.toISOString());
    if (masterFetchError) throw masterFetchError;

    // R2 object dates cover additional short movies whose metadata lives on
    // the user's device rather than in story_rooms.
    const deletedMasterCount = await deleteExpiredMasterCuts(masterCutoff, protectedKeys);
    for (const room of expiredMasters || []) {
      const keys = new Set(
        [room.final_video_url, room.master_video_url, room.master_watermarked_url]
          .map((url) => masterKeyFromUrl(url, room.id))
          .filter((key): key is string => Boolean(key)),
      );
      for (const key of keys) {
        if (!await deleteFromR2AndSupabase({ key, supabase })) {
          throw new Error(`Could not delete expired master ${key}`);
        }
      }
      const { error: clearError } = await supabase
        .from("story_rooms")
        .update({
          final_video_url: masterKeyFromUrl(room.final_video_url, room.id)
            ? null : room.final_video_url,
          master_video_url: null,
          master_watermarked_url: null,
          final_stitch_at: null,
        })
        .eq("id", room.id);
      if (clearError) throw clearError;
      deletedPaths.push(`rooms/${room.id} (90-day master)`);
    }

    return new Response(
      JSON.stringify({
        success: true,
        purgedCount: deletedPaths.length,
        purgedPaths: deletedPaths,
        deletedMasterCount,
        deletedStoryImageCount,
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    console.error("cleanup-expired-videos error:", err);
    return new Response(
      JSON.stringify({
        error: (err as Error).message || "Internal server error",
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
