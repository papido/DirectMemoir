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
  clip_video_url?: string;
  last_frame_url?: string;
  reference_image_urls?: string[];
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
    const modalFfmpegWebhook = Deno.env.get("MODAL_FFMPEG_STITCH_WEBHOOK_URL") || "https://papido--cinerelay-ffmpeg-worker-webhook-stitch-film.modal.run";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const body = await req.json().catch(() => ({}));
    const {
      roomId,
      movieId: bodyMovieId,
      blockIndex = 1,
      turnIndex,
      forceMock = false,
      room: bodyRoom,
      turns: bodyTurns,
      isFinal = false,
    } = body;
    const targetMovieId = bodyMovieId || bodyRoom?.movie_id;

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

    // Merge with client-provided room data (client payload contains active movie settings)
    if (bodyRoom) {
      room = {
        ...(room || {}),
        ...bodyRoom,
      };
      console.log(`🎬 [orchestrate-media] Using merged client payload room data for "${room.title || roomId}" (movie: ${room.movie_id || 'primary'})`);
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

    // 2. Fetch Turns (strictly prioritize client payload turns for the active movie being directed)
    let allTurns: TurnData[] = [];

    if (Array.isArray(bodyTurns) && bodyTurns.length > 0) {
      allTurns = bodyTurns;
      console.log(`🎬 [orchestrate-media] Using ${allTurns.length} client payload turns for active movie`);
    } else if (isUuid) {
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

    if (allTurns.length === 0) {
      return new Response(JSON.stringify({ error: "No scene turns found for this room" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // =========================================================================
    // FAST PATH: Explicit Master Stitch Request (isFinal === true)
    // Avoids re-generating any video scene! Directly concatenates existing clips.
    // =========================================================================
    if (isFinal === true) {
      console.log(`🎬 [orchestrate-media] Final Stitch Request for room ${roomId}...`);

      // Collect all video clips in sequential scene order (Scene 1, Scene 2, Scene 3)
      const sortedTurns = [...allTurns].sort((a, b) => (a.turn_index || 0) - (b.turn_index || 0));
      let allClipUrls: string[] = sortedTurns
        .map((t) => t.clip_video_url)
        .filter(Boolean) as string[];

      // Also check room.block_video_urls if turns had missing entries
      const roomBlocks = Array.isArray(room.block_video_urls) ? room.block_video_urls : [];
      for (let bi = 0; bi < totalScenes; bi++) {
        if (!allClipUrls[bi] && roomBlocks[bi]) {
          allClipUrls[bi] = roomBlocks[bi];
        }
      }
      allClipUrls = allClipUrls.filter(Boolean);

      let finalSongUrl = room.final_song_url || "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3";
      let masterVideoUrl = "master_stitched_playlist";
      let stitchedSuccess = false;

      // 1. If Modal FFmpeg worker is configured, delegate cloud rendering
      if (modalFfmpegWebhook && allClipUrls.length > 0) {
        try {
          console.log(`⚡ Calling Modal FFmpeg worker at: ${modalFfmpegWebhook}`);
          const modalRes = await fetch(modalFfmpegWebhook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              room_id: roomId,
              movie_id: targetMovieId || room?.movie_id || roomId,
              video_clip_urls: allClipUrls,
              master_audio_url: finalSongUrl,
              supabase_url: supabaseUrl,
              service_role_key: supabaseServiceKey,
            }),
          });

          if (modalRes.ok) {
            const modalData = await modalRes.json();
            const stitchedUrl = modalData.master_video_url || modalData.output_url;
            if (stitchedUrl && !allClipUrls.includes(stitchedUrl)) {
              masterVideoUrl = stitchedUrl;
              stitchedSuccess = true;
              console.log(`✅ Modal FFmpeg stitched successfully: ${masterVideoUrl}`);
            }
          } else {
            console.warn(`Modal stitch worker returned HTTP ${modalRes.status}:`, await modalRes.text());
          }
        } catch (modalErr) {
          console.warn("Modal FFmpeg worker error, using playlist fallback:", modalErr);
        }
      }

      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const isPrimaryRoomMovie = !room.movie_id || room.movie_id === roomId;
      if (isUuid && isPrimaryRoomMovie) {
        try {
          await supabase
            .from("story_rooms")
            .update({
              status: "completed",
              final_video_url: masterVideoUrl,
              master_video_url: masterVideoUrl,
              video_expires_at: expiresAt,
              video_expired: false,
            })
            .eq("id", roomId);
        } catch (e) {
          console.warn("[orchestrate-media] Completed status update warning:", e);
        }
      }

      return new Response(
        JSON.stringify({
          success: true,
          isFinal: true,
          masterVideoUrl,
          allClipUrls,
          status: "completed",
          message: stitchedSuccess ? "Master film rendered via Modal FFmpeg" : "Master film playlist ready (10s + 10s + 10s)",
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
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

    // Validate whether a URL points to a real, valid photographic reference (disallow cartoon bots & generic unsplash placeholders)
    const isRealPhotoUrl = (url: any): boolean => {
      if (!url || typeof url !== "string") return false;
      const trimmed = url.trim();
      if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return false;
      if (trimmed.includes("dicebear.com")) return false;
      if (trimmed.includes("unsplash.com")) return false;
      return true;
    };

    // Identify Character A and Character B
    const getRefImg = (val: any, idx: number): string | null => {
      if (!val) return null;
      if (Array.isArray(val) && val.length > idx) {
        const item = val[idx];
        if (typeof item === "string" && item.trim()) return item.trim();
        if (item && typeof item === "object" && item.url && typeof item.url === "string") return item.url.trim();
      }
      return null;
    };

    // Find any real photo avatar attached to turn author or room members (ignoring cartoon robots)
    const firstAuthorAvatar =
      allTurns.map((t: any) => t.author_profile?.avatar_url).find((u: any) => isRealPhotoUrl(u)) ||
      room.members?.map((m: any) => m.profile?.avatar_url).find((u: any) => isRealPhotoUrl(u)) ||
      null;

    const rawCharA =
      (typeof room.character_a_url === "string" && room.character_a_url.trim()) ||
      getRefImg(room.reference_images, 0) ||
      (typeof bodyRoom?.character_a_url === "string" && bodyRoom.character_a_url.trim()) ||
      getRefImg(bodyRoom?.reference_images, 0) ||
      firstAuthorAvatar ||
      null;

    const characterA = isRealPhotoUrl(rawCharA) ? rawCharA : null;

    const rawCharB =
      (typeof room.character_b_url === "string" && room.character_b_url.trim()) ||
      getRefImg(room.reference_images, 1) ||
      (typeof bodyRoom?.character_b_url === "string" && bodyRoom.character_b_url.trim()) ||
      getRefImg(bodyRoom?.reference_images, 1) ||
      null;

    const characterB = isRealPhotoUrl(rawCharB) ? rawCharB : null;

    const charADesc = (room.character_a_desc || bodyRoom?.character_a_desc)?.trim() || "";
    const charBDesc = (room.character_b_desc || bodyRoom?.character_b_desc)?.trim() || "";
    const hasCharacters = Boolean(characterA || characterB);

    console.log(`🎬 [orchestrate-media] Character references loaded:`);
    console.log(`- Character 1 (A): ${characterA || "none"}`);
    console.log(`- Character 2 (B): ${characterB || "none"}`);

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
      console.log(`[Stage 1: Normal Scene] Using 2-shot directed templates with narrative continuity`);
      const priorTurns = allTurns.filter((t: TurnData) => t.turn_index < targetTurnNumber);
      const priorContext = priorTurns.length > 0
        ? `Continuing from previous scene where: ${priorTurns.map((t: TurnData) => expandShorthand(t.scene_text)).join(" -> ")}. Maintain exact setting, lighting, and wardrobe consistency.`
        : "";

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
          return `${char1Anchor} ${charDescriptions ? `(${charDescriptions})` : ""}\n\n${priorContext ? `[Narrative Continuity: ${priorContext}]\n` : ""}${expanded}`.trim();
        }
        return priorContext ? `[Narrative Continuity: ${priorContext}]\n${expanded}` : expanded;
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

      if (isFinal && currentBlockTurns[i]?.clip_video_url) {
        clipUrl = currentBlockTurns[i].clip_video_url!;
        console.log(`🎬 [Scene ${overallSceneIdx}] Final stitch mode: reusing existing clip: ${clipUrl}`);
      } else if (falKey && !forceMock) {
        if (isNormalScene) {
          // =========================================================================
          // UNIFIED 10-SECOND CINEMATIC SCENE (Continuous Motion & Lead Character)
          // =========================================================================
          const t = currentBlockTurns[i];
          const priorTurns = allTurns.filter((pt: TurnData) => pt.turn_index < overallSceneIdx);
          // Visual Continuity Anchor without leaking previous action sequences into the current 10s video
          const priorContext = priorTurns.length > 0
            ? "Maintain exact environment, cinematic color grade, lighting, wardrobe, and character appearance from the prior scene. Direct ONLY the current scene action described below."
            : "";

          // Resolve previous scene last-frame screenshot
          const prevSceneTurn = allTurns.find((pt: TurnData) => pt.turn_index === overallSceneIdx - 1);
          const previousLastFrameUrl = prevSceneTurn?.last_frame_url || 
            (overallSceneIdx === 2 ? (room.last_frame_url || bodyRoom?.last_frame_url) : null) || 
            null;

          const authorAvatar = (t as any).author_profile?.avatar_url || null;
          let sceneStartingImage: string | null = null;
          let charAnchor = "";

          // Character and visual continuity anchor:
          // Use characterA (the user-uploaded lead character photo) as the primary visual reference across all scenes.
          // This guarantees consistent character facial features, skin tone, and styling without risks of black or corrupt intermediate frames.
          if (isRealPhotoUrl(characterA)) {
            sceneStartingImage = characterA;
            charAnchor = "The person shown in the starting reference image is the lead character. Maintain this character's exact facial features, hairstyle, skin tone, clothing, and visual identity from the starting image throughout the 10-second scene.";
            console.log(`🎬 [Scene ${overallSceneIdx}] Using lead character reference photo: ${characterA}`);
          } else if (overallSceneIdx > 1 && isRealPhotoUrl(previousLastFrameUrl)) {
            sceneStartingImage = previousLastFrameUrl;
            charAnchor = `Seamlessly continue the scene from the reference frame, maintaining identical character appearance, clothing, lighting, camera perspective, and environment.`;
            console.log(`🎬 [Scene ${overallSceneIdx}] Using previous scene frame reference: ${previousLastFrameUrl}`);
          } else if (isRealPhotoUrl(authorAvatar)) {
            sceneStartingImage = authorAvatar;
          }

          const sceneSubject = t.shot_1_subject || t.scene_text || "Lead character in cinematic environment";
          const sceneCamera = t.shot_1_camera || "Smooth cinematic camera tracking, 35mm lens, atmospheric lighting";
          const sceneAction = t.shot_1_action || "Engages naturally in the scene with expressive movement and presence";
          const sceneDialogue = t.shot_1_dialogue || "";
          const sceneSound = t.shot_1_sound || "Atmospheric cinematic ambience";

          const basePrompt = `${charAnchor} ${charADesc ? `(Character description: ${charADesc})` : ""}\n${priorContext ? `[Visual Consistency: ${priorContext}]\n` : ""}Subject: ${expandShorthand(sceneSubject)}. Camera: ${expandShorthand(sceneCamera)}. Action: ${expandShorthand(sceneAction)}.${sceneDialogue ? ` Spoken lines: ${expandShorthand(sceneDialogue)}.` : ""}${sceneSound ? ` Ambience: ${expandShorthand(sceneSound)}.` : ""} Standalone 10-second continuous cinematic scene cut.`.trim();

          const isFinalScene = overallSceneIdx >= 3;
          let scenePrompt = basePrompt;
          if (isFinalScene) {
            // Scene 3 / Final Scene: let user decide the action completely without forced final-second directives
            scenePrompt = basePrompt;
          } else if (!basePrompt.toLowerCase().includes("freeze in place") && !basePrompt.toLowerCase().includes("look straight into the camera") && !basePrompt.toLowerCase().includes("look directly at the camera")) {
            scenePrompt = `${basePrompt} In the final second, all characters stop moving, freeze in place, and look straight into the camera with full body visible, without any sound.`;
          }

          console.log(`🎬 [Scene ${overallSceneIdx}] Triggering 10s scene with Fal.ai MiniMax H3 Max Turbo:`);
          console.log(`- Reference Image Input: ${sceneStartingImage || "none (text-to-video)"}`);

          clipUrl = await renderFalMinimaxClip({
            prompt: scenePrompt,
            imageUrl: sceneStartingImage,
            duration: 10,
            label: `Scene ${overallSceneIdx} (10s Lead Cut)`
          });
        } else {
          // Music Video: 10s clip with visual continuity
          const prevSceneTurn = allTurns.find((pt: TurnData) => pt.turn_index === overallSceneIdx - 1);
          const previousLastFrameUrl = prevSceneTurn?.last_frame_url || 
            (overallSceneIdx === 2 ? (room.last_frame_url || bodyRoom?.last_frame_url) : null) || 
            null;

          let startImageUrl: string | null = null;
          if (overallSceneIdx > 1 && isRealPhotoUrl(previousLastFrameUrl)) {
            startImageUrl = previousLastFrameUrl;
          } else if (isRealPhotoUrl(characterA)) {
            startImageUrl = characterA;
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
          const movieId = room.movie_id || roomId;
          const storagePath = `rooms/${roomId}/movies/${movieId}/scene_${targetTurnNumber}_${Date.now()}.mp4`;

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

    // Update room's block_video_urls array, preserving existing clips from DB, bodyRoom, and allTurns
    const rawRoomBlocks = Array.isArray(room.block_video_urls) ? [...room.block_video_urls] : [];
    const rawBodyBlocks = Array.isArray(bodyRoom?.block_video_urls) ? [...bodyRoom.block_video_urls] : [];
    const existingBlockUrls: string[] = [];
    const maxLen = Math.max(rawRoomBlocks.length, rawBodyBlocks.length, 3);

    for (let bIdx = 0; bIdx < maxLen; bIdx++) {
      const bFromRoom = rawRoomBlocks[bIdx];
      const bFromBody = rawBodyBlocks[bIdx];
      // Discard corrupted duplicate entries where slot > 0 copies slot 0
      const isRoomDup = bIdx > 0 && bFromRoom && bFromRoom === rawRoomBlocks[0];
      const isBodyDup = bIdx > 0 && bFromBody && bFromBody === rawBodyBlocks[0];
      existingBlockUrls[bIdx] = (!isRoomDup && bFromRoom) || (!isBodyDup && bFromBody) || "";
    }

    allTurns.forEach((t: any) => {
      const tIdx = t.turn_index;
      if (tIdx && tIdx >= 1 && t.clip_video_url && tIdx !== targetTurnNumber) {
        existingBlockUrls[tIdx - 1] = t.clip_video_url;
      }
    });
    const updatedBlockUrls = [...existingBlockUrls];
    updatedBlockUrls[targetTurnNumber - 1] = storedVideoUrl;

    const finalLastFrameUrl = lastFrameUrls[lastFrameUrls.length - 1] || previousLastFrameUrl;
    const isFinalCompletion = isFinal === true;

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

      if (Array.isArray(bodyTurns) && bodyTurns.length > 0) {
        const sortedTurns = [...bodyTurns].sort((a: any, b: any) => (a.turn_index || 0) - (b.turn_index || 0));
        const bodyClips = sortedTurns.map((t: any) => t.clip_video_url).filter(Boolean);
        if (bodyClips.length >= allClipUrls.length) {
          allClipUrls = bodyClips;
        }
      }

      // Ensure current clip is included if latest turn wasn't in refreshedTurns yet
      if (storedVideoUrl && !allClipUrls.includes(storedVideoUrl)) {
        allClipUrls.push(storedVideoUrl);
      }

      console.log(`🎬 Passing ${allClipUrls.length} clips to Modal FFmpeg Stitcher:`, allClipUrls);

      // 2. Delegate to Modal FFmpeg Worker if configured
      let stitchedSuccess = false;
      const targetMovieId = bodyMovieId || bodyRoom?.movie_id || room?.movie_id || roomId;

      if (modalFfmpegWebhook && allClipUrls.length > 0) {
        try {
          console.log(`⚡ Calling Modal FFmpeg worker for movie ${targetMovieId} in room ${roomId} at: ${modalFfmpegWebhook}`);
          const modalRes = await fetch(modalFfmpegWebhook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              room_id: roomId,
              movie_id: targetMovieId,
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
              console.log(`✅ Modal FFmpeg stitched successfully for movie ${targetMovieId}: ${masterVideoUrl}`);
            }
          } else {
            console.warn(`Modal stitch worker returned HTTP ${modalRes.status}:`, await modalRes.text());
          }
        } catch (modalErr) {
          console.warn("Modal FFmpeg worker error, using fallback:", modalErr);
        }
      }

      // 3. Fallback: use master_stitched_playlist if Modal worker was not available or failed
      if (!stitchedSuccess) {
        masterVideoUrl = "master_stitched_playlist";
      }

      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      const isPrimaryRoomMovie = !targetMovieId || targetMovieId === roomId;
      if (isUuid && isPrimaryRoomMovie) {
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
      const isPrimaryRoomMovie = !room.movie_id || room.movie_id === roomId;
      if (isUuid && isPrimaryRoomMovie) {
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
        movieId: targetMovieId,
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
