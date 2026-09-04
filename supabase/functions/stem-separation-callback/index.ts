// Supabase Deno Edge Function: stem-separation-callback
// Webhook endpoint called by the Serverless GPU worker upon completing Demucs stem separation.

import { createClient } from "@supabase/supabase-js";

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
    console.log("📥 Received stem separation callback payload:", JSON.stringify(payload));

    const { track_id, status = "ready", vocals_url, instrumental_url, processing_time, error } = payload;

    if (!track_id) {
      return new Response(JSON.stringify({ error: "track_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (status === "failed" || error) {
      await supabase
        .from("tracks")
        .update({
          status: "failed",
          error_message: error || "Demucs stem separation failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", track_id);

      return new Response(JSON.stringify({ success: false, track_id, error }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Update track record with separated stem paths
    const { error: updateError } = await supabase
      .from("tracks")
      .update({
        status: "ready",
        vocals_path: vocals_url,
        instrumental_path: instrumental_url,
        metadata: {
          model: "htdemucs",
          two_stems: true,
          processing_time_seconds: processing_time,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", track_id);

    if (updateError) {
      console.error("Database update error on callback:", updateError);
      return new Response(JSON.stringify({ error: updateError.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`✅ [Callback] Track ${track_id} updated to 'ready' with separated stems!`);

    return new Response(
      JSON.stringify({
        success: true,
        track_id,
        status: "ready",
        vocals_url,
        instrumental_url,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("stem-separation-callback error:", err);
    return new Response(
      JSON.stringify({ error: (err as Error).message || "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
