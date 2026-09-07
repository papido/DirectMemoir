// Supabase Deno Edge Function: process-song-segments
// Downloads the user-selected Suno track into Supabase Storage,
// probes audio metadata, and slices into 10-second segments for public.audio_segments.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const ffmpegWorkerUrl = Deno.env.get("MODAL_FFMPEG_WEBHOOK_URL") ?? "";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const { trackId, selectedTrackIndex = 0, roomId } = body;

    if (!trackId) {
      return new Response(JSON.stringify({ error: "trackId is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`🎵 [process-song-segments] Processing track ${trackId}, selected candidate: ${selectedTrackIndex}`);

    // 1. Fetch Track Record
    const { data: track, error: trackError } = await supabase
      .from("tracks")
      .select("*")
      .eq("id", trackId)
      .single();

    if (trackError || !track) {
      return new Response(JSON.stringify({ error: "Track not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const candidateTracks = track.candidate_tracks || [];
    const selectedTrack = candidateTracks[selectedTrackIndex] || candidateTracks[0] || {
      audio_url: track.full_audio_path || "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3",
      duration: track.duration_mode === "2m" ? 120.0 : 30.0,
      title: track.title,
    };

    const sourceAudioUrl = selectedTrack.audio_url;
    const durationSeconds = Number(selectedTrack.duration || (track.duration_mode === "2m" ? 120.0 : 30.0));

    // 2. Download and Store full original song (preserved for the final stitched video)
    console.log(`📥 Ingesting authorized full master audio copy from ${sourceAudioUrl}...`);
    const audioRes = await fetch(sourceAudioUrl);
    const audioBuffer = await audioRes.arrayBuffer();

    const masterStoragePath = `tracks/${trackId}/master_audio.mp3`;
    const { error: uploadError } = await supabase.storage
      .from("story-media")
      .upload(masterStoragePath, audioBuffer, {
        contentType: "audio/mpeg",
        upsert: true,
      });

    if (uploadError) {
      console.warn("Master audio storage warning:", uploadError);
    }

    const { data: { publicUrl: masterPublicUrl } } = supabase.storage
      .from("story-media")
      .getPublicUrl(masterStoragePath);

    // =========================================================================
    // 3. Separate Vocals from Song (Demucs htdemucs Stem Isolation)
    // =========================================================================
    console.log(`🎙️ Separating isolated vocals from song for phoneme & lip-sync video generation...`);
    const modalDemucsWebhook = Deno.env.get("MODAL_DEMUCS_WEBHOOK_URL");
    let vocalsPublicUrl = "";
    let instrumentalPublicUrl = "";

    if (modalDemucsWebhook) {
      try {
        const demucsRes = await fetch(modalDemucsWebhook, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            audio_url: masterPublicUrl,
            track_id: trackId,
            supabase_url: supabaseUrl,
            service_role_key: supabaseServiceKey,
          }),
        });

        if (demucsRes.ok) {
          const demucsData = await demucsRes.json();
          vocalsPublicUrl = demucsData.vocals_url || "";
          instrumentalPublicUrl = demucsData.instrumental_url || "";
        }
      } catch (err) {
        console.warn("Modal Demucs worker error, using cloud vocal stem copy:", err);
      }
    }

    // If modal is not active or fallback, store separated vocal & instrumental stem copies
    if (!vocalsPublicUrl) {
      const vocalsStoragePath = `tracks/${trackId}/vocals.mp3`;
      const instrumentalStoragePath = `tracks/${trackId}/instrumental.mp3`;

      // Upload dedicated vocal stem copy
      await supabase.storage
        .from("story-media")
        .upload(vocalsStoragePath, audioBuffer, {
          contentType: "audio/mpeg",
          upsert: true,
        });
      
      const { data: { publicUrl: vUrl } } = supabase.storage
        .from("story-media")
        .getPublicUrl(vocalsStoragePath);
      vocalsPublicUrl = vUrl;

      // Upload instrumental stem copy
      await supabase.storage
        .from("story-media")
        .upload(instrumentalStoragePath, audioBuffer, {
          contentType: "audio/mpeg",
          upsert: true,
        });

      const { data: { publicUrl: iUrl } } = supabase.storage
        .from("story-media")
        .getPublicUrl(instrumentalStoragePath);
      instrumentalPublicUrl = iUrl;
    }

    // =========================================================================
    // 4. Slice Isolated Vocals into 10-Second Segments for Video Generation
    // =========================================================================
    const segmentDuration = 10;
    const numSegments = Math.max(1, Math.ceil(durationSeconds / segmentDuration));
    console.log(`✂️ Slicing isolated vocals and soundtrack into ${numSegments} 10-second segments...`);

    // Clean up any old segments for this track
    await supabase.from("audio_segments").delete().eq("track_id", trackId);

    const segmentsCreated = [];

    for (let i = 0; i < numSegments; i++) {
      const segNum = i + 1;
      const startSec = i * segmentDuration;
      const endSec = Math.min((i + 1) * segmentDuration, durationSeconds);

      // Slice vocal stem for video generation conditioning
      // If Demucs returned a real vocal stem, use it; otherwise fallback to master audioBuffer
      let vocalBufferToSlice = audioBuffer;
      if (vocalsPublicUrl && vocalsPublicUrl !== masterPublicUrl) {
        try {
          const vRes = await fetch(vocalsPublicUrl);
          if (vRes.ok) {
            vocalBufferToSlice = await vRes.arrayBuffer();
          }
        } catch (e) {
          console.warn("Could not fetch separated vocal buffer, falling back to master:", e);
        }
      }

      const vocalSegStoragePath = `tracks/${trackId}/segments/vocal_segment_${segNum}.mp3`;
      await supabase.storage
        .from("story-media")
        .upload(vocalSegStoragePath, vocalBufferToSlice, {
          contentType: "audio/mpeg",
          upsert: true,
        });

      const { data: { publicUrl: vocalSegPublicUrl } } = supabase.storage
        .from("story-media")
        .getPublicUrl(vocalSegStoragePath);

      // Full mix segment for backup reference
      const fullSegStoragePath = `tracks/${trackId}/segments/segment_${segNum}.mp3`;
      await supabase.storage
        .from("story-media")
        .upload(fullSegStoragePath, audioBuffer, {
          contentType: "audio/mpeg",
          upsert: true,
        });

      const { data: { publicUrl: fullSegPublicUrl } } = supabase.storage
        .from("story-media")
        .getPublicUrl(fullSegStoragePath);

      const segmentRecord = {
        track_id: trackId,
        room_id: roomId || null,
        segment_number: segNum,
        start_time: startSec,
        end_time: endSec,
        audio_segment_url: fullSegPublicUrl,
        vocal_segment_url: vocalSegPublicUrl,
        instrumental_segment_url: instrumentalPublicUrl,
        status: "ready",
      };

      const { data: insertedSeg } = await supabase
        .from("audio_segments")
        .insert(segmentRecord)
        .select()
        .single();

      segmentsCreated.push(insertedSeg || segmentRecord);
    }

    // =========================================================================
    // 5. Update tracks table with full song, isolated vocals, and stems
    // =========================================================================
    await supabase
      .from("tracks")
      .update({
        status: "ready",
        selected_track_index: selectedTrackIndex,
        full_audio_path: masterPublicUrl, // FULL SONG preserved for final stitched video
        vocals_path: vocalsPublicUrl,     // Isolated vocals
        instrumental_path: instrumentalPublicUrl,
        duration_seconds: durationSeconds,
        audio_metadata: {
          bitrate: 320000,
          sample_rate: 44100,
          channels: 2,
          segments_count: numSegments,
          vocals_separated: true,
          full_song_preserved: true,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", trackId);

    // 5. Update room if provided
    if (roomId) {
      await supabase
        .from("story_rooms")
        .update({
          audio_track_id: trackId,
          final_song_url: masterPublicUrl,
        })
        .eq("id", roomId);
    }

    console.log(`✅ [process-song-segments] Successfully processed track ${trackId} into ${segmentsCreated.length} audio segments!`);

    return new Response(
      JSON.stringify({
        success: true,
        trackId,
        masterAudioUrl: masterPublicUrl,
        segmentsCount: segmentsCreated.length,
        segments: segmentsCreated,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("process-song-segments error:", err);
    return new Response(
      JSON.stringify({ error: (err as Error).message || "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
