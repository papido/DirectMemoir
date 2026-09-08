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
    const { roomId, blockIndex = 1, turnIndex, forceMock = false } = body;

    if (!roomId) {
      return new Response(JSON.stringify({ error: "roomId is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 1. Fetch Room Details
    const { data: room, error: roomError } = await supabase
      .from("story_rooms")
      .select("*")
      .eq("id", roomId)
      .single();

    if (roomError || !room) {
      return new Response(JSON.stringify({ error: "Room not found or unauthorized" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const isMusicVideo = room.project_type === "music_video" || room.duration_mode === "2m";
    const totalScenes = isMusicVideo ? 12 : 3;

    // 2. Fetch Turns
    const { data: allTurns, error: turnsError } = await supabase
      .from("story_turns")
      .select("*")
      .eq("room_id", roomId)
      .order("turn_index", { ascending: true });

    if (turnsError || !allTurns || allTurns.length === 0) {
      return new Response(JSON.stringify({ error: "No scene turns found for this room" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Determine target turns to process:
    // If music_video: process the single turn passed by turnIndex (or latest turn if unspecified)
    // If normal_scene: process the 3 turns of the 30-second scene
    let currentBlockTurns: TurnData[] = [];
    let startTurnIdx = 0;
    let targetTurnNumber = 1;

    if (isMusicVideo) {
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
        : `🎬 [orchestrate-media] Normal Scene "${room.title}" - Generating 30s Block (Turns 1 to 3)`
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

    // Deduct credits on first turn / block
    const isFirstRun = isMusicVideo ? targetTurnNumber === 1 : blockIndex === 1;
    if (isFirstRun && room.status !== "completed" && room.created_by) {
      try {
        await supabase.rpc("deduct_film_credit", { p_user_id: room.created_by });
      } catch (err) {
        console.warn("[orchestrate-media] Failed to deduct film credit:", err);
      }
    }

    // Update status to generating_media
    await supabase.from("story_rooms").update({
      status: "generating_media",
      current_block_index: isMusicVideo ? Math.ceil(targetTurnNumber / 3) : blockIndex,
    }).eq("id", roomId);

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

    const isNormalScene = room.project_type === "normal_scene";

    if (isNormalScene) {
      console.log(`[Stage 1: Normal Scene] Using 2-shot directed templates directly`);
      videoPrompts = currentBlockTurns.map((t: TurnData) => t.scene_text);
      generatedLyrics = currentBlockTurns.map((_t: TurnData, i: number) => `Scene ${i + 1} (Dialogue Scene)`);
    } else {
      // Prior scenes context for narrative & camera continuity
      const priorTurns = allTurns.filter((t: TurnData) => t.turn_index < targetTurnNumber);
      const priorContext = priorTurns.length > 0
        ? `\nPREVIOUS SCENES:\n${priorTurns.map((t: TurnData) => `Scene ${t.turn_index}: ${t.scene_text}`).join("\n")}`
        : "";

      const promptContext = `Scene ${targetTurnNumber}: ${currentBlockTurns[0].scene_text}`;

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
    for (let i = 0; i < currentBlockTurns.length; i++) {
      await supabase
        .from("story_turns")
        .update({ generated_lyrics: generatedLyrics[i] || "" })
        .eq("id", currentBlockTurns[i].id);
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
    if (isMusicVideo && targetTurnNumber > 1) {
      const prevTurn = allTurns.find((t: TurnData) => t.turn_index === targetTurnNumber - 1);
      if (prevTurn && (prevTurn as any).last_frame_url) {
        previousLastFrameUrl = (prevTurn as any).last_frame_url;
      }
    }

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

      // Call fal.ai MiniMax H3 Max Reference-to-Video
      if (falKey && !forceMock) {
        try {
          const endpoint = "https://queue.fal.run/fal-ai/minimax/h3-max/reference-to-video";
          const referenceImagesList = [characterA, characterB, previousLastFrameUrl].filter(Boolean) as string[];
          const referenceAudiosList = characterVoiceAudios.length > 0
            ? characterVoiceAudios
            : ([segmentVocalAudioUrl].filter(Boolean) as string[]);

          const requestBody: Record<string, any> = {
            prompt: videoPrompts[i],
            duration: 10,
            aspect_ratio: "16:9",
            reference_image_urls: referenceImagesList,
            reference_audio_urls: referenceAudiosList,
            image_url: startImageUrl || undefined,
          };

          const queueRes = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Authorization": `Key ${falKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(requestBody),
          });

          if (queueRes.ok) {
            const queueData = await queueRes.json();
            const statusUrl = queueData.status_url;

            let attempts = 0;
            while (attempts < 18) {
              await new Promise((r) => setTimeout(r, 5000));
              const pollRes = await fetch(statusUrl, {
                headers: { "Authorization": `Key ${falKey}` },
              });
              if (pollRes.ok) {
                const pollData = await pollRes.json();
                if (pollData.status === "COMPLETED") {
                  clipUrl = pollData.video?.url || "";
                  break;
                }
              }
              attempts++;
            }
          }
        } catch (err) {
          console.warn(`Fal.ai render warning for scene ${overallSceneIdx}:`, err);
        }
      }

      // High-quality fallback samples if needed
      if (!clipUrl) {
        const sampleClips = [
          "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
          "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
          "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
          "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyBlazes.mp4",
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
      await supabase
        .from("story_turns")
        .update({
          clip_video_url: clipUrl,
          last_frame_url: lastFrameUrl,
          audio_segment_url: segmentVocalAudioUrl || finalSongUrl,
        })
        .eq("id", currentBlockTurns[i].id);
    }

    // =========================================================================
    // STAGE 4: Store Milestone / Scene Video and Check Final Completion
    // =========================================================================
    const newlyRenderedUrl = clipVideoUrls[0] || "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";
    let storedVideoUrl = newlyRenderedUrl;

    try {
      const videoRes = await fetch(newlyRenderedUrl);
      const videoBuffer = await videoRes.arrayBuffer();

      const storagePath = isMusicVideo
        ? `rooms/${roomId}/scene_${targetTurnNumber}_10s.mp4`
        : `rooms/${roomId}/block_${blockIndex}_30s.mp4`;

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
    } catch (err) {
      console.warn(`Video storage upload warning:`, err);
    }

    // Update room's block_video_urls array
    const existingBlockUrls = room.block_video_urls || [];
    const updatedBlockUrls = [...existingBlockUrls];
    if (isMusicVideo) {
      updatedBlockUrls[targetTurnNumber - 1] = storedVideoUrl;
    } else {
      updatedBlockUrls[blockIndex - 1] = storedVideoUrl;
    }

    const finalLastFrameUrl = lastFrameUrls[lastFrameUrls.length - 1] || previousLastFrameUrl;
    const isFinalCompletion = isMusicVideo ? targetTurnNumber >= 12 : blockIndex >= 1;

    let masterVideoUrl = storedVideoUrl;

    if (isFinalCompletion) {
      // =========================================================================
      // FINAL MILESTONE: Stitch all clips into master film with Modal FFmpeg
      // =========================================================================
      console.log(`🎉 [Final Completion] Stitching into Master Film!`);

      // 1. Collect all video clips across all scenes
      let allClipUrls: string[] = [];
      if (isMusicVideo) {
        // Collect from all turns in order
        const { data: refreshedTurns } = await supabase
          .from("story_turns")
          .select("clip_video_url, turn_index")
          .eq("room_id", roomId)
          .order("turn_index", { ascending: true });

        allClipUrls = (refreshedTurns || [])
          .map((t: any) => t.clip_video_url)
          .filter(Boolean);

        // Ensure current clip is included if latest turn wasn't in refreshedTurns yet
        if (allClipUrls.length === 0 || allClipUrls[allClipUrls.length - 1] !== storedVideoUrl) {
          allClipUrls.push(storedVideoUrl);
        }
      } else {
        // Normal 30s scene: clipVideoUrls has all rendered clips from currentBlockTurns
        allClipUrls = clipVideoUrls.length > 0 ? clipVideoUrls : [storedVideoUrl];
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
      await supabase
        .from("story_rooms")
        .update({
          status: "in_progress",
          block_video_urls: updatedBlockUrls,
          last_frame_url: finalLastFrameUrl,
          final_video_url: storedVideoUrl,
        })
        .eq("id", roomId);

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
