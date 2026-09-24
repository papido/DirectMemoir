/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: cleanup-expired-videos
// Enforces lifecycle policies across Cloudflare R2 and Supabase Storage:
// 1. Friends Highlights master cut: deleted after 14 days.
// 2. Micro-Scene master cut: PERMANENT (never deleted after 30 days).
// 3. Scene 1, 2, 3: deleted 7 days after final stitch generated OR 3 days if abandoned.
// 4. Deletes objects from Cloudflare R2 and Supabase Storage.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import {
  deletePrefixFromR2AndSupabase,
  deleteSceneClips,
} from "../_shared/r2Storage.ts";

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
    const sevenDaysAgoIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const threeDaysAgoIso = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString();

    // RULE 1: Friends Highlights master cut deleted after 14 days
    const { data: expiredFriendsRooms } = await supabase
      .from("story_rooms")
      .select("id, title, video_expires_at")
      .eq("project_type", "friends_highlights")
      .eq("status", "completed")
      .lt("video_expires_at", nowIso);

    if (expiredFriendsRooms && expiredFriendsRooms.length > 0) {
      console.log(`Found ${expiredFriendsRooms.length} expired friends highlight rooms to purge.`);
      for (const room of expiredFriendsRooms) {
        const roomFolder = `rooms/${room.id}`;
        const count = await deletePrefixFromR2AndSupabase({ prefix: roomFolder, supabase });
        deletedPaths.push(`${roomFolder}/* (${count} files)`);

        await supabase
          .from("story_rooms")
          .update({
            video_expired: true,
            final_video_url: null,
            master_video_url: null,
          })
          .eq("id", room.id);
      }
    }

    // RULE 2: Delete scenes 1, 2, 3 after 7 days post-final-stitch
    const { data: postStitchRooms } = await supabase
      .from("story_rooms")
      .select("id, title, final_stitch_at, block_video_urls")
      .eq("status", "completed")
      .lt("final_stitch_at", sevenDaysAgoIso);

    if (postStitchRooms && postStitchRooms.length > 0) {
      for (const room of postStitchRooms) {
        const roomPrefix = `rooms/${room.id}`;
        await deleteSceneClips({ prefix: `${roomPrefix}/movies`, supabase });

        await supabase
          .from("story_rooms")
          .update({ block_video_urls: [] })
          .eq("id", room.id);

        await supabase
          .from("story_turns")
          .update({
            clip_video_url: null,
            shot_1_video_url: null,
            shot_2_video_url: null,
          })
          .eq("room_id", room.id);

        deletedPaths.push(`${roomPrefix} (7-day post-stitch scenes)`);
      }
    }

    // RULE 3: Delete scenes 1, 2, 3 after 3 days if next user doesn't render next scene
    const { data: abandonedRooms } = await supabase
      .from("story_rooms")
      .select("id, title, status, last_scene_rendered_at, created_at")
      .in("status", ["in_progress", "generating_media", "lobby"]);

    if (abandonedRooms && abandonedRooms.length > 0) {
      for (const room of abandonedRooms) {
        const lastActivity = room.last_scene_rendered_at || room.created_at;
        if (room.last_scene_rendered_at && lastActivity && new Date(lastActivity) < new Date(threeDaysAgoIso)) {
          const roomPrefix = `rooms/${room.id}`;
          await deleteSceneClips({ prefix: `${roomPrefix}/movies`, supabase });

          if (room.status === "lobby") {
            deletedPaths.push(`${roomPrefix} (previously abandoned scenes)`);
            continue;
          }

          await supabase
            .from("story_rooms")
            .update({
              block_video_urls: [],
              status: "lobby",
            })
            .eq("id", room.id);

          await supabase
            .from("story_turns")
            .update({
              clip_video_url: null,
              shot_1_video_url: null,
              shot_2_video_url: null,
            })
            .eq("room_id", room.id);

          deletedPaths.push(`${roomPrefix} (3-day abandoned scenes)`);
        }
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
