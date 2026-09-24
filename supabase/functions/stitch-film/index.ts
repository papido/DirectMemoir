/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: stitch-film
// Asynchronously concatenates 10-second video clips, muxes the master soundtrack,
// and produces the final stitched MP4 in Cloudflare R2.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { getStitchDownloadUrl, deletePrefixFromR2AndSupabase, isR2PublicUrl } from "../_shared/r2Storage.ts";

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
    const modalFfmpegWebhook =
      Deno.env.get("MODAL_FFMPEG_STITCH_WEBHOOK_URL") ?? "";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const { roomId, videoClipUrls = [], masterAudioUrl } = body;

    if (!roomId || videoClipUrls.length === 0) {
      return new Response(
        JSON.stringify({ error: "roomId and videoClipUrls are required" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    console.log(
      `🎬 [stitch-film] Stitching ${videoClipUrls.length} video clips for room ${roomId}...`,
    );

    let finalMasterMp4Url = "";

    // 1. If Modal Serverless FFmpeg worker is configured, delegate cloud rendering
    if (modalFfmpegWebhook) {
      try {
        console.log(
          "⚡ Invoking Modal Serverless FFmpeg worker for video concatenation & muxing...",
        );
        const modalRes = await fetch(modalFfmpegWebhook, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            room_id: roomId,
            video_clip_urls: await Promise.all(videoClipUrls.map(getStitchDownloadUrl)),
            master_audio_url: masterAudioUrl,
            supabase_url: supabaseUrl,
            service_role_key: supabaseServiceKey,
            access_token: req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "",
          }),
        });

        if (modalRes.ok) {
          const modalData = await modalRes.json();
          if (modalData.success === true) {
            const candidate = modalData.master_video_url || modalData.output_url || "";
            if (isR2PublicUrl(candidate)) finalMasterMp4Url = candidate;
          }
        }
      } catch (err) {
        console.warn(
          "Modal FFmpeg worker error:",
          err,
        );
      }
    }

    // A failed stitch must not publish the first scene as a completed master.
    if (!finalMasterMp4Url) {
      throw new Error("The video stitch failed. Please try again.");
    }

    // 3. Fetch room metadata to determine lifecycle policy
    const { data: roomInfo } = await supabase
      .from("story_rooms")
      .select("project_type, audio_track_id")
      .eq("id", roomId)
      .maybeSingle();

    const isFriendsHighlights = roomInfo?.project_type === "friends_highlights";
    // Lifecycle policy:
    // - Micro-scene master cuts: permanent (expiresAt = null, never deleted after 30 days)
    // - Friends Highlights: deleted after 14 days
    const expiresAt = isFriendsHighlights
      ? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString()
      : null;

    const { error: updateError } = await supabase
      .from("story_rooms")
      .update({
        final_video_url: finalMasterMp4Url,
        master_video_url: finalMasterMp4Url,
        final_song_url: masterAudioUrl || null,
        video_expires_at: expiresAt,
        video_expired: false,
        status: "completed",
        final_stitch_at: new Date().toISOString(),
        active_claim_scene_index: null,
        active_claim_user_id: null,
        active_claim_username: null,
        active_claim_expires_at: null,
      })
      .eq("id", roomId);

    // 4. Delete temporary 10-second audio segments now that final master film is stitched
    try {
      const { data: roomData } = await supabase
        .from("story_rooms")
        .select("audio_track_id")
        .eq("id", roomId)
        .single();

      if (roomData?.audio_track_id) {
        const trackId = roomData.audio_track_id;
        console.log(
          `🧹 [stitch-film Cleanup] Deleting 10-second audio segments for track ${trackId}...`,
        );
        await supabase.from("audio_segments").delete().eq("track_id", trackId);

        const segmentFolder = `tracks/${trackId}/segments`;
        await deletePrefixFromR2AndSupabase({ prefix: segmentFolder, supabase });
      }
    } catch (cleanupErr) {
      console.warn("Audio segment cleanup warning in stitch-film:", cleanupErr);
    }

    console.log(
      `✅ [stitch-film] Room ${roomId} marked completed with master stitched MP4: ${finalMasterMp4Url}`,
    );

    return new Response(
      JSON.stringify({
        success: true,
        roomId,
        masterVideoUrl: finalMasterMp4Url,
        clipsStitched: videoClipUrls.length,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    console.error("stitch-film error:", err);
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
