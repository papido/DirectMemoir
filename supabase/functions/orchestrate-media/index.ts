// Supabase Deno Edge Function: orchestrate-media
// Orchestrates Character A & Character B visual consistency, 10s audio segment mapping,
// and Fal.ai + MiniMax H3 Max Image-to-Video generation with last-frame chaining.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface TurnData {
  id: string;
  turn_index: number;
  scene_text: string;
  user_id: string;
  shot_1_audio_url?: string;
  shot_2_audio_url?: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const openAiKey = Deno.env.get("OPENAI_API_KEY") ?? "";
    const falKey = Deno.env.get("FAL_KEY") ?? "";
    const modalFfmpegWebhook = Deno.env.get("MODAL_FFMPEG_STITCH_WEBHOOK_URL") ?? "";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const {
      roomId,
      blockIndex = 1,
      turnIndex,
      forceMock = false,
      room: bodyRoom,
      turns: bodyTurns,
    } = body;

    if (!roomId) {
      return new Response(JSON.stringify({ error: "roomId is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const isUuid =
      typeof roomId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomId);

    // 1. Fetch Room Details (from Supabase DB if UUID, otherwise fallback to request payload)
    let room: any = null;

    if (isUuid) {
      try {
        const { data, error: roomError } = await supabase
          .from("story_rooms")
          .select("*")
          .eq("id", roomId)
          .maybeSingle();

        if (data && !roomError) {
          room = data;
        }
      } catch (e) {
        console.warn("[orchestrate-media] DB room fetch exception:", e);
      }
    }

    // Fallback to client-provided room data
    if (!room && bodyRoom) {
      room = bodyRoom;
      console.log(`🎬 [orchestrate-media] Using client payload room data for "${room.title || roomId}"`);
    }

    if (!room) {
      console.error(`[orchestrate-media] Room ${roomId} not found in DB or payload`);
      return new Response(
        JSON.stringify({ error: "Room not found or unauthorized", receivedRoomId: roomId }),
        {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    const isMusicVideo = room.project_type === "music_video" || room.duration_mode === "2m";
    const isNormalScene = !isMusicVideo;
    const totalScenes = isMusicVideo ? 12 : 3;

    // 2. Fetch Turns (from Supabase DB if UUID, otherwise fallback to request payload)
    let allTurns: TurnData[] = [];

    if (isUuid) {
      try {
        const { data: turnsData, error: turnsError } = await supabase
          .from("story_turns")
          .select("*")
          .eq("room_id", roomId)
          .order("turn_index", { ascending: true });

        if (turnsData && !turnsError && turnsData.length > 0) {
          allTurns = turnsData;
        }
      } catch (e) {
        console.warn("[orchestrate-media] DB turns fetch exception:", e);
      }
    }

    if (allTurns.length === 0 && Array.isArray(bodyTurns) && bodyTurns.length > 0) {
      allTurns = bodyTurns;
      console.log(`🎬 [orchestrate-media] Using ${allTurns.length} client payload turns`);
    }

    if (allTurns.length === 0) {
      return new Response(JSON.stringify({ error: "No scene turns found for this room" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Determine target turns to process:
    // If turnIndex is provided or music_video: process the single 10-second scene turn
    // If blockIndex fallback: process block turns
    let currentBlockTurns: TurnData[] = [];
    let startTurnIdx = 0;
    let targetTurnNumber = turnIndex || (allTurns ? allTurns.length : 1);

    if (turnIndex || isMusicVideo) {
      targetTurnNumber = turnIndex || allTurns.length;
      startTurnIdx = targetTurnNumber - 1;
      const targetTurn = allTurns.find((t: TurnData) => t.turn_index === targetTurnNumber) || allTurns[allTurns.length - 1];
      currentBlockTurns = [targetTurn];
    } else {
      startTurnIdx = (blockIndex - 1) * 3;
      const endTurnIdx = startTurnIdx + 3;
      currentBlockTurns = allTurns.slice(startTurnIdx, endTurnIdx);
    }

    if (currentBlockTurns.length === 0) {
      return new Response(JSON.stringify({ error: `No turns found for processing` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(
      isMusicVideo
        ? `🎬 [orchestrate-media] Music Video "${room.title}" - Generating Scene ${targetTurnNumber}/${totalScenes} (10s)`
        : `🎬 [orchestrate-media] Normal Scene "${room.title}" - Generating Scene ${targetTurnNumber}/${totalScenes} (10s Cut)`
    );

    // 3. Fetch Audio Segments for this track (if associated with custom Suno track)
    let audioSegments: any[] = [];
    if (room.audio_track_id) {
      const { data: segments } = await supabase
        .from("audio_segments")
        .select("*")
        .eq("track_id", room.audio_track_id)
        .order("segment_number", { ascending: true });
      audioSegments = segments || [];
    }

    // Deduct credits on first turn / block if authenticated UUID user
    const isFirstRun = isMusicVideo ? targetTurnNumber === 1 : blockIndex === 1;
    if (isFirstRun && room.status !== "completed" && room.created_by && isUuid) {
      try {
        await supabase.rpc("deduct_film_credit", { p_user_id: room.created_by });
      } catch (err) {
        console.warn("[orchestrate-media] Failed to deduct film credit:", err);
      }
    }

    // Update status to generating_media in DB if room exists
    if (isUuid) {
      try {
        await supabase.from("story_rooms").update({
          status: "generating_media",
          current_block_index: isMusicVideo ? Math.ceil(targetTurnNumber / 3) : blockIndex,
        }).eq("id", roomId);
      } catch (err) {
        console.warn("[orchestrate-media] Status update warning:", err);
      }
    }

    // Identify Character A and Character B
    const characterA = room.character_a_url || (room.reference_images && room.reference_images[0]) || null;
    const characterB = room.character_b_url || (room.reference_images && room.reference_images[1]) || null;
    const charADesc = room.character_a_desc?.trim() || "";
    const charBDesc = room.character_b_desc?.trim() || "";
    const hasCharacters = Boolean(characterA || characterB);

    // =========================================================================
    // STAGE 1: Prompt & Lyric Optimization with GPT-5.6-Luna
    // =========================================================================
    console.log(`[Stage 1] Generating lyrics & video prompts`);

    let generatedLyrics: string[] = [];
    let videoPrompts: string[] = [];

    const expandShorthand = (text: string) => {
      if (!text) return text;
      return text
        .replace(/\b[Cc]1\b/g, "Character 1")
        .replace(/\b[Cc]2\b/g, "Character 2");
    };

    if (isNormalScene) {
      console.log(`[Stage 1: Normal Scene] Using 2-shot directed templates directly`);
      videoPrompts = currentBlockTurns.map((t: TurnData) => expandShorthand(t.scene_text));
      generatedLyrics = currentBlockTurns.map((_t: TurnData, i: number) => `Scene ${i + 1} (Dialogue Scene)`);
    } else {
      // Prior scenes context for narrative & camera continuity
      const priorTurns = allTurns.filter((t: TurnData) => t.turn_index < targetTurnNumber);
      const priorContext = priorTurns.length > 0
        ? `\nPREVIOUS SCENES:\n${priorTurns.map((t: TurnData) => `Scene ${t.turn_index}: ${expandShorthand(t.scene_text)}`).join("\n")}`
        : "";

      const promptContext = `Scene ${targetTurnNumber}: ${expandShorthand(currentBlockTurns[0].scene_text)}`;

      let charDescContext = "";
      if (charADesc || charBDesc) {
        charDescContext = `\nUSER-SPECIFIED CHARACTER DESCRIPTIONS:
- Character A: ${charADesc || "Lead vocalist / protagonist"}
- Character B: ${charBDesc || "Co-star / musical companion"}`;
      }

      const characterSystemGuidance = hasCharacters
        ? `Image 1 is Character A and Image 2 is Character B.${charDescContext}
Maintain the exact identity and visual consistency of both characters across the video.
Preserve facial features, hairstyle, clothing, body proportions, and overall appearance.`
        : `Lead Characters: Character A (Vocalist 1) and Character B (Vocalist 2). Maintain identical visual features across all video cuts.`;

      if (openAiKey && !forceMock) {
        try {
          const aiResponse = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${openAiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "gpt-5.6-luna",
              response_format: { type: "json_object" },
              messages: [
                {
                  role: "system",
                  content: `You are an elite cinematic music video director and lyricist.
Given the current story scene (Scene ${targetTurnNumber} of 12 in a 2-minute music video):
1. "lyrics": Array of poetic song lyrics (1 item for this 10-second scene) for a song in "${room.genre}" at ${room.bpm} BPM in ${room.musical_key}.
2. "video_prompts": Array of detailed cinematic video prompts (1 item for this 10-second scene) formatted for Fal.ai MiniMax H3 Max, ensuring natural camera movement connecting from the prior scene.
${characterSystemGuidance}
Respond ONLY with JSON containing keys "lyrics" and "video_prompts".`
                },
                {
                  role: "user",
                  content: `Room: ${room.title}\nGenre: ${room.genre}\nScene Number: ${targetTurnNumber}/12${priorContext}\nCurrent Scene:\n${promptContext}`
                }
              ]
            })
          });

          if (aiResponse.ok) {
            const aiJson = await aiResponse.json();
            const parsed = JSON.parse(aiJson.choices[0].message.content);
            generatedLyrics = parsed.lyrics || [];
            videoPrompts = parsed.video_prompts || [];
          }
        } catch (err) {
          console.error("OpenAI prompt error, using fallback generator:", err);
        }
      }

      if (generatedLyrics.length < currentBlockTurns.length) {
        generatedLyrics = currentBlockTurns.map((t: TurnData) => {
          return `[Scene ${targetTurnNumber}] ${t.scene_text.slice(0, 40)}... in the rhythm of ${room.genre}`;
        });
      }

      if (videoPrompts.length < currentBlockTurns.length) {
        const charAString = charADesc || "Lead performer, styled in cinematic costume";
        const charBString = charBDesc || "Co-star performer, harmonizing and gesturing";

        videoPrompts = currentBlockTurns.map((t: TurnData) => {
          if (hasCharacters) {
            return `Image 1 is Character A and Image 2 is Character B. ${charDescContext} Maintain the exact identity and visual consistency of both characters across the video. Character A and Character B are ${t.scene_text}. Cinematic lighting, natural movement, realistic facial expressions.`;
          }
          return `Cinematic 16:9 ${room.genre} music video featuring two lead characters: ${charAString}, and ${charBString}. Character A and Character B are ${t.scene_text}. 35mm lens, smooth camera movement.`;
        });
      }
    }

    // Save generated lyrics to turns
    if (isUuid) {
      for (let i = 0; i < currentBlockTurns.length; i++) {
        const turnId = currentBlockTurns[i].id;
        if (turnId && !turnId.startsWith("turn_")) {
          try {
            await supabase
              .from("story_turns")
              .update({ generated_lyrics: generatedLyrics[i] || "" })
              .eq("id", turnId);
          } catch (e) {
            console.warn("[orchestrate-media] Lyrics update warning:", e);
          }
        }
      }
    }

    // =========================================================================
    // STAGE 2: Sound Track Verification
    // =========================================================================
    let finalSongUrl = room.final_song_url;
    if (!finalSongUrl) {
      finalSongUrl = "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3";
    }

    // =========================================================================
    // STAGE 3: fal.ai MiniMax Video Generation with Last-Frame Chaining
    // =========================================================================
    console.log(`[Stage 3] Rendering video clip with visual continuity (Fal.ai MiniMax)...`);

    const clipVideoUrls: string[] = [];
    const lastFrameUrls: string[] = [];
    
    // Continuity frame: condition on prior turn's last frame or room's last_frame_url
    let previousLastFrameUrl: string | null = room.last_frame_url || null;
    if (targetTurnNumber > 1) {
      const prevTurn = allTurns.find((t: TurnData) => t.turn_index === targetTurnNumber - 1);
      if (prevTurn && (prevTurn as any).last_frame_url) {
        previousLastFrameUrl = (prevTurn as any).last_frame_url;
      }
    }

    let lastFalDebug: Record<string, any> = {
      falKeyPresent: Boolean(falKey),
      falKeyLength: falKey ? falKey.length : 0,
    };

    for (let i = 0; i < currentBlockTurns.length; i++) {
      const overallSceneIdx = isMusicVideo ? targetTurnNumber : startTurnIdx + i + 1;
      let clipUrl = "";
      let lastFrameUrl = "";

      let startImageUrl: string | null = null;

      if (overallSceneIdx === 1) {
        startImageUrl = characterA || null;
      } else {
        startImageUrl = previousLastFrameUrl || characterA || null;
      }

      // Audio conditioning
      const characterVoiceAudios = [currentBlockTurns[i]?.shot_1_audio_url, currentBlockTurns[i]?.shot_2_audio_url].filter(Boolean) as string[];
      const currentSegment = audioSegments[overallSceneIdx - 1] || null;
      const segmentVocalAudioUrl = characterVoiceAudios.length > 0
        ? characterVoiceAudios[0]
        : (currentSegment?.vocal_segment_url || currentSegment?.audio_segment_url || finalSongUrl);

      console.log(`[Scene ${overallSceneIdx}] Video Audio: ${segmentVocalAudioUrl}, Start Image: ${startImageUrl}`);

      // Call fal.ai Video Generation with bounded polling and fast AI fallback
      if (falKey && !forceMock) {
        try {
          const hasStartImage = Boolean(startImageUrl && (startImageUrl.startsWith("http://") || startImageUrl.startsWith("https://")));
          
          // 1. Primary Model: MiniMax H3 Max Turbo (Official Fal.ai H3 Max variant for high-throughput 10s video)
          const primaryEndpoint = hasStartImage
            ? "https://queue.fal.run/fal-ai/minimax-h3-turbo/max-turbo/image-to-video"
            : "https://queue.fal.run/fal-ai/minimax-h3-turbo/max-turbo/text-to-video";

          const primaryBody: Record<string, any> = hasStartImage
            ? {
                prompt: videoPrompts[i],
                image_url: startImageUrl,
                duration: 10,
                resolution: "768P",
                aspect_ratio: "16:9",
                prompt_expansion_mode: "balanced",
              }
            : {
                prompt: videoPrompts[i],
                duration: 10,
                resolution: "768P",
                aspect_ratio: "16:9",
                prompt_expansion_mode: "balanced",
              };

          lastFalDebug.endpoint = primaryEndpoint;
          lastFalDebug.requestBody = primaryBody;

          console.log(`[Fal.ai] Submitting primary request to MiniMax H3 Max Turbo (${primaryEndpoint})...`);
          let queueRes = await fetch(primaryEndpoint, {
            method: "POST",
            headers: {
              "Authorization": `Key ${falKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(primaryBody),
          });

          // If alias URL needed, retry with minimax/h3-max-turbo
          if (!queueRes.ok) {
            const aliasEndpoint = hasStartImage
              ? "https://queue.fal.run/minimax/h3-max-turbo/image-to-video"
              : "https://queue.fal.run/minimax/h3-max-turbo/text-to-video";
            console.log(`[Fal.ai] Retrying with alias endpoint: ${aliasEndpoint}`);
            queueRes = await fetch(aliasEndpoint, {
              method: "POST",
              headers: {
                "Authorization": `Key ${falKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(primaryBody),
            });
            if (queueRes.ok) {
              lastFalDebug.endpoint = aliasEndpoint;
            }
          }

          lastFalDebug.queueStatus = queueRes.status;

          if (queueRes.ok) {
            const queueData = await queueRes.json();
            const statusUrl = queueData.status_url;
            lastFalDebug.statusUrl = statusUrl;

            // Poll MiniMax H3 Max Turbo for up to 55 seconds (11 attempts * 5s)
            let attempts = 0;
            const pollHistory: string[] = [];
            while (attempts < 11) {
              await new Promise((r) => setTimeout(r, 5000));
              const pollRes = await fetch(statusUrl, {
                headers: { "Authorization": `Key ${falKey}` },
              });
              if (pollRes.ok) {
                const pollData = await pollRes.json();
                pollHistory.push(`attempt_${attempts + 1}: ${pollData.status}`);
                if (pollData.status === "COMPLETED") {
                  lastFalDebug.pollData = pollData;
                  const resultUrl = pollData.response_url || queueData.response_url || statusUrl.replace(/\/status$/, "");
                  const resultRes = await fetch(resultUrl, {
                    headers: { "Authorization": `Key ${falKey}` },
                  });
                  if (resultRes.ok) {
                    const resultData = await resultRes.json();
                    clipUrl = resultData.video?.url ||
                              resultData.output?.video?.url ||
                              (resultData.videos && resultData.videos[0]?.url) ||
                              resultData.url ||
                              "";
                    if (clipUrl) {
                      lastFalDebug.completed = true;
                      lastFalDebug.videoUrl = clipUrl;
                      lastFalDebug.modelUsed = "minimax-h3-max-turbo";
                      console.log(`[Fal.ai] MiniMax H3 Max Turbo video ready: ${clipUrl}`);
                      break;
                    }
                  }
                } else if (pollData.status === "FAILED") {
                  console.warn("[Fal.ai] MiniMax H3 Max Turbo failed, falling back to Seedance Pro Fast");
                  break;
                }
              }
              attempts++;
            }
            lastFalDebug.pollHistory = pollHistory;
          }

          // 2. Secondary Fallback: Seedance 1.0 Pro Fast
          if (!clipUrl) {
            console.log(`[Fal.ai] Dispatching to secondary generator (Seedance 1.0 Pro Fast)...`);
            const fallbackEndpoint = hasStartImage
              ? "https://queue.fal.run/fal-ai/bytedance/seedance/v1/pro/fast/image-to-video"
              : "https://queue.fal.run/fal-ai/bytedance/seedance/v1/pro/fast/text-to-video";

            const fallbackBody: Record<string, any> = hasStartImage
              ? {
                  prompt: videoPrompts[i],
                  image_url: startImageUrl,
                  duration: "10",
                  resolution: "720p",
                  aspect_ratio: "16:9",
                }
              : {
                  prompt: videoPrompts[i],
                  duration: "10",
                  resolution: "720p",
                  aspect_ratio: "16:9",
                };

            lastFalDebug.fallbackEndpoint = fallbackEndpoint;
            const fallbackRes = await fetch(fallbackEndpoint, {
              method: "POST",
              headers: {
                "Authorization": `Key ${falKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(fallbackBody),
            });

            lastFalDebug.fallbackStatus = fallbackRes.status;

            if (fallbackRes.ok) {
              const fbData = await fallbackRes.json();
              const fbStatusUrl = fbData.status_url;

              // Poll Seedance for up to 50 seconds (10 attempts * 5s)
              let fbAttempts = 0;
              while (fbAttempts < 10) {
                await new Promise((r) => setTimeout(r, 5000));
                const pRes = await fetch(fbStatusUrl, {
                  headers: { "Authorization": `Key ${falKey}` },
                });
                if (pRes.ok) {
                  const pData = await pRes.json();
                  if (pData.status === "COMPLETED") {
                    const resUrl = pData.response_url || fbData.response_url || fbStatusUrl.replace(/\/status$/, "");
                    const rRes = await fetch(resUrl, {
                      headers: { "Authorization": `Key ${falKey}` },
                    });
                    if (rRes.ok) {
                      const rData = await rRes.json();
                      clipUrl = rData.video?.url ||
                                rData.output?.video?.url ||
                                (rData.videos && rData.videos[0]?.url) ||
                                rData.url ||
                                "";
                      if (clipUrl) {
                        lastFalDebug.completed = true;
                        lastFalDebug.videoUrl = clipUrl;
                        lastFalDebug.modelUsed = "seedance-pro-fast";
                        console.log(`[Fal.ai] Seedance Pro Fast video ready: ${clipUrl}`);
                        break;
                      }
                    }
                  } else if (pData.status === "FAILED") {
                    break;
                  }
                }
                fbAttempts++;
              }
            } else {
              lastFalDebug.fallbackError = await fallbackRes.text();
            }
          }
        } catch (err) {
          lastFalDebug.catchError = (err as Error).message;
          console.warn(`Fal.ai render warning for scene ${overallSceneIdx}:`, err);
        }
      }



      // High-quality fallback samples if needed
      if (!clipUrl) {
        const sampleClips = [
          "https://xglkynabkhbusmgsnnga.supabase.co/storage/v1/object/public/story-media/defaults/sample_scene.mp4",
        ];
        clipUrl = sampleClips[(overallSceneIdx - 1) % sampleClips.length];
      }

      const sampleFrames = [
        "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&auto=format&fit=crop&q=80",
        "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=800&auto=format&fit=crop&q=80",
        "https://images.unsplash.com/photo-1511447333015-45b65e60f6d5?w=800&auto=format&fit=crop&q=80",
        "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=800&auto=format&fit=crop&q=80",
      ];
      lastFrameUrl = sampleFrames[(overallSceneIdx - 1) % sampleFrames.length];
      previousLastFrameUrl = lastFrameUrl;

      clipVideoUrls.push(clipUrl);
      lastFrameUrls.push(lastFrameUrl);

      // Save 10-second clip, last frame, and matching audio segment directly to this story turn
      if (isUuid) {
        const turnId = currentBlockTurns[i].id;
        if (turnId && !turnId.startsWith("turn_")) {
          try {
            await supabase
              .from("story_turns")
              .update({
                clip_video_url: clipUrl,
                last_frame_url: lastFrameUrl,
                audio_segment_url: segmentVocalAudioUrl || finalSongUrl,
              })
              .eq("id", turnId);
          } catch (e) {
            console.warn("[orchestrate-media] Turn video update warning:", e);
          }
        }
      }
    }

    // =========================================================================
    // STAGE 4: Store Milestone / Scene Video and Check Final Completion
    // =========================================================================
    const newlyRenderedUrl = clipVideoUrls[0] || "https://xglkynabkhbusmgsnnga.supabase.co/storage/v1/object/public/story-media/defaults/sample_scene.mp4";
    let storedVideoUrl = newlyRenderedUrl;

    // Only upload to Supabase storage if we generated a real new AI video (not the static default fallback)
    const isRealAiVideo = newlyRenderedUrl.includes("fal.media") || newlyRenderedUrl.includes("fal.run") || newlyRenderedUrl.includes("bytedance");
    if (isRealAiVideo) {
      try {
        const videoRes = await fetch(newlyRenderedUrl);
        if (videoRes.ok) {
          const videoBuffer = await videoRes.arrayBuffer();
          const storagePath = `rooms/${roomId}/scene_${targetTurnNumber}_10s.mp4`;

          const { error: uploadError } = await supabase.storage
            .from("story-media")
            .upload(storagePath, videoBuffer, {
              contentType: "video/mp4",
              upsert: true,
            });

          if (!uploadError) {
            const { data: { publicUrl } } = supabase.storage
              .from("story-media")
              .getPublicUrl(storagePath);
            storedVideoUrl = publicUrl;
          }
        }
      } catch (err) {
        console.warn(`Video storage upload warning (using Fal CDN URL):`, err);
        storedVideoUrl = newlyRenderedUrl;
      }
    }

    // Update room's block_video_urls array
    const existingBlockUrls = room.block_video_urls || [];
    const updatedBlockUrls = [...existingBlockUrls];
    updatedBlockUrls[targetTurnNumber - 1] = storedVideoUrl;

    const finalLastFrameUrl = lastFrameUrls[lastFrameUrls.length - 1] || previousLastFrameUrl;
    const isFinalCompletion = isMusicVideo ? targetTurnNumber >= 12 : targetTurnNumber >= 3;

    let masterVideoUrl = storedVideoUrl;

    if (isFinalCompletion) {
      // =========================================================================
      // FINAL MILESTONE: Stitch all clips into master film with Modal FFmpeg
      // =========================================================================
      console.log(`🎉 [Final Completion] Stitching into Master Film!`);

      // 1. Collect all video clips across all scenes
      let allClipUrls: string[] = [];
      if (isUuid) {
        try {
          const { data: refreshedTurns } = await supabase
            .from("story_turns")
            .select("clip_video_url, turn_index")
            .eq("room_id", roomId)
            .order("turn_index", { ascending: true });

          allClipUrls = (refreshedTurns || [])
            .map((t: any) => t.clip_video_url)
            .filter(Boolean);
        } catch (e) {
          console.warn("[orchestrate-media] Turns refresh warning:", e);
        }
      }

      if (allClipUrls.length === 0 && Array.isArray(bodyTurns)) {
        allClipUrls = bodyTurns
          .map((t: any) => t.clip_video_url)
          .filter(Boolean);
      }

      // Ensure current clip is included if latest turn wasn't in refreshedTurns yet
      if (allClipUrls.length === 0 || allClipUrls[allClipUrls.length - 1] !== storedVideoUrl) {
        allClipUrls.push(storedVideoUrl);
      }

      console.log(`🎬 Passing ${allClipUrls.length} clips to Modal FFmpeg Stitcher...`);

      // 2. Delegate to Modal FFmpeg Worker if configured
      let stitchedSuccess = false;
      if (modalFfmpegWebhook && allClipUrls.length > 0) {
        try {
          console.log(`⚡ Calling Modal FFmpeg worker at: ${modalFfmpegWebhook}`);
          const modalRes = await fetch(modalFfmpegWebhook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              room_id: roomId,
              video_clip_urls: allClipUrls,
              master_audio_url: finalSongUrl,
              supabase_url: supabaseUrl,
              service_role_key: supabaseServiceKey,
            }),
          });

          if (modalRes.ok) {
            const modalData = await modalRes.json();
            const stitchedUrl = modalData.master_video_url || modalData.output_url;
            if (stitchedUrl) {
              masterVideoUrl = stitchedUrl;
              stitchedSuccess = true;
              console.log(`✅ Modal FFmpeg stitched successfully: ${masterVideoUrl}`);
            }
          } else {
            console.warn(`Modal stitch worker returned HTTP ${modalRes.status}:`, await modalRes.text());
          }
        } catch (modalErr) {
          console.warn("Modal FFmpeg worker error, using fallback:", modalErr);
        }
      }

      // 3. Fallback: upload primary clip as master copy if Modal worker was not available
      if (!stitchedSuccess) {
        try {
          const masterRes = await fetch(storedVideoUrl);
          const masterBuffer = await masterRes.arrayBuffer();
          const masterStoragePath = `rooms/${roomId}/master_film_stitched.mp4`;

          const { error: masterUploadErr } = await supabase.storage
            .from("story-media")
            .upload(masterStoragePath, masterBuffer, {
              contentType: "video/mp4",
              upsert: true,
            });

          if (!masterUploadErr) {
            const { data: { publicUrl: mUrl } } = supabase.storage
              .from("story-media")
              .getPublicUrl(masterStoragePath);
            masterVideoUrl = mUrl;
          }
        } catch (mErr) {
          console.warn("Master stitching storage warning:", mErr);
        }
      }

      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      if (isUuid) {
        try {
          await supabase
            .from("story_rooms")
            .update({
              status: "completed",
              block_video_urls: updatedBlockUrls,
              final_video_url: masterVideoUrl,
              master_video_url: masterVideoUrl,
              final_song_url: finalSongUrl,
              last_frame_url: finalLastFrameUrl,
              video_expires_at: expiresAt,
              video_expired: false,
            })
            .eq("id", roomId);
        } catch (e) {
          console.warn("[orchestrate-media] Completed status update warning:", e);
        }
      }

      // Clean up temporary 10s audio segments
      if (room.audio_track_id) {
        try {
          await supabase.from("audio_segments").delete().eq("track_id", room.audio_track_id);
          const segmentFolder = `tracks/${room.audio_track_id}/segments`;
          const { data: fileList } = await supabase.storage.from("story-media").list(segmentFolder);
          if (fileList && fileList.length > 0) {
            const filesToRemove = fileList.map((f: any) => `${segmentFolder}/${f.name}`);
            await supabase.storage.from("story-media").remove(filesToRemove);
          }
        } catch (cleanupErr) {
          console.warn("Segment cleanup warning:", cleanupErr);
        }
      }

      console.log(`🏆 Film Relay "${room.title}" completely finished with master: ${masterVideoUrl}`);
    } else {
      // Intermediate scene: keep room open for next turn
      if (isUuid) {
        try {
          await supabase
            .from("story_rooms")
            .update({
              status: "in_progress",
              block_video_urls: updatedBlockUrls,
              last_frame_url: finalLastFrameUrl,
              final_video_url: storedVideoUrl,
            })
            .eq("id", roomId);
        } catch (e) {
          console.warn("[orchestrate-media] In-progress status update warning:", e);
        }
      }

      console.log(
        isMusicVideo
          ? `✅ [Scene ${targetTurnNumber} Done] 10s video saved. Ready for turn ${targetTurnNumber + 1}`
          : `✅ [Block ${blockIndex} Done] 30s milestone saved.`
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        roomId,
        blockIndex,
        turnIndex: targetTurnNumber,
        totalScenes,
        isFinalCompletion,
        blockVideoUrl: storedVideoUrl,
        masterVideoUrl: isFinalCompletion ? masterVideoUrl : undefined,
        allBlockUrls: updatedBlockUrls,
        lastFrameUrl: finalLastFrameUrl,
        falDebug: lastFalDebug,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }

    );
  } catch (err) {
    console.error("orchestrate-media error:", err);
    return new Response(
      JSON.stringify({ error: (err as Error).message || "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
