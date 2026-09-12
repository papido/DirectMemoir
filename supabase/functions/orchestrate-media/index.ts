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
  shot_1_subject?: string;
  shot_1_camera?: string;
  shot_1_action?: string;
  shot_1_dialogue?: string;
  shot_1_sound?: string;
  shot_1_audio_url?: string;
  shot_1_video_url?: string;
  shot_2_subject?: string;
  shot_2_camera?: string;
  shot_2_action?: string;
  shot_2_dialogue?: string;
  shot_2_sound?: string;
  shot_2_audio_url?: string;
  shot_2_video_url?: string;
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
      videoPrompts = currentBlockTurns.map((t: TurnData) => {
        const expanded = expandShorthand(t.scene_text);
        if (hasCharacters) {
          const char1Anchor = characterA
            ? "The person shown in the starting reference image is Character 1. Maintain Character 1's exact face, hairstyle, skin tone, and visual identity from the starting image throughout the scene."
            : "";
          const charDescriptions = [
            charADesc ? `Character 1 appearance: ${charADesc}` : "",
            charBDesc ? `Character 2 appearance: ${charBDesc}` : "",
          ].filter(Boolean).join(". ");
          return `${char1Anchor} ${charDescriptions ? `(${charDescriptions})` : ""}\n\n${expanded}`.trim();
        }
        return expanded;
      });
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
        ? `The starting reference image is Character 1 (lead character).${charDescContext}
Maintain the exact identity, face, and visual consistency of Character 1 from the starting reference image throughout the video.
Preserve facial features, hairstyle, clothing, body proportions, and overall appearance.`
        : `Lead Characters: Character 1 and Character 2. Maintain identical visual features across all video cuts.`;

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
2. "video_prompts": Array of detailed cinematic video prompts (1 item for this 10-second scene) formatted for Fal.ai MiniMax H3 Max Turbo, ensuring natural camera movement connecting from the prior scene.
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
            const char1Anchor = characterA
              ? "The person shown in the starting reference image is Character 1. Maintain Character 1's exact face, hairstyle, skin tone, and visual identity from the starting image throughout the scene."
              : "";
            return `${char1Anchor} ${charDescContext} Character 1 and Character 2 are ${expandShorthand(t.scene_text)}. Cinematic lighting, natural movement, realistic facial expressions.`.trim();
          }
          return `Cinematic 16:9 ${room.genre} music video featuring two lead characters: ${charAString}, and ${charBString}. Character 1 and Character 2 are ${expandShorthand(t.scene_text)}. 35mm lens, smooth camera movement.`;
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
    let shot1RenderedUrl: string | null = null;
    let shot2RenderedUrl: string | null = null;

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

    // Helper: Execute a single Fal.ai MiniMax video generation task
    const renderFalMinimaxClip = async (params: {
      prompt: string;
      imageUrl: string | null;
      duration: number;
      label: string;
    }): Promise<string> => {
      const { prompt, imageUrl, duration, label } = params;
      const hasImg = Boolean(imageUrl && (imageUrl.startsWith("http://") || imageUrl.startsWith("https://")));

      const endpoint = hasImg
        ? "https://queue.fal.run/fal-ai/minimax-h3-turbo/max-turbo/image-to-video"
        : "https://queue.fal.run/fal-ai/minimax-h3-turbo/max-turbo/text-to-video";

      const reqBody: Record<string, any> = hasImg
        ? {
            prompt,
            image_url: imageUrl,
            duration,
            resolution: "768P",
            aspect_ratio: "16:9",
            prompt_expansion_mode: "balanced",
          }
        : {
            prompt,
            duration,
            resolution: "768P",
            aspect_ratio: "16:9",
            prompt_expansion_mode: "balanced",
          };

      console.log(`[Fal.ai] Submitting ${label} (${duration}s) to ${endpoint}...`);
      const queueRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Authorization": `Key ${falKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(reqBody),
      });

      if (!queueRes.ok) {
        const errText = await queueRes.text();
        console.error(`[Fal.ai] ${label} queue submission failed: ${errText}`);
        throw new Error(`fal-ai/minimax-h3-turbo/max-turbo ${label} failed (${queueRes.status}): ${errText}`);
      }

      const queueData = await queueRes.json();
      const statusUrl = queueData.status_url;

      let attempts = 0;
      let renderedUrl = "";
      while (attempts < 25) {
        await new Promise((r) => setTimeout(r, 5000));
        const pollRes = await fetch(statusUrl, {
          headers: { "Authorization": `Key ${falKey}` },
        });
        if (pollRes.ok) {
          const pollData = await pollRes.json();
          if (pollData.status === "COMPLETED") {
            const resultUrl = pollData.response_url || queueData.response_url || statusUrl.replace(/\/status$/, "");
            const resultRes = await fetch(resultUrl, {
              headers: { "Authorization": `Key ${falKey}` },
            });
            if (resultRes.ok) {
              const resultData = await resultRes.json();
              renderedUrl = resultData.video?.url ||
                            resultData.output?.video?.url ||
                            (resultData.videos && resultData.videos[0]?.url) ||
                            resultData.url ||
                            "";
              if (renderedUrl) {
                console.log(`[Fal.ai] ${label} video ready: ${renderedUrl}`);
                break;
              }
            }
          } else if (pollData.status === "FAILED") {
            console.error(`[Fal.ai] ${label} task failed on Fal.ai:`, pollData.error);
            throw new Error(`fal-ai/minimax-h3-turbo/max-turbo ${label} failed: ${JSON.stringify(pollData.error || "Unknown error")}`);
          }
        }
        attempts++;
      }

      if (!renderedUrl) {
        throw new Error(`fal-ai/minimax-h3-turbo/max-turbo ${label} produced no video URL. Generation canceled.`);
      }

      return renderedUrl;
    };

    for (let i = 0; i < currentBlockTurns.length; i++) {
      const overallSceneIdx = isMusicVideo ? targetTurnNumber : startTurnIdx + i + 1;
      let clipUrl = "";
      let lastFrameUrl: string | null = null;

      // Audio conditioning
      const characterVoiceAudios = [currentBlockTurns[i]?.shot_1_audio_url, currentBlockTurns[i]?.shot_2_audio_url].filter(Boolean) as string[];
      const currentSegment = audioSegments[overallSceneIdx - 1] || null;
      const segmentVocalAudioUrl = characterVoiceAudios.length > 0
        ? characterVoiceAudios[0]
        : (currentSegment?.vocal_segment_url || currentSegment?.audio_segment_url || finalSongUrl);

      console.log(`[Scene ${overallSceneIdx}] Video Audio: ${segmentVocalAudioUrl}`);

      if (falKey && !forceMock) {
        if (isNormalScene) {
          // =========================================================================
          // 2-SHOT DIRECTED SCENE: Shot 1 (5s, Character 1) + Shot 2 (5s, Character 2)
          // =========================================================================
          const t = currentBlockTurns[i];

          // Shot 1 prompt (5s) anchored to Character 1
          const char1Anchor = characterA
            ? "The person shown in the starting reference image is Character 1 (lead character). Maintain Character 1's exact facial features, hairstyle, skin tone, clothing, and visual identity from the starting image throughout the shot."
            : "";
          const s1Subject = t.shot_1_subject || "Character 1";
          const s1Camera = t.shot_1_camera || "Medium close-up facing camera";
          const s1Action = t.shot_1_action || "Speaks urgently with expressive gestures";
          const s1Dialogue = t.shot_1_dialogue || "";
          const shot1Prompt = `${char1Anchor} ${charADesc ? `(Character 1 description: ${charADesc})` : ""}\nSubject: ${expandShorthand(s1Subject)}. Camera: ${expandShorthand(s1Camera)}. Action: ${expandShorthand(s1Action)}. Dialogue: ${expandShorthand(s1Dialogue)}. 5-second cinematic film cut.`.trim();

          // Shot 2 prompt (5s) anchored to Character 2
          const char2Anchor = characterB
            ? "The person shown in the starting reference image is Character 2. Maintain Character 2's exact facial features, hairstyle, skin tone, clothing, and visual identity from the starting image throughout the shot."
            : "";
          const s2Subject = t.shot_2_subject || "Character 2";
          const s2Camera = t.shot_2_camera || "Tight reaction shot";
          const s2Action = t.shot_2_action || "Listens attentively and reacts emotionally";
          const s2Dialogue = t.shot_2_dialogue || "";
          const shot2Prompt = `${char2Anchor} ${charBDesc ? `(Character 2 description: ${charBDesc})` : ""}\nSubject: ${expandShorthand(s2Subject)}. Camera: ${expandShorthand(s2Camera)}. Action: ${expandShorthand(s2Action)}. Dialogue: ${expandShorthand(s2Dialogue)}. 5-second cinematic film cut.`.trim();

          console.log(`🎬 [Scene ${overallSceneIdx}] Triggering 2 shots concurrently with Fal.ai MiniMax:`);
          console.log(`- Shot 1 (5s): Character 1 photo -> ${characterA || "none"}`);
          console.log(`- Shot 2 (5s): Character 2 photo -> ${characterB || "none"}`);

          const [s1Url, s2Url] = await Promise.all([
            renderFalMinimaxClip({
              prompt: shot1Prompt,
              imageUrl: characterA || null,
              duration: 5,
              label: `Scene ${overallSceneIdx} Shot 1 (Character 1)`
            }),
            renderFalMinimaxClip({
              prompt: shot2Prompt,
              imageUrl: characterB || characterA || null,
              duration: 5,
              label: `Scene ${overallSceneIdx} Shot 2 (Character 2)`
            }),
          ]);

          shot1RenderedUrl = s1Url;
          shot2RenderedUrl = s2Url;
          clipUrl = s1Url; // Default primary clip reference
        } else {
          // Music Video: 10s clip with visual continuity
          let startImageUrl: string | null = null;
          if (overallSceneIdx === 1) {
            startImageUrl = characterA || null;
          } else {
            startImageUrl = previousLastFrameUrl || characterA || null;
          }

          clipUrl = await renderFalMinimaxClip({
            prompt: videoPrompts[i],
            imageUrl: startImageUrl,
            duration: 10,
            label: `Music Video Scene ${overallSceneIdx}`
          });
        }
      }

      // If no video clip was produced, cancel generation immediately (no fallback)
      if (!clipUrl) {
        const failureReason = "No video clip URL returned by fal-ai/minimax-h3-turbo/max-turbo";
        console.error(`[orchestrate-media] Canceling video generation: ${failureReason}`);
        throw new Error(`Video generation canceled: ${failureReason}`);
      }

      // Continuity frame: preserve prior frame or let client extract exact final frame from clip
      lastFrameUrl = previousLastFrameUrl || null;
      previousLastFrameUrl = lastFrameUrl;

      clipVideoUrls.push(clipUrl);
      if (lastFrameUrl) {
        lastFrameUrls.push(lastFrameUrl);
      }

      // Save 5s shots, clip, last frame, and matching audio segment directly to this story turn
      if (isUuid) {
        const turnId = currentBlockTurns[i]?.id;
        const turnIdx = currentBlockTurns[i]?.turn_index || overallSceneIdx;
        try {
          const updatePayload: Record<string, any> = {
            clip_video_url: clipUrl,
            last_frame_url: lastFrameUrl,
            audio_segment_url: segmentVocalAudioUrl || finalSongUrl,
          };
          if (shot1RenderedUrl) {
            updatePayload.shot_1_video_url = shot1RenderedUrl;
          }
          if (shot2RenderedUrl) {
            updatePayload.shot_2_video_url = shot2RenderedUrl;
          }

          if (turnId && !turnId.startsWith("turn_")) {
            await supabase
              .from("story_turns")
              .update(updatePayload)
              .eq("id", turnId);
          } else {
            await supabase
              .from("story_turns")
              .update(updatePayload)
              .eq("room_id", roomId)
              .eq("turn_index", turnIdx);
          }
        } catch (e) {
          console.warn("[orchestrate-media] Turn video update warning:", e);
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
        shot1VideoUrl: shot1RenderedUrl || undefined,
        shot2VideoUrl: shot2RenderedUrl || undefined,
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
