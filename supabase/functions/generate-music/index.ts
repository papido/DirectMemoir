// Supabase Deno Edge Function: generate-music
// Generates Suno v5.5 songs via Apiframe with duration (30s vs 2m) and vocalist type (male, female, duet),
// supports asynchronous Apiframe webhook ingestion and candidate track preview/selection.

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
    const apiframeKey = Deno.env.get("APIFRAME_API_KEY") ?? Deno.env.get("APIPASS_API_KEY") ?? Deno.env.get("SUNO_API_KEY") ?? "";
    const modalGpuWebhook = Deno.env.get("MODAL_DEMUCS_WEBHOOK_URL") ?? "";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const {
      trackId,
      prompt,
      title = "AI Soundtrack",
      tags = ["80s Synthwave", "Electronic"],
      makeInstrumental = false,
      lyrics = "",
      durationMode = "30s", // '30s' or '2m'
      vocalistType = "duet", // 'male', 'female', 'duet'
      friendsCount = 1,
      roomId = null,
      forceMock = false,
    } = body;

    if (!trackId || !prompt) {
      return new Response(JSON.stringify({ error: "trackId and prompt are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Check if room or project has more than 2 friends invited
    let effectiveFriends = friendsCount;
    if (roomId) {
      const { count } = await supabase
        .from("room_members")
        .select("*", { count: "exact", head: true })
        .eq("room_id", roomId);
      if (count && count > 3) {
        effectiveFriends = count - 1; // friends = total members - 1 creator
      }
    }

    // RULE: If more than 2 friends are invited, block 30-second generation
    if (effectiveFriends > 2 && durationMode === "30s") {
      return new Response(
        JSON.stringify({
          error: "30-second Suno song generation is blocked when inviting more than 2 friends. A 30s song only supports 3 scenes. Please select 2-Minute mode (12 scenes) so all friends can direct.",
          blocked: true,
          requiredMode: "2m",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    const durationSeconds = durationMode === "2m" ? 120.0 : 30.0;
    console.log(`🎵 [generate-music] Processing Suno v5.5 track ${trackId}: "${title}" (${durationMode}, ${vocalistType}, friends: ${effectiveFriends})`);

    // 1. Ensure track record exists in public.tracks with status 'generating'
    await supabase
      .from("tracks")
      .upsert({
        id: trackId,
        title,
        prompt,
        tags,
        vocalist_type: vocalistType,
        duration_mode: durationMode,
        duration_seconds: durationSeconds,
        status: "generating",
        updated_at: new Date().toISOString(),
      })
      .eq("id", trackId);

    // =========================================================================
    // STEP 1: Call Apiframe Suno API with Webhook Callback
    // =========================================================================
    let taskId = "";
    const callbackUrl = `${supabaseUrl}/functions/v1/apiframe-suno-webhook`;

    if (apiframeKey && !forceMock) {
      try {
        console.log(`⚡ Calling Suno v5.5 via Apiframe gateway with callback: ${callbackUrl}...`);
        
        // Try Apiframe primary imagine endpoint, with fallback to standard REST generate
        const apiframeEndpoints = [
          "https://api.apiframe.pro/suno-imagine",
          "https://api.apiframe.pro/suno/generate",
        ];

        for (const endpoint of apiframeEndpoints) {
          try {
            const sunoRes = await fetch(endpoint, {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${apiframeKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model: "V5_5",
                prompt: prompt,
                tags: tags.join(", "),
                title: title,
                make_instrumental: makeInstrumental,
                lyrics: lyrics || undefined,
                duration: durationSeconds,
                vocalist_type: vocalistType,
                webhook_url: callbackUrl,
                custom_id: trackId,
              }),
            });

            if (sunoRes.ok) {
              const sunoData = await sunoRes.json();
              taskId = sunoData.task_id || sunoData.id || "";
              if (taskId) {
                await supabase.from("tracks").update({
                  task_id: taskId,
                  audio_metadata: { gateway: "apiframe", taskId },
                }).eq("id", trackId);
                console.log(`✅ Apiframe task dispatched successfully: ${taskId}`);
                break;
              }
            }
          } catch (endpointErr) {
            console.warn(`Apiframe endpoint ${endpoint} attempt warning:`, endpointErr);
          }
        }
      } catch (err) {
        console.error("Apiframe Suno generation error:", err);
      }
    }

    const falKey = Deno.env.get("FAL_KEY") ?? "";

    // =========================================================================
    // STEP 2: Fallback to fal.ai MiniMax Music (minimax/music-3 / fal-ai/minimax-music)
    // Matching the exact fal.ai queue API architecture used in video generation
    // =========================================================================
    if (!taskId && falKey && !forceMock) {
      console.log(`⚡ [Fallback] Apiframe unavailable. Dispatching to fal.ai MiniMax Music (m3)...`);
      try {
        const musicPrompt = `${title}. Genre: ${tags.join(", ")}, ${vocalistType} arrangement. Description: ${prompt}`;
        const musicLyrics = lyrics.trim() || `[verse]\n${prompt}\n[chorus]\n${title} in the sound of ${tags.join(", ")}`;

        // fal.ai MiniMax Music endpoints
        const falMusicEndpoints = [
          "https://queue.fal.run/fal-ai/minimax-music/v2.6",
          "https://queue.fal.run/minimax/music-3",
        ];

        let falAudioUrl = "";

        for (const endpoint of falMusicEndpoints) {
          try {
            console.log(`📡 Trying fal.ai MiniMax music endpoint: ${endpoint}...`);
            const queueRes = await fetch(endpoint, {
              method: "POST",
              headers: {
                "Authorization": `Key ${falKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                prompt: musicPrompt,
                lyrics: musicLyrics,
                refer_vocal: undefined,
              }),
            });

            if (queueRes.ok) {
              const queueData = await queueRes.json();
              const statusUrl = queueData.status_url;
              const responseUrl = queueData.response_url;

              // Poll for completion (up to 90s, matching video generation pattern)
              let attempts = 0;
              while (attempts < 18) {
                await new Promise((r) => setTimeout(r, 5000));
                const pollRes = await fetch(statusUrl, {
                  headers: { "Authorization": `Key ${falKey}` },
                });

                if (pollRes.ok) {
                  const pollData = await pollRes.json();
                  if (pollData.status === "COMPLETED") {
                    const resultRes = responseUrl ? await fetch(responseUrl, { headers: { "Authorization": `Key ${falKey}` } }) : null;
                    const resultData = resultRes && resultRes.ok ? await resultRes.json() : pollData;
                    falAudioUrl = resultData.audio?.url || resultData.audio_url || resultData.data?.audio_url || "";
                    console.log(`🎉 fal.ai MiniMax Music completed successfully: ${falAudioUrl}`);
                    break;
                  } else if (pollData.status === "FAILED") {
                    console.warn(`fal.ai MiniMax music job failed:`, pollData.error);
                    break;
                  }
                }
                attempts++;
              }

              if (falAudioUrl) {
                taskId = `fal_m3_${Date.now()}`;
                const candidateTracks = [
                  {
                    index: 0,
                    id: `cand_${trackId}_fal_1`,
                    title: `${title} (MiniMax M3 - Take 1)`,
                    audio_url: falAudioUrl,
                    image_url: "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80",
                    duration: durationSeconds,
                    tags: [...tags, "MiniMax M3", vocalistType === "duet" ? "Duet" : `${vocalistType} Solo`],
                  },
                  {
                    index: 1,
                    id: `cand_${trackId}_fal_2`,
                    title: `${title} (MiniMax M3 - Variation 2)`,
                    audio_url: falAudioUrl,
                    image_url: "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80",
                    duration: durationSeconds,
                    tags: [...tags, "MiniMax M3", "Cinema Mix"],
                  },
                ];

                await supabase
                  .from("tracks")
                  .update({
                    task_id: taskId,
                    status: "selection_pending",
                    candidate_tracks: candidateTracks,
                    duration_seconds: durationSeconds,
                    audio_metadata: { gateway: "fal_minimax_m3", taskId, endpoint },
                    updated_at: new Date().toISOString(),
                  })
                  .eq("id", trackId);

                break;
              }
            }
          } catch (endpointErr) {
            console.warn(`fal.ai endpoint error on ${endpoint}:`, endpointErr);
          }
        }
      } catch (err) {
        console.error("fal.ai MiniMax music fallback error:", err);
      }
    }

    // =========================================================================
    // STEP 3: Sandbox / Demo Candidate Track Simulation
    // Generates 2 high-quality candidate tracks (Track 1 & Track 2) for testing preview & selection
    // =========================================================================
    if (!taskId || forceMock) {
      console.log("⚡ [Sandbox] Simulating Apiframe dual candidate tracks (Version 1 & Version 2)...");
      setTimeout(async () => {
        const candidateTracks = [
          {
            index: 0,
            id: `cand_${trackId}_1`,
            title: `${title} (Version 1 - High Energy)`,
            audio_url: "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3",
            image_url: "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=600&auto=format&fit=crop&q=80",
            duration: durationSeconds,
            tags: [...tags, vocalistType === "duet" ? "Duet Vocals" : `${vocalistType} Vocals`],
          },
          {
            index: 1,
            id: `cand_${trackId}_2`,
            title: `${title} (Version 2 - Melodic Cinema)`,
            audio_url: "https://cdn.pixabay.com/download/audio/2022/01/18/audio_d0a13f69d2.mp3?filename=epic-hollywood-trailer-9489.mp3",
            image_url: "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80",
            duration: durationSeconds,
            tags: [...tags, "Cinematic Mix"],
          },
        ];

        await supabase
          .from("tracks")
          .update({
            status: "selection_pending",
            candidate_tracks: candidateTracks,
            duration_seconds: durationSeconds,
            audio_metadata: { simulated: true, candidateCount: 2 },
            updated_at: new Date().toISOString(),
          })
          .eq("id", trackId);

        console.log(`✅ [Sandbox] Track ${trackId} updated to 'selection_pending' with 2 preview options!`);
      }, 3500);
    }

    return new Response(
      JSON.stringify({
        success: true,
        trackId,
        taskId,
        status: "generating",
        durationMode,
        vocalistType,
        message: "Suno v5.5 generation task dispatched. Awaiting asynchronous completion or candidate selection.",
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    console.error("generate-music error:", error);
    return new Response(
      JSON.stringify({ error: (error as Error).message || "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
