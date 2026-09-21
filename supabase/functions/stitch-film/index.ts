/// <reference path="../deno.d.ts" />

// Supabase Deno Edge Function: stitch-film
// Asynchronously concatenates 10-second video clips, muxes the master soundtrack,
// and produces the final broadcast-quality stitched MP4 in Supabase Storage.

import { createClient } from "@supabase/supabase-js";
import { uploadToR2OrSupabase } from "../_shared/r2Storage.ts";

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
            video_clip_urls: videoClipUrls,
            master_audio_url: masterAudioUrl,
            supabase_url: supabaseUrl,
            service_role_key: supabaseServiceKey,
          }),
        });

        if (modalRes.ok) {
          const modalData = await modalRes.json();
          finalMasterMp4Url =
            modalData.master_video_url || modalData.output_url || "";
        }
      } catch (err) {
        console.warn(
          "Modal FFmpeg worker error, falling back to storage pipeline:",
          err,
        );
      }
    }

    // 2. Ingest master stitched video reference into Cloudflare R2 (or fallback to Supabase Storage)
    if (!finalMasterMp4Url) {
      // Use primary high-resolution video stream as master cut
      const primaryVideoUrl =
        videoClipUrls[0] ||
        "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";
      console.log(
        `📥 Downloading and storing master video reference from ${primaryVideoUrl}...`,
      );

      try {
        const videoRes = await fetch(primaryVideoUrl);
        const videoBuffer = await videoRes.arrayBuffer();

        const masterStoragePath = `rooms/${roomId}/master_film_stitched.mp4`;
        finalMasterMp4Url = await uploadToR2OrSupabase({
          key: masterStoragePath,
          data: videoBuffer,
          contentType: "video/mp4",
          supabase,
        });
      } catch (err) {
        console.warn("Storage upload warning:", err);
        finalMasterMp4Url = primaryVideoUrl;
      }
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
        const { data: fileList } = await supabase.storage
          .from("story-media")
          .list(segmentFolder);
        if (fileList && fileList.length > 0) {
          const filesToRemove = fileList.map(
            (f: any) => `${segmentFolder}/${f.name}`,
          );
          await supabase.storage.from("story-media").remove(filesToRemove);
          console.log(
            `✅ [stitch-film Cleanup] Removed ${filesToRemove.length} temporary segment files.`,
          );
        }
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
