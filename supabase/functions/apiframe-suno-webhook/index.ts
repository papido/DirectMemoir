// Supabase Deno Edge Function: apiframe-suno-webhook
// Receives asynchronous song generation callbacks from Apiframe Suno API,
// extracts multiple candidate tracks (from payload.songs), saves metadata,
// and prompts user track selection.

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
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const payload = await req.json().catch(() => ({}));
    console.log("📥 [Apiframe Webhook] Received payload:", JSON.stringify(payload));

    // Support Apiframe callback formats:
    // { task_id: '...', status: 'finished'|'completed'|'success', songs: [ { song_id, audio_url, image_url, title, duration }, ... ] }
    // Also support fallback data/tracks wrapper formats.
    const taskId = payload.task_id || payload.id || payload.taskId;
    const rawStatus = (payload.status || payload.state || "").toLowerCase();
    const isSuccess = rawStatus === "finished" || rawStatus === "completed" || rawStatus === "success" || rawStatus === "done";
    const trackId = payload.trackId || payload.track_id || payload.custom_id;

    if (!taskId && !trackId) {
      return new Response(JSON.stringify({ error: "Missing taskId or trackId in webhook" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 1. Locate track in public.tracks
    let query = supabase.from("tracks").select("*");
    if (trackId) {
      query = query.eq("id", trackId);
    } else {
      query = query.eq("task_id", taskId);
    }
    const { data: track, error: trackError } = await query.single();

    if (trackError || !track) {
      console.warn(`Track not found for taskId: ${taskId}, trackId: ${trackId}`);
      return new Response(JSON.stringify({ error: "Track not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (rawStatus === "failed" || rawStatus === "error" || payload.error) {
      await supabase
        .from("tracks")
        .update({
          status: "failed",
          error_message: payload.error || payload.message || "Apiframe generation failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", track.id);

      return new Response(JSON.stringify({ success: false, status: "failed" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2. Extract generated candidate tracks from Apiframe payload.songs (or data/tracks)
    const rawCandidates = payload.songs || payload.data || payload.tracks || payload.output || [];
    const candidateTracks: any[] = [];

    if (Array.isArray(rawCandidates) && rawCandidates.length > 0) {
      rawCandidates.forEach((item: any, idx: number) => {
        candidateTracks.push({
          index: idx,
          id: item.song_id || item.id || `candidate_${idx + 1}`,
          title: item.title || `${track.title || "Track"} (Version ${idx + 1})`,
          audio_url: item.audio_url || item.url || item.audioUrl,
          image_url: item.image_url || item.imageUrl || item.avatar_url || "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80",
          duration: item.duration || (track.duration_mode === "2m" ? 120.0 : 30.0),
          tags: item.tags || track.tags,
        });
      });
    } else if (payload.audio_url || payload.audioUrl) {
      // Single track fallback format
      candidateTracks.push({
        index: 0,
        id: "candidate_1",
        title: track.title || "Track 1",
        audio_url: payload.audio_url || payload.audioUrl,
        image_url: payload.image_url || "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80",
        duration: payload.duration || 30.0,
      });
    }

    // 3. Update public.tracks to 'selection_pending'
    const { error: updateError } = await supabase
      .from("tracks")
      .update({
        task_id: taskId,
        status: "selection_pending",
        candidate_tracks: candidateTracks,
        audio_metadata: {
          gateway: "apiframe",
          taskId,
          receivedAt: new Date().toISOString(),
          candidatesCount: candidateTracks.length,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", track.id);

    if (updateError) {
      console.error("Failed to update tracks table:", updateError);
      return new Response(JSON.stringify({ error: updateError.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`✅ [Apiframe Webhook] Track ${track.id} updated with ${candidateTracks.length} candidate tracks (selection_pending)`);

    return new Response(
      JSON.stringify({
        success: true,
        gateway: "apiframe",
        trackId: track.id,
        candidatesCount: candidateTracks.length,
        status: "selection_pending",
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("apiframe-suno-webhook error:", err);
    return new Response(
      JSON.stringify({ error: (err as Error).message || "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
