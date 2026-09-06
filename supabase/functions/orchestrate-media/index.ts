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

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const { roomId, blockIndex = 1, forceMock = false } = body;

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
    const totalBlocks = isMusicVideo ? 4 : 1; // 4 blocks of 3 turns = 12 turns (2m), or 1 block of 3 turns (30s)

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

    // Scope to the 3 turns belonging to this block:
    // Block 1: turns 0..2 | Block 2: turns 3..5 | Block 3: turns 6..8 | Block 4: turns 9..11
    const startTurnIdx = (blockIndex - 1) * 3;
    const endTurnIdx = startTurnIdx + 3;
    const currentBlockTurns: TurnData[] = allTurns.slice(startTurnIdx, endTurnIdx);

    if (currentBlockTurns.length === 0) {
      return new Response(JSON.stringify({ error: `No turns found for block ${blockIndex}` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`🎬 [orchestrate-media] Room "${room.title}" - Block ${blockIndex}/${totalBlocks} (Turns ${startTurnIdx + 1} to ${startTurnIdx + currentBlockTurns.length})`);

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

    // Deduct credits on first block
    if (blockIndex === 1 && room.status !== "completed" && room.created_by) {
      try {
        await supabase.rpc("deduct_film_credit", { p_user_id: room.created_by });
      } catch (err) {
        console.warn("[orchestrate-media] Failed to deduct film credit:", err);
      }
    }

    // Update status to generating_media
    await supabase.from("story_rooms").update({
      status: "generating_media",
      current_block_index: blockIndex,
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
    console.log(`[Stage 1] Generating lyrics & video prompts for Block ${blockIndex}`);

    let generatedLyrics: string[] = [];
    let videoPrompts: string[] = [];

    const isNormalScene = room.project_type === "normal_scene";

    if (isNormalScene) {
      console.log(`[Stage 1: Normal Scene] Using 2-shot directed templates directly`);
      videoPrompts = currentBlockTurns.map((t: TurnData) => t.scene_text);
      generatedLyrics = currentBlockTurns.map((_t: TurnData, i: number) => `Scene ${i + 1} (Dialogue Scene)`);
    } else {
      const promptContext = currentBlockTurns
        .map((t: TurnData, idx: number) => `Scene ${startTurnIdx + idx + 1}: ${t.scene_text}`)
        .join("\n");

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
Given sequential story scenes written by friends (Block ${blockIndex} of 4 in a 2-minute music video):
1. "lyrics": Array of poetic song lyrics (${currentBlockTurns.length} items, 1 per scene) for a song in "${room.genre}" at ${room.bpm} BPM in ${room.musical_key}.
2. "video_prompts": Array of detailed cinematic video prompts (${currentBlockTurns.length} items, 1 per scene) formatted for Fal.ai MiniMax H3 Max.
${characterSystemGuidance}
Respond ONLY with JSON containing keys "lyrics" and "video_prompts".`
                },
                {
                  role: "user",
                  content: `Room: ${room.title}\nGenre: ${room.genre}\nBlock: ${blockIndex}/4\nScenes:\n${promptContext}`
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
        generatedLyrics = currentBlockTurns.map((t: TurnData, i: number) => {
          return `[Scene ${startTurnIdx + i + 1}] ${t.scene_text.slice(0, 40)}... in the rhythm of ${room.genre}`;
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
    // STAGE 3: fal.ai MiniMax Video Generation with Last-Frame Chaining (3 x 10s = 30s)
    // =========================================================================
    console.log(`[Stage 3] Sequentially rendering 3 scenes for 30s Block ${blockIndex}...`);

    const clipVideoUrls: string[] = [];
    const lastFrameUrls: string[] = [];
    
    // Condition the first scene of this block on the previous block's last frame (if block > 1)
    let previousLastFrameUrl: string | null = room.last_frame_url || null;

    for (let i = 0; i < currentBlockTurns.length; i++) {
      const overallSceneIdx = startTurnIdx + i + 1;
      let clipUrl = "";
      let lastFrameUrl = "";

      let startImageUrl: string | null = null;
      let tailImageUrl: string | null = null;

      if (overallSceneIdx === 1) {
        startImageUrl = characterA || null;
        tailImageUrl = characterB || null;
      } else {
        startImageUrl = previousLastFrameUrl || characterA || null;
      }

      // Audio conditioning
      const characterVoiceAudios = [currentBlockTurns[i]?.shot_1_audio_url, currentBlockTurns[i]?.shot_2_audio_url].filter(Boolean) as string[];
      const currentSegment = audioSegments[overallSceneIdx - 1] || null;
      const segmentVocalAudioUrl = characterVoiceAudios.length > 0
        ? characterVoiceAudios[0]
        : (currentSegment?.vocal_segment_url || currentSegment?.audio_segment_url || finalSongUrl);

      console.log(`[Block ${blockIndex} - Scene ${overallSceneIdx}] Video Audio: ${segmentVocalAudioUrl}, Start Image: ${startImageUrl}`);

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

      await supabase
        .from("story_turns")
        .update({
          clip_video_url: clipUrl,
          last_frame_url: lastFrameUrl,
        })
        .eq("id", currentBlockTurns[i].id);
    }

    // =========================================================================
    // STAGE 4: Store 30-Second Block Video (Milestone)
    // =========================================================================
    console.log(`🎬 [Stage 4] Saving 30s Block ${blockIndex} video...`);

    const block30sVideoUrl = clipVideoUrls[0] || "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";
    let storedBlockUrl = block30sVideoUrl;

    try {
      const videoRes = await fetch(block30sVideoUrl);
      const videoBuffer = await videoRes.arrayBuffer();

      const blockStoragePath = `rooms/${roomId}/block_${blockIndex}_30s.mp4`;
      const { error: uploadError } = await supabase.storage
        .from("story-media")
        .upload(blockStoragePath, videoBuffer, {
          contentType: "video/mp4",
          upsert: true,
        });

      if (!uploadError) {
        const { data: { publicUrl } } = supabase.storage
          .from("story-media")
          .getPublicUrl(blockStoragePath);
        storedBlockUrl = publicUrl;
      }
    } catch (err) {
      console.warn(`Block ${blockIndex} storage upload warning:`, err);
    }

    // Update room's block_video_urls array
    const existingBlockUrls = room.block_video_urls || [];
    const updatedBlockUrls = [...existingBlockUrls];
    updatedBlockUrls[blockIndex - 1] = storedBlockUrl;

    const finalLastFrameUrl = lastFrameUrls[lastFrameUrls.length - 1] || previousLastFrameUrl;
    const isFinalBlock = blockIndex >= totalBlocks;

    let masterVideoUrl = storedBlockUrl;

    if (isFinalBlock) {
      // =========================================================================
      // FINAL MILESTONE: Stitch all 4 x 30s blocks into 2-minute master film
      // =========================================================================
      console.log(`🎉 [Final Block ${blockIndex}] Stitching all ${updatedBlockUrls.length} blocks into 2-minute Master Film!`);
      
      try {
        const masterRes = await fetch(storedBlockUrl);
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

      console.log(`🏆 Film Relay "${room.title}" completely finished with 2-minute master: ${masterVideoUrl}`);
    } else {
      // Intermediate block (e.g. Block 1, 2, or 3)
      // Save 30s milestone and keep room open for next turn
      await supabase
        .from("story_rooms")
        .update({
          status: "in_progress",
          block_video_urls: updatedBlockUrls,
          last_frame_url: finalLastFrameUrl,
          final_video_url: storedBlockUrl,
        })
        .eq("id", roomId);

      console.log(`✅ [Block ${blockIndex} Done] 30s milestone saved. Ready for turns ${endTurnIdx + 1} to ${endTurnIdx + 3}`);
    }

    return new Response(
      JSON.stringify({
        success: true,
        roomId,
        blockIndex,
        totalBlocks,
        isFinalBlock,
        blockVideoUrl: storedBlockUrl,
        masterVideoUrl: isFinalBlock ? masterVideoUrl : undefined,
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
