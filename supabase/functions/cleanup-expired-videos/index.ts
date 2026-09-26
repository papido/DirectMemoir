/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: cleanup-expired-videos
// Enforces lifecycle policies across Cloudflare R2 and Supabase Storage:
// 1. Source scene clips in both modes: deleted 7 days after the latest generation.
// 2. Stitched master cuts in both modes have no scheduled expiration.
// 3. Deletes source clips from Cloudflare R2 and Supabase Storage.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { deleteSceneClips, isR2Configured } from "../_shared/r2Storage.ts";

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
    // Both modes use the same 7-day source-clip policy. Master URLs stay intact.
    const { data: expiredRooms, error: fetchError } = await supabase
      .from("story_rooms")
      .select(
        "id, project_type, last_scene_rendered_at, video_expires_at, final_video_url",
      )
      .in("project_type", ["micro_scene", "friends_highlights"])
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

        deletedPaths.push(`${roomPrefix} (7-day ${room.project_type} clips, ${count} files)`);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        purgedCount: deletedPaths.length,
        purgedPaths: deletedPaths,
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
