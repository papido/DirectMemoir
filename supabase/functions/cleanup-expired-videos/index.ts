/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: cleanup-expired-videos
// Enforces lifecycle policies across Cloudflare R2 and Supabase Storage:
// 1. Friends Highlights master cut: deleted after 14 days.
// 2. Micro-Scene master cut: PERMANENT (never deleted after 30 days).
// 3. Scene 1, 2, 3: deleted 7 days after final stitch generated OR 3 days if abandoned.
// 4. Deletes objects from Cloudflare R2 and Supabase Storage.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import {
  deleteFromR2AndSupabase,
  deletePrefixFromR2AndSupabase,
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

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    console.log(
      "🧹 [cleanup-expired-videos] Running video lifecycle cleanup (R2 + Supabase Storage)...",
    );

    const deletedPaths: string[] = [];

    // 1. Invoke database RPC cleanup function (purges DB records and Supabase storage.objects)
    const { data: dbPurged, error: dbError } = await supabase.rpc(
      "cleanup_expired_videos",
    );

    if (!dbError && Array.isArray(dbPurged) && dbPurged.length > 0) {
      console.log(`📋 Database cleanup purged ${dbPurged.length} records. Syncing with Cloudflare R2...`);
      for (const item of dbPurged) {
        const storagePath = item.purged_storage_path;
        if (storagePath) {
          await deleteFromR2AndSupabase({ key: storagePath, supabase });
          deletedPaths.push(storagePath);
        }
      }
    } else if (dbError) {
      console.warn(
        "RPC cleanup_expired_videos warning, running direct edge function cleanup:",
        dbError,
      );
    }

    // 2. Direct fallback cleanup to ensure R2 and storage are fully synchronized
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
      .eq("video_expired", false)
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
      .not("final_stitch_at", "is", null)
      .lt("final_stitch_at", sevenDaysAgoIso);

    if (postStitchRooms && postStitchRooms.length > 0) {
      for (const room of postStitchRooms) {
        const hasBlocks = Array.isArray(room.block_video_urls) && room.block_video_urls.length > 0;
        if (hasBlocks) {
          const roomPrefix = `rooms/${room.id}`;
          // Delete scene files from R2
          await deletePrefixFromR2AndSupabase({ prefix: `${roomPrefix}/movies`, supabase });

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
    }

    // RULE 3: Delete scenes 1, 2, 3 after 3 days if next user doesn't render next scene
    const { data: abandonedRooms } = await supabase
      .from("story_rooms")
      .select("id, title, last_scene_rendered_at, created_at")
      .in("status", ["in_progress", "generating_media"]);

    if (abandonedRooms && abandonedRooms.length > 0) {
      for (const room of abandonedRooms) {
        const lastActivity = room.last_scene_rendered_at || room.created_at;
        if (lastActivity && new Date(lastActivity) < new Date(threeDaysAgoIso)) {
          const roomPrefix = `rooms/${room.id}`;
          await deletePrefixFromR2AndSupabase({ prefix: `${roomPrefix}/movies`, supabase });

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
