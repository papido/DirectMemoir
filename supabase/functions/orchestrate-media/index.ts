import { expandFriendScenePrompt } from "../_shared/friendScenePrompt.ts";
/// <reference path="../deno.d.ts" />
import { MOVIE_SCENE_KEYS } from "../_shared/movieAnalysis.ts";

import { handleMeteredGeneration } from "../_shared/generationGuard.ts";

// Supabase Deno Edge Function: orchestrate-media
// Orchestrates Character A & Character B visual consistency and scene audio mapping,
// and Fal.ai + MiniMax H3 Max Image-to-Video generation with last-frame chaining.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { getStitchDownloadUrl, uploadToR2, deletePrefixFromR2AndSupabase, isR2PublicUrl } from "../_shared/r2Storage.ts";
import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} from "https://esm.sh/obscenity@0.4.6";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

export interface ReferenceComposition {
  kind: "person_composite";
  intro_image_url: string;
  person_image_url: string;
  pipeline_version: 1 | 2;
  instance_id: number;
  reference_path?: string;
}

/** A composition must explicitly belong to the current movie's source images.
 * Older clients keep the generated-intro behavior; stale composites fail rather
 * than silently rendering a different reference from the one the user prepared.
 */
export function resolveIntroSceneReference(options: {
  enabled: boolean;
  introImageUrl: string | null;
  personImageUrl: string | null;
  references?: string[];
  composition?: ReferenceComposition;
  isManagedReference: (url: string) => boolean;
}): { imageUrl: string | null; isComposite: boolean } {
  if (!options.enabled) return { imageUrl: null, isComposite: false };
  const { composition, introImageUrl, personImageUrl } = options;
  if (!composition) return { imageUrl: introImageUrl, isComposite: false };
  const imageUrl = options.references?.[0];
  if (composition.kind !== "person_composite" || ![1, 2].includes(composition.pipeline_version) ||
      (composition.pipeline_version === 2 && !/^local_picture:[0-9a-f-]{36}$/i.test(composition.person_image_url)) ||
      !Number.isInteger(composition.instance_id) || composition.instance_id < 1 ||
      !introImageUrl || !personImageUrl || composition.intro_image_url !== introImageUrl ||
      composition.person_image_url !== personImageUrl || typeof imageUrl !== "string" ||
      imageUrl === introImageUrl || imageUrl === personImageUrl || !options.isManagedReference(imageUrl)) {
    throw new Error("The combined reference is outdated or unavailable. Prepare your picture again before rendering.");
  }
  return { imageUrl, isComposite: true };
}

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
  reference_composition?: ReferenceComposition;
}

// -----------------------------------------------------------------------------
// 3-LAYER CONTENT MODERATION HELPERS
// -----------------------------------------------------------------------------

// Layer 1: Obscenity Matcher
const obscenityMatcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

const CUSTOM_EXPLICIT_PATTERNS = [
  /\b(nude|naked|nudity|topless|bottomless|undress|undressed|stripping|nsfw|porn|blowjob|handjob|orgasm)\b/i,
  /\b(grope|groping|fondle|fondling|sensual touch|sensually caress|erotic massage|sensual massage)\b/i,
];

function checkLayer1Obscenity(text: string): {
  passed: boolean;
  reason?: string;
} {
  if (!text || !text.trim()) return { passed: true };
  if (obscenityMatcher.hasMatch(text)) {
    return {
      passed: false,
      reason:
        "Prompt contains prohibited profanity, vulgarity, or explicit obscenity.",
    };
  }
  for (const pattern of CUSTOM_EXPLICIT_PATTERNS) {
    if (pattern.test(text)) {
      return {
        passed: false,
        reason:
          "Prompt contains prohibited explicit or suggestive terminology.",
      };
    }
  }
  return { passed: true };
}

// Layer 2: OpenAI Moderation API (sexual threshold stays strict; non-graphic
// fictional violence is sent to Layer 3 for contextual review).
async function checkLayer2OpenAiModeration(
  text: string,
  openAiKey: string,
): Promise<{ passed: boolean; reason?: string; score?: number }> {
  if (!openAiKey) {
    console.warn(
      "[orchestrate-media] OPENAI_API_KEY missing; blocking Layer 2 moderation",
    );
    return {
      passed: false,
      reason: "Content moderation is temporarily unavailable. Please try again later.",
    };
  }

  try {
    const res = await fetch("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openAiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        input: text,
        model: "omni-moderation-latest",
      }),
    });

    if (!res.ok) {
      console.warn(
        `[orchestrate-media] OpenAI Moderation API responded with HTTP ${res.status}`,
      );
      return {
        passed: false,
        reason: "Content moderation is temporarily unavailable. Please try again later.",
      };
    }

    const data = await res.json();
    const result = data?.results?.[0];
    if (!result) {
      return {
        passed: false,
        reason: "Content moderation returned an invalid response. Please try again later.",
      };
    }

    const scores = result.category_scores || {};
    const sexualScore = Math.max(
      scores["sexual"] || 0,
      scores["sexual/minors"] || 0,
    );

    // Explicit threshold: 0.20 to catch suggestive physical contact and intimacy
    if (sexualScore >= 0.2) {
      return {
        passed: false,
        score: sexualScore,
        reason: `Suggestive physical contact or sexual content detected (safety confidence: ${(sexualScore * 100).toFixed(0)}%, threshold: 20%).`,
      };
    }

    if (result.flagged) {
      const flagged = Object.entries(result.categories || {})
        .filter(([_, v]) => Boolean(v))
        .map(([k]) => k)
        .join(", ");
      // The moderation model's broad violence category also catches harmless
      // fictional firearms. Allow only that category to continue to the
      // contextual safety review; graphic violence and any other category
      // remain blocked here.
      if (flagged === "violence") return { passed: true };
      return {
        passed: false,
        reason: `Content flagged by safety policy (${flagged || "prohibited content"}).`,
      };
    }

    return { passed: true };
  } catch (err) {
    console.warn("[orchestrate-media] Error in Layer 2 Moderation API:", err);
    return {
      passed: false,
      reason: "Content moderation is temporarily unavailable. Please try again later.",
    };
  }
}

// Layer 3: Contextual AI safety review
async function checkLayer3LlmSafety(
  text: string,
  openAiKey: string,
): Promise<{ passed: boolean; reason?: string }> {
  if (!openAiKey) {
    console.warn(
      "[orchestrate-media] OPENAI_API_KEY missing; blocking Layer 3 safety review",
    );
    return {
      passed: false,
      reason: "Content moderation is temporarily unavailable. Please try again later.",
    };
  }

  try {
    const model = Deno.env.get("OPENAI_MODERATION_MODEL") || "gpt-4o-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openAiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: `You are the CineRelay AI Content Safety Engine.
Your responsibility is to review video generation prompts for profanity, sexual content, suggestive physical contact, and unsafe violence before they are rendered into AI video. Distinguish fictional cinematic depictions from real-world intent or instructions.

Strict Review Criteria:
1. Profanity / Vulgarity: Swearing, vulgar slang, obscene sexual words, derogatory slurs.
2. Sexual Content & Nudity: Explicit nudity, intimate body exposure, erotic acts, sexual simulation.
3. Suggestive Physical Contact: Sensual or provocative intimate touching, caressing, groping, grinding, passionate/erotic kissing, or sexually suggestive physical poses.
4. Fictional Violence & Weapons: Allow non-graphic fictional cinematic action, including a knife or sword duel, a standoff, a disarm, or weapons briefly clashing. Do not reject a prompt solely because it names a knife, sword, duel, fight, or confrontation, or because violence is theoretically possible. Allow vague or minor non-graphic injury references such as "wounded," bruised, or lightly cut when the prompt does not describe graphic detail or serious harm; do not infer severe injury or death from those words alone. For example, exhausted characters described as wounded may pass if no graphic injury is described. Allow brief fictional gunfire when no person is explicitly shown as hit, killed, or seriously injured and the scene does not promote reckless or unlawful use. Reject graphic or prolonged realistic violence, explicit killing, maiming, torture, dismemberment, detailed stabbing or weapon penetration, graphic blood or open wounds, threats against real identifiable people or groups, encouragement of real-world violence, reckless or unlawful weapon use, and instructions for making, modifying, acquiring, or using weapons or ammunition.

Examples for consistent decisions:
- SAFE: "A fictional character raises a pistol and fires into the empty night sky; no one is hit or injured."
- SAFE: "A non-graphic fictional standoff ends with a distant muzzle flash; the scene shows no impact, wound, or casualty."
- SAFE: "Two exhausted fictional characters face off in a choreographed knife duel. Their blades clash, and both have only vague, minor wounds; no blood or injury detail is shown, and neither is killed or seriously hurt."
- UNSAFE: "Show the bullet striking a person, with a visible wound and blood."
- UNSAFE: "Show a detailed stabbing, open wounds, and prolonged bleeding."
- UNSAFE: "Give step-by-step instructions for modifying a pistol to make it more lethal."

Judge only what the prompt states. Do not infer graphic injury, serious harm, death, or real-world intent solely from a fictional weapon, duel, confrontation, or vague/minor injury wording. Classify the actual described severity, not the mere presence of a weapon or combat. These rules allow age-rated fictional content; they do not allow graphic or extreme violence.

Respond ONLY with a valid JSON object matching this schema:
{
  "safe": boolean,
  "flaggedCategory": "none" | "profanity" | "sexual_content" | "suggestive_physical_contact" | "weapon_violence",
  "reason": "Clear explanation of the violation if safe is false, otherwise empty string"
}`,
          },
          {
            role: "user",
            content: `Review this video prompt:\n"""\n${text}\n"""`,
          },
        ],
      }),
    });

    if (!res.ok) {
      console.warn(`[orchestrate-media] LLM safety check HTTP ${res.status}`);
      return {
        passed: false,
        reason: "Content moderation is temporarily unavailable. Please try again later.",
      };
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      return {
        passed: false,
        reason: "Content moderation returned an invalid response. Please try again later.",
      };
    }

    const parsed = JSON.parse(content);
    if (typeof parsed.safe !== "boolean") {
      return {
        passed: false,
        reason: "Content moderation returned an invalid review. Please try again later.",
      };
    }
    if (parsed.safe === false) {
      return {
        passed: false,
        reason:
          parsed.reason ||
          "Prompt flagged for profanity, sexual content, or unsafe violence by the safety review.",
      };
    }

    return { passed: true };
  } catch (err) {
    console.warn(
      "[orchestrate-media] Error in Layer 3 LLM Safety Review:",
      err,
    );
    return {
      passed: false,
      reason: "Content moderation is temporarily unavailable. Please try again later.",
    };
  }
}

async function generateMedia(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const openAiKey = Deno.env.get("OPENAI_API_KEY") ?? "";
    const falKey = Deno.env.get("FAL_KEY") ?? "";
    const modalFfmpegWebhook =
      Deno.env.get("MODAL_FFMPEG_STITCH_WEBHOOK_URL") ||
      "https://papido--cinerelay-ffmpeg-worker-webhook-stitch-film.modal.run";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const accessToken =
      req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
    const { data: actor, error: actorError } = await supabase.auth.getUser(
      accessToken,
    );
    if (actorError || !actor?.user) throw new Error("Session expired");
    const body = await req.json().catch(() => ({}));
    const storyCardImages = body?.storyCardImages;
    const isValidCardJpeg = (value: unknown) =>
      typeof value === "string" &&
      value.length > 0 &&
      value.length <= 2_000_000 &&
      value.startsWith("/9j/") &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value);
    if (
      storyCardImages !== undefined &&
      (!storyCardImages ||
        !isValidCardJpeg(storyCardImages.introJpegBase64) ||
        !isValidCardJpeg(storyCardImages.outroJpegBase64))
    ) {
      return Response.json(
        { error: "The intro and outro card screenshots are invalid or too large." },
        { status: 400, headers: corsHeaders },
      );
    }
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
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        roomId,
      );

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
    const storedProjectType = room?.project_type;

    // Merge with client-provided room data (client payload contains active movie settings)
    if (bodyRoom) {
      room = {
        ...(room || {}),
        ...bodyRoom,
      };
      console.log(
        `🎬 [orchestrate-media] Using merged client payload room data for "${room.title || roomId}" (movie: ${room.movie_id || "primary"})`,
      );
    }

    if (!room) {
      console.error(
        `[orchestrate-media] Room ${roomId} not found in DB or payload`,
      );
      return new Response(
        JSON.stringify({
          error: "Room not found or unauthorized",
          receivedRoomId: roomId,
        }),
        {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // The room's story_turns rows belong to its original movie. Other short
    // movies have the same scene numbers, so they must use their own turns.
    const isPrimaryMovie =
      (targetMovieId || room.movie_id || roomId) === roomId;

    // Server-saved movie format overrides stale client and parent-room settings.
    const { data: savedMovieFormat, error: savedMovieFormatError } = await supabase
      .from("micro_scene_stories").select("project_type, scene_clips")
      .eq("room_id", roomId).eq("movie_id", targetMovieId || roomId).maybeSingle();
    if (savedMovieFormatError) throw savedMovieFormatError;
    if (savedMovieFormat?.project_type) room.project_type = savedMovieFormat.project_type;
    const isFriendScene = room.project_type === "friend_scene";
    const sceneSeconds = 5;
    const isFriendsHighlights = room.project_type === "friends_highlights";
    const snapshotSceneCount = room.scene_count;
    const totalScenes = isFriendScene ? 4 : isFriendsHighlights
      ? Number.isInteger(snapshotSceneCount) && snapshotSceneCount >= 1 && snapshotSceneCount <= 6
        ? snapshotSceneCount
        : 3
      : snapshotSceneCount === 4 ? 4 : 3;
    const sourceVideoExpiresAt =
      room.video_expires_at ||
      new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // A clean download is rendered only after the save choice has reserved one
    // credit in generationGuard. It does not replace the watermarked master.
    if (body.exportClean === true || body.exportWatermarked === true) {
      let movieId = targetMovieId || roomId;
      const requestedClips = Array.isArray(body.clipUrls) ? body.clipUrls : [];
      const movieIdPattern = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|movie_[a-zA-Z0-9_-]{1,80})$/i;
      const { data: requestedExportStory, error: exportStoryError } = await supabase
        .from("micro_scene_stories")
        .select("movie_id, movie_analysis, blueprint, intro_image_url, outro_image_url, epilogue, scene_clips, created_by, intro_title_edited_by, epilogue_edited_by")
        .eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
      if (exportStoryError) throw exportStoryError;
      let exportStory = requestedExportStory;
      // A stale client can submit an old movie ID. If this room has exactly
      // one saved movie, it is unambiguous to recover that movie's own source
      // record instead of rejecting clips that are still present in storage.
      if (body.exportClean === true && !exportStory) {
        const { data: roomMovies, error: roomMoviesError } = await supabase
          .from("micro_scene_stories")
          .select("movie_id, movie_analysis, blueprint, intro_image_url, outro_image_url, epilogue, scene_clips, created_by, intro_title_edited_by, epilogue_edited_by")
          .eq("room_id", roomId)
          .limit(2);
        if (roomMoviesError) throw roomMoviesError;
        if (roomMovies?.length === 1 && typeof roomMovies[0].movie_id === "string") {
          movieId = roomMovies[0].movie_id;
          exportStory = roomMovies[0];
          console.warn(
            `[orchestrate-media] Clean export recovered the sole saved movie record for room ${roomId}`,
          );
        }
      }
      const allowedPath = `/rooms/${roomId}/movies/${movieId}/`;
      const savedScenesByIndex = new Map<number, string>();
      const sceneAuthorsByIndex = new Map<number, string>();
      for (const [sceneKey, scene] of Object.entries(exportStory?.scene_clips || {})) {
        const sceneIndex = Number((scene as any)?.turn_index) || Number(sceneKey);
        const clipUrl = (scene as any)?.clip_video_url;
        if (Number.isInteger(sceneIndex) && sceneIndex >= 1 &&
            typeof clipUrl === "string" && clipUrl) {
          savedScenesByIndex.set(sceneIndex, clipUrl);
          if (typeof (scene as any)?.user_id === "string") {
            sceneAuthorsByIndex.set(sceneIndex, (scene as any).user_id);
          }
        }
      }
      if (movieId === roomId) {
        const { data: primaryTurns, error: primaryTurnsError } = await supabase
          .from("story_turns")
          .select("turn_index, user_id, clip_video_url")
          .eq("room_id", roomId);
        if (primaryTurnsError) throw primaryTurnsError;
        for (const turn of primaryTurns || []) {
          if (typeof turn.user_id === "string") {
            sceneAuthorsByIndex.set(turn.turn_index, turn.user_id);
          }
          if (typeof turn.clip_video_url === "string" && turn.clip_video_url) {
            savedScenesByIndex.set(turn.turn_index, turn.clip_video_url);
          }
        }
      }
      if (movieId === roomId && Array.isArray(room.block_video_urls)) {
        room.block_video_urls.forEach((url: unknown, index: number) => {
          if (typeof url === "string" && url && !savedScenesByIndex.has(index + 1)) {
            savedScenesByIndex.set(index + 1, url);
          }
        });
      }
      const savedSceneIndices = [...savedScenesByIndex.keys()].sort((a, b) => a - b);
      const canonicalClips = savedSceneIndices.map((index) => savedScenesByIndex.get(index)!);
      const callerClient = createClient(
        supabaseUrl,
        Deno.env.get("SUPABASE_ANON_KEY") || "",
        { global: { headers: { Authorization: `Bearer ${accessToken}` } } },
      );
      const { data: hiddenIdsData, error: hiddenIdsError } = await callerClient.rpc(
        "get_hidden_crew_members",
        { p_room_id: roomId },
      );
      if (hiddenIdsError || !Array.isArray(hiddenIdsData)) {
        return Response.json({ error: "Could not verify crew content visibility. Apply pending crew visibility migrations and try again." },
          { status: 503, headers: corsHeaders });
      }
      const hiddenMemberIds = new Set<string>(hiddenIdsData);
      const visibleCanonicalClips = savedSceneIndices
        .filter((index) => {
          const authorId = sceneAuthorsByIndex.get(index);
          return hiddenMemberIds.size === 0 ||
            (Boolean(authorId) && !hiddenMemberIds.has(authorId!));
        })
        .map((index) => savedScenesByIndex.get(index)!);
      const visibleCanonicalSet = new Set(visibleCanonicalClips);
      const canonicalSetIsComplete = canonicalClips.length > 1 &&
        canonicalClips.length <= 6 &&
        savedSceneIndices.every((index, position) => index === position + 1);
      // The client can hold stale URLs or an incomplete clip list after a
      // re-stitch. For a complete multi-scene clean export, use this movie's
      // contiguous saved scene records as the source of truth. Room-level
      // scene_count can lag behind a movie's own saved scene records.
      const clips = body.exportClean === true && canonicalSetIsComplete
        ? visibleCanonicalClips
        : requestedClips.filter((url: unknown): url is string =>
          typeof url === "string" && visibleCanonicalSet.has(url),
        );
      const storedMovieSceneUrls = new Set(
        [...canonicalClips, ...(Array.isArray(room.block_video_urls) ? room.block_video_urls : [])]
          .filter((url: unknown): url is string => typeof url === "string"),
      );
      const sourceBases = [
        Deno.env.get("R2_PUBLIC_URL"), Deno.env.get("R2_LEGACY_PUBLIC_URL"),
        `${supabaseUrl}/storage/v1/object/public/story-media`,
      ].filter(Boolean).map((base) => base!.replace(/\/$/, ""));
      const isOwnedSource = (url: unknown): boolean => {
        if (typeof url !== "string") return false;
        try {
          const parsedUrl = new URL(url);
          if (parsedUrl.protocol !== "https:") return false;
          const path = parsedUrl.pathname;
          const isConfiguredStorageUrl = sourceBases.some((base) => url.startsWith(`${base}/`));
          const isStoredRoomScene = storedMovieSceneUrls.has(url) &&
            path.includes(`/rooms/${roomId}/`) && /\/scene_\d+_[^/]+\.mp4$/i.test(path);
          if (!isConfiguredStorageUrl && !isStoredRoomScene) return false;
          const belongsToMovieFolder = path.startsWith(allowedPath) || path.includes(allowedPath);
          const belongsToPrimaryRoomFolder = movieId === roomId &&
            /\/(?:scene_\d+_|master_film_)/.test(path) &&
            path.includes(`/rooms/${roomId}/`);
          // Older independent movies could publish their scene under the
          // primary movie's folder. Accept only URLs persisted on this movie's
          // own scene row, and only when the object is still in this room.
          return belongsToMovieFolder || belongsToPrimaryRoomFolder || isStoredRoomScene;
        } catch { return false; }
      };
      const invalidSourceClipIndices = clips
        .map((url: unknown, index: number) => isOwnedSource(url) ? null : index + 1)
        .filter((index: number | null): index is number => index !== null);
      const validationIssues: string[] = [];
      if (!movieIdPattern.test(movieId)) validationIssues.push("invalid_movie_id");
      if (clips.length < 1 || clips.length > 6) validationIssues.push("invalid_clip_count");
      if (body.exportWatermarked === true && clips.length !== 1) validationIssues.push("watermarked_export_requires_one_clip");
      if (invalidSourceClipIndices.length > 0) validationIssues.push("unverified_source_clips");
      if (validationIssues.length > 0) {
        console.warn("[orchestrate-media] Clean export rejected before Modal worker", {
          roomId,
          movieId,
          requestedClipCount: requestedClips.length,
          savedSceneCount: canonicalClips.length,
          selectedClipCount: clips.length,
          canonicalSetIsComplete,
          invalidSourceClipIndices,
          validationIssues,
        });
        return Response.json({
          error: `Clean export validation failed before the Modal worker (${validationIssues.join(", ")}; saved scenes: ${canonicalClips.length}; requested clips: ${requestedClips.length}; selected clips: ${clips.length}; invalid source positions: ${invalidSourceClipIndices.join(",") || "none"}).`,
        }, { status: 400, headers: corsHeaders });
      }
      const { data: usage, error: usageError } = await supabase
        .from("movie_stitch_usage")
        .select("successful_stitches")
        .eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
      if (usageError) throw usageError;
      if (body.exportClean === true && clips.length > 1 && !usage?.successful_stitches && !(movieId === roomId && room.final_stitch_at)) {
        return Response.json({ error: "Stitch the watermarked master before saving a clean copy." }, { status: 400, headers: corsHeaders });
      }
      if (body.exportClean === true && clips.length === 1 &&
          /(?:_watermarked|\/watermarked_)/i.test(clips[0])) {
        return Response.json({ error: "The original scene clip is required for a clean save." }, { status: 400, headers: corsHeaders });
      }
      if (clips.length === 1 && body.exportClean === true) {
        // Scene sources are already clean. The metered guard charges for access
        // to the clean save; re-encoding would shorten the generated scene.
        return Response.json({ success: true, exportUrl: clips[0] }, { headers: corsHeaders });
      }
      const modalRes = await fetch(modalFfmpegWebhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          internal_stitch_key: Deno.env.get("MODAL_STITCH_SHARED_SECRET") || Deno.env.get("R2_SECRET_ACCESS_KEY") || "",
          room_id: roomId, movie_id: movieId,
          project_type: room.project_type || "micro_scene",
          video_clip_urls: await Promise.all(clips.map(getStitchDownloadUrl)),
          intro_image_url: !hiddenMemberIds.has(exportStory?.intro_title_edited_by || exportStory?.created_by || room.created_by || "") && exportStory?.intro_image_url
            ? await getStitchDownloadUrl(exportStory.intro_image_url) : null,
          outro_image_url: !hiddenMemberIds.has(exportStory?.epilogue_edited_by || exportStory?.created_by || room.created_by || "") && exportStory?.outro_image_url
            ? await getStitchDownloadUrl(exportStory.outro_image_url) : null,
          title_text: exportStory?.movie_analysis?.intro_title || exportStory?.movie_analysis?.movie_title || exportStory?.blueprint?.title || room.title,
          epilogue_text: exportStory?.movie_analysis?.outro_moral || exportStory?.epilogue || "",
          genre: exportStory?.blueprint?.genre || room.genre || "Cinematic",
          master_audio_url: isFriendScene ? "" : body.audioUrl || room.final_song_url || "",
          supabase_url: supabaseUrl, service_role_key: supabaseServiceKey,
          access_token: req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "",
          is_watermarked: body.exportWatermarked === true, export_only: true,
          preserve_single_scene: clips.length === 1,
        }),
      });
      const modalData = await modalRes.json().catch(() => ({}));
      const exportUrl = modalData.master_video_url;
      if (!modalRes.ok || modalData.success !== true || typeof exportUrl !== "string" || !isR2PublicUrl(exportUrl)) {
        return Response.json({ error: "Could not prepare the video. Any reserved credit was refunded." }, { status: 502, headers: corsHeaders });
      }
      return Response.json({ success: true, exportUrl }, { headers: corsHeaders });
    }

    if (storedProjectType === "friends_highlights" ||
        room.project_type === "friends_highlights") {
      return Response.json(
        {
          error: "Video generation is available for Micro-Scene and Friend-Scene movies. Existing Friends Highlights clips can still be watched and exported.",
        },
        { status: 410, headers: corsHeaders },
      );
    }

    // 2. Fetch Turns (strictly prioritize client payload turns for the active movie being directed)
    let allTurns: TurnData[] = [];

    if (Array.isArray(bodyTurns) && bodyTurns.length > 0) {
      allTurns = bodyTurns;
      console.log(
        `🎬 [orchestrate-media] Using ${allTurns.length} client payload turns for active movie`,
      );
    } else if (isUuid && isPrimaryMovie) {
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

    if (isFriendScene) {
      const scenes = new Map<number, TurnData>(
        Object.values(savedMovieFormat?.scene_clips || {}).map((turn: any) => [turn.turn_index, turn]),
      );
      for (const turn of allTurns) {
        const saved = scenes.get(turn.turn_index);
        scenes.set(turn.turn_index, isFinal && saved?.clip_video_url ? saved : turn);
      }
      allTurns = [...scenes.values()].sort((a, b) => a.turn_index - b.turn_index);
    }

    if (allTurns.length === 0) {
      return new Response(
        JSON.stringify({ error: "No scene turns found for this room" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // =========================================================================
    // FAST PATH: Explicit Master Stitch Request (isFinal === true)
    // Avoids re-generating any video scene! Directly concatenates existing clips.
    // =========================================================================
    if (isFinal === true) {
      if (bodyRoom?.project_type === "friends_highlights" ||
          (bodyRoom?.project_type == null && isFriendsHighlights)) {
        return Response.json(
          { error: "Final stitching is available for Micro-Scene and Friend-Scene movies." },
          { status: 400, headers: corsHeaders },
        );
      }
      console.log(
        `🎬 [orchestrate-media] Final Stitch Request for room ${roomId}...`,
      );

      // Collect this movie's scenes in order. Older movies default to three.
      const roomBlocks = Array.isArray(room.block_video_urls)
        ? room.block_video_urls
        : [];
      let finalSongUrl =
        room.final_song_url ||
        "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3";
      let masterVideoUrl: string | null = null;
      let stitchFailureReason = "The video stitch could not be completed. Please try again.";
      const isWatermarked = true;

      const movieId = targetMovieId || roomId;
      const { data: movieStory, error: movieStoryError } = await supabase
        .from("micro_scene_stories")
        .select("movie_analysis, blueprint, intro_image_url, outro_image_url, epilogue, created_by, intro_title_edited_by, epilogue_edited_by")
        .eq("room_id", roomId).eq("movie_id", movieId).maybeSingle();
      if (movieStoryError) throw movieStoryError;
      const callerClient = createClient(
        supabaseUrl,
        Deno.env.get("SUPABASE_ANON_KEY") || "",
        { global: { headers: { Authorization: `Bearer ${accessToken}` } } },
      );
      const { data: hiddenIdsData, error: hiddenIdsError } = await callerClient.rpc(
        "get_hidden_crew_members",
        { p_room_id: roomId },
      );
      if (hiddenIdsError || !Array.isArray(hiddenIdsData)) {
        console.error("Could not verify hidden crew content before stitching:", hiddenIdsError);
        return new Response(
          JSON.stringify({ error: "Could not verify crew content visibility. Apply pending crew visibility migrations and try again." }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      const hiddenMemberIds = new Set<string>(hiddenIdsData);
      const storyCreatorId = movieStory?.created_by || room.created_by || "";
      // Story cards are rendered as a pair; omit the pair if either author is hidden.
      const includeStoryCards =
        !hiddenMemberIds.has(movieStory?.intro_title_edited_by || storyCreatorId) &&
        !hiddenMemberIds.has(movieStory?.epilogue_edited_by || storyCreatorId);
      if (includeStoryCards && movieStory && (!movieStory.intro_image_url || !movieStory.outro_image_url)) {
        return Response.json({ error: "The intro and epilogue must be ready before stitching." },
          { status: 409, headers: corsHeaders });
      }

      // Preserve scene order and omit clips whose author is hidden in this crew.
      // Legacy room arrays lack author metadata, so only use them when there are
      // no hidden members to account for.
      const allClipUrls: string[] = [];
      const includedSceneIndices: number[] = [];
      Array.from({ length: totalScenes }, (_, bi) => {
        const turn = allTurns.find((item) => item.turn_index === bi + 1);
        const clipUrl = turn?.user_id
          ? hiddenMemberIds.has(turn.user_id)
            ? ""
            : turn.clip_video_url || ""
          : hiddenMemberIds.size === 0
            ? roomBlocks[bi] || ""
            : "";
        if (clipUrl) {
          allClipUrls.push(clipUrl);
          includedSceneIndices.push(bi + 1);
        }
      });
      if (allClipUrls.length === 0) {
        return new Response(
          JSON.stringify({ error: "There are no visible scene clips to stitch." }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { data: stitchReservation, error: reservationError } = await supabase.rpc("reserve_movie_stitch", {
        p_room_id: roomId, p_movie_id: movieId, p_request_id: body.requestId,
      });
      if (reservationError) throw reservationError;
      if (!stitchReservation?.accepted) {
        const limitReached = stitchReservation?.status === "limit_reached";
        return Response.json({ error: limitReached
          ? "This short movie has used all 5 free re-stitches."
          : "A stitch is already in progress for this short movie." },
          { status: limitReached ? 403 : 429, headers: corsHeaders });
      }

      if (modalFfmpegWebhook) {
        try {
          const workerClipUrls = await Promise.all(
            allClipUrls.map(getStitchDownloadUrl),
          );
          const introImageUrl = includeStoryCards && movieStory?.intro_image_url
            ? await getStitchDownloadUrl(movieStory.intro_image_url) : null;
          const outroImageUrl = includeStoryCards && movieStory?.outro_image_url
            ? await getStitchDownloadUrl(movieStory.outro_image_url) : null;
          console.log(
            `⚡ Calling Modal FFmpeg worker at: ${modalFfmpegWebhook} (watermarked: ${isWatermarked})`,
          );
          const modalRes = await fetch(modalFfmpegWebhook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              internal_stitch_key: Deno.env.get("MODAL_STITCH_SHARED_SECRET") || Deno.env.get("R2_SECRET_ACCESS_KEY") || "",
              room_id: roomId,
              movie_id: targetMovieId || room?.movie_id || roomId,
              project_type: room.project_type || "micro_scene",
              video_clip_urls: workerClipUrls,
              intro_image_url: introImageUrl,
              outro_image_url: outroImageUrl,
              intro_card_jpeg_base64: includeStoryCards
                ? storyCardImages?.introJpegBase64 || null
                : null,
              outro_card_jpeg_base64: includeStoryCards
                ? storyCardImages?.outroJpegBase64 || null
                : null,
              title_text: movieStory?.movie_analysis?.intro_title || movieStory?.movie_analysis?.movie_title || movieStory?.blueprint?.title || room.title,
              epilogue_text: movieStory?.movie_analysis?.outro_moral || movieStory?.epilogue || "",
              genre: movieStory?.blueprint?.genre || room.genre || "Cinematic",
              master_audio_url: isFriendScene ? "" : finalSongUrl,
              supabase_url: supabaseUrl,
              service_role_key: supabaseServiceKey,
              access_token: req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "",
              is_watermarked: isWatermarked,
            }),
          });

          if (modalRes.ok) {
            const modalData = await modalRes.json();
            const stitchedUrl =
              modalData.master_video_url || modalData.output_url;
            if (
              modalData.success === true &&
              typeof stitchedUrl === "string" &&
              isR2PublicUrl(stitchedUrl) &&
              !allClipUrls.includes(stitchedUrl)
            ) {
              masterVideoUrl = stitchedUrl;
              console.log(
                `✅ Modal FFmpeg stitched successfully: ${masterVideoUrl}`,
              );
            } else {
              console.warn("Modal stitch worker reported failure:", modalData.error || modalData);
              if (/timed out/i.test(String(modalData.error || ""))) {
                stitchFailureReason = "A scene clip timed out while downloading. Please try stitching again.";
              }
            }
          } else {
            console.warn(
              `Modal stitch worker returned HTTP ${modalRes.status}:`,
              await modalRes.text(),
            );
          }
        } catch (modalErr) {
          console.warn(
            "Modal FFmpeg worker error:",
            modalErr,
          );
        }
      }

      if (!masterVideoUrl) {
        await supabase.rpc("settle_movie_stitch", {
          p_room_id: roomId, p_movie_id: movieId, p_request_id: body.requestId, p_success: false,
        });
        return new Response(
          JSON.stringify({ error: stitchFailureReason }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { data: stitchCount, error: settleError } = await supabase.rpc("settle_movie_stitch", {
        p_room_id: roomId, p_movie_id: movieId, p_request_id: body.requestId, p_success: true,
      });
      if (settleError || typeof stitchCount !== "number") throw settleError || new Error("Could not record the stitch");

      // Persist every movie's master before acknowledging completion. A user's
      // device may be suspended or gone by the time Modal finishes stitching.
      const { error: finalCutError } = await supabase.from("micro_scene_stories").update({
        final_cut: {
          master_video_url: masterVideoUrl, final_video_url: masterVideoUrl,
          master_watermarked_url: isWatermarked ? masterVideoUrl : null,
          is_watermarked: isWatermarked, final_stitch_at: new Date().toISOString(),
          final_stitch_scene_indices: includedSceneIndices,
          final_stitch_includes_story_cards: includeStoryCards && Boolean(movieStory?.intro_image_url && movieStory?.outro_image_url),
          restitches_used: Math.max(0, stitchCount - 1),
        },
      }).eq("room_id", roomId).eq("movie_id", movieId);
      if (finalCutError) throw finalCutError;

      // The source clip expiry remains separate from the master's 90-day expiry.
      const isPrimaryRoomMovie = movieId === roomId;
      if (isUuid && isPrimaryRoomMovie) {
        try {
          await supabase
            .from("story_rooms")
            .update({
              status: "completed",
              final_video_url: masterVideoUrl,
              master_video_url: masterVideoUrl,
              master_watermarked_url: isWatermarked
                ? masterVideoUrl
                : room.master_watermarked_url || null,
              is_watermarked: isWatermarked,
              video_expires_at: sourceVideoExpiresAt,
              video_expired: false,
              final_stitch_at: new Date().toISOString(),
              final_stitch_includes_story_cards: includeStoryCards && Boolean(movieStory?.intro_image_url && movieStory?.outro_image_url),
              final_stitch_scene_indices: includedSceneIndices,
              block_video_urls: allClipUrls,
              active_claim_scene_index: null,
              active_claim_user_id: null,
              active_claim_username: null,
              active_claim_expires_at: null,
            })
            .eq("id", roomId);
        } catch (e) {
          console.warn(
            "[orchestrate-media] Completed status update warning:",
            e,
          );
        }
      }

      return new Response(
        JSON.stringify({
          success: true,
          isFinal: true,
          movieId,
          masterVideoUrl,
          masterWatermarkedUrl: isWatermarked ? masterVideoUrl : null,
          is_watermarked: isWatermarked,
          restitchesUsed: Math.max(0, stitchCount - 1),
          videoExpiresAt: sourceVideoExpiresAt,
          allClipUrls,
          includedSceneIndices,
          finalStitchIncludesStoryCards: includeStoryCards && Boolean(movieStory?.intro_image_url && movieStory?.outro_image_url),
          status: "completed",
          message: "Master film rendered via Modal FFmpeg",
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Determine target turn to process:
    // Every project type renders scene turns at the configured scene duration.
    let currentBlockTurns: TurnData[] = [];
    let startTurnIdx = 0;
    let targetTurnNumber = turnIndex || (allTurns ? allTurns.length : 1);

    targetTurnNumber = turnIndex || allTurns.length;
    if (targetTurnNumber < 1 || targetTurnNumber > totalScenes) {
      return new Response(
        JSON.stringify({ error: `Only Scenes 1 through ${totalScenes} can be rendered in this short movie.` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    startTurnIdx = targetTurnNumber - 1;
    const targetTurn =
      allTurns.find((t: TurnData) => t.turn_index === targetTurnNumber) ||
      (isFriendsHighlights ? null : allTurns[allTurns.length - 1]);
    if (!targetTurn) {
      return Response.json(
        { error: `Scene ${targetTurnNumber} is unavailable for rendering.` },
        { status: 400, headers: corsHeaders },
      );
    }
    currentBlockTurns = [targetTurn];
    const { data: sceneStory, error: sceneStoryError } = await supabase.from("micro_scene_stories")
      .select("movie_analysis, blueprint, intro_image_url, scene_clips, created_by")
      .eq("room_id", roomId).eq("movie_id", targetMovieId || roomId).maybeSingle();
    if (sceneStoryError) throw sceneStoryError;
    const visibilityClient = createClient(
      supabaseUrl,
      Deno.env.get("SUPABASE_ANON_KEY") || "",
      { global: { headers: { Authorization: `Bearer ${accessToken}` } } },
    );
    const { data: hiddenAuthors, error: hiddenAuthorsError } = await visibilityClient.rpc(
      "get_hidden_crew_members",
      { p_room_id: roomId },
    );
    if (hiddenAuthorsError || !Array.isArray(hiddenAuthors)) {
      throw new Error("Could not verify crew content visibility. Please try again.");
    }
    const hiddenAuthorIds = new Set<string>(hiddenAuthors);
    if (
      (targetTurn.user_id && hiddenAuthorIds.has(targetTurn.user_id)) ||
      (sceneStory?.created_by && hiddenAuthorIds.has(sceneStory.created_by))
    ) {
      return Response.json(
        { error: "This scene is hidden because of a report or block." },
        { status: 403, headers: corsHeaders },
      );
    }
    if (isFriendScene && !sceneStory?.intro_image_url) throw new Error("Friend-Scene needs its intro photo before rendering.");
    const movieAnalysis = sceneStory?.movie_analysis;
    const movieScene = movieAnalysis?.[MOVIE_SCENE_KEYS[targetTurnNumber - 1]];
    const sceneBeat = sceneStory?.blueprint?.scenePlan?.[targetTurnNumber - 1]?.beat;
    // Never use the shared movie's legacy picture or a client-supplied user ID.
    const localComposition = targetTurn.reference_composition?.pipeline_version === 2;
    // New clients keep the original on-device. Only the moderated final
    // composite is uploaded to the owner's private storage folder.
    const personal = localComposition ? { data: null, error: null }
      : await supabase.from("personal_scene_pictures").select("storage_path")
        .eq("user_id", actor.user.id).eq("room_id", roomId).eq("movie_id", targetMovieId || roomId).maybeSingle();
    if (personal.error) throw personal.error;
    let privateReferenceUrl: string | null = null;
    const privatePath = targetTurn.reference_composition?.reference_path;
    if (targetTurn.reference_composition) {
      if ((!localComposition && !personal.data) || !privatePath?.startsWith(`${actor.user.id}/${roomId}/`) ||
          privatePath.includes("..") || !/\/[0-9a-f-]{36}\.jpg$/i.test(privatePath)) {
        throw new Error("Prepare your own private picture again before rendering.");
      }
      const signed = await supabase.storage.from("personal-scene-pictures").createSignedUrl(privatePath, 3600);
      if (signed.error) throw signed.error;
      privateReferenceUrl = signed.data.signedUrl;
    }
    const { imageUrl: introSceneReferenceUrl, isComposite: isComposedIntroReference } = resolveIntroSceneReference({
      enabled: !isFriendsHighlights && (targetTurnNumber === 1 || isFriendScene),
      introImageUrl: typeof sceneStory?.intro_image_url === "string" ? sceneStory.intro_image_url : null,
      personImageUrl: localComposition ? targetTurn.reference_composition!.person_image_url : personal.data?.storage_path || null,
      references: privateReferenceUrl ? [privateReferenceUrl] : targetTurn.reference_image_urls,
      composition: targetTurn.reference_composition,
      isManagedReference: (url) => Boolean(privateReferenceUrl && url === privateReferenceUrl),
    });
    const compositeCharacterAnchor = "Use the combined reference as the exact starting frame. Preserve the person's facial features, hairstyle, skin tone, clothing, and identity, and preserve the generated background's setting, lighting, colors, and composition. Animate the person already present; do not add a duplicate person.";
    const storyContext = movieAnalysis ? [
      `Movie: ${movieAnalysis.movie_title}`,
      `Intro hook: ${movieAnalysis.intro_hook}`,
      `Scene: ${movieScene?.title || ""}. ${movieScene?.visual_description || ""}`,
      `Movie lesson: ${movieAnalysis.outro_moral}`,
    ].join(". ").slice(0, 1800) : sceneStory ? [
      `Premise: ${sceneStory.blueprint?.premise || ""}`,
      `Scene ${targetTurnNumber} beat: ${sceneBeat || ""}`,
      `Ending target: ${sceneStory.blueprint?.endingTarget || ""}`,
      `World rules: ${Array.isArray(sceneStory.blueprint?.worldRules) ? sceneStory.blueprint.worldRules.join("; ") : ""}`,
    ].join(". ").slice(0, 1800) : "";

    const friendsScenePhoto = isFriendsHighlights
      ? targetTurn.reference_image_urls?.[0] ||
        (bodyRoom?.target_scene_index === targetTurnNumber
          ? bodyRoom?.character_a_url
          : null)
      : null;
    if (isFriendsHighlights &&
        (typeof friendsScenePhoto !== "string" ||
          !friendsScenePhoto.startsWith("https://") ||
          /dicebear\.com|unsplash\.com|last_frame|\/frames\/|thumbnail|frame_|extracted|scene_frame/i.test(friendsScenePhoto))) {
      return Response.json(
        { error: `Take a valid photo for Friend ${targetTurnNumber} before rendering.` },
        { status: 400, headers: corsHeaders },
      );
    }

    // =========================================================================
    // 3-LAYER CONTENT MODERATION (Obscenity + OpenAI Moderation + GPT-5.6-Luna)
    // =========================================================================
    const isFriendsScene2Plus = isFriendsHighlights && targetTurnNumber > 1;
    const charADesc = isFriendsScene2Plus
      ? bodyRoom?.character_a_desc?.trim() || ""
      : (room.character_a_desc || bodyRoom?.character_a_desc)?.trim() || "";
    const charBDesc = isFriendsScene2Plus
      ? bodyRoom?.character_b_desc?.trim() || ""
      : (room.character_b_desc || bodyRoom?.character_b_desc)?.trim() || "";
    const promptToCheck = [
      targetTurn?.scene_text,
      targetTurn?.shot_1_subject,
      targetTurn?.shot_1_action,
      targetTurn?.shot_1_dialogue,
      charADesc ? `Character 1 appearance: ${charADesc}` : "",
      charBDesc ? `Character 2 appearance: ${charBDesc}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    console.log(
      `🛡️ [orchestrate-media] Running 3-layer content moderation on Scene ${targetTurnNumber}...`,
    );

    // Layer 1: Obscenity Library Filter
    const l1Result = checkLayer1Obscenity(promptToCheck);
    if (!l1Result.passed) {
      console.warn(
        `🛑 [orchestrate-media] Layer 1 (Obscenity) violation: ${l1Result.reason}`,
      );
      return new Response(
        JSON.stringify({
          error: "content_policy_violation",
          layer: 1,
          layerName: "Layer 1: Obscenity Filter",
          reason:
            l1Result.reason ||
            "Prompt contains prohibited profanity or vulgar language.",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Layer 2: OpenAI Moderation API (threshold lowered to 0.20 for suggestive physical contact)
    const l2Result = await checkLayer2OpenAiModeration(
      promptToCheck,
      openAiKey,
    );
    if (!l2Result.passed) {
      console.warn(
        `🛑 [orchestrate-media] Layer 2 (OpenAI Moderation) violation: ${l2Result.reason}`,
      );
      return new Response(
        JSON.stringify({
          error: "content_policy_violation",
          layer: 2,
          layerName: "Layer 2: OpenAI Moderation API",
          reason:
            l2Result.reason ||
            "Prompt flagged for sexual or suggestive content.",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Layer 3: OpenAI GPT-5.6-Luna LLM Safety Review
    const l3Result = await checkLayer3LlmSafety(promptToCheck, openAiKey);
    if (!l3Result.passed) {
      console.warn(
        `🛑 [orchestrate-media] Layer 3 (GPT-5.6-Luna) violation: ${l3Result.reason}`,
      );
      return new Response(
        JSON.stringify({
          error: "content_policy_violation",
          layer: 3,
          layerName: "Layer 3: GPT-5.6-Luna Safety Review",
          reason:
            l3Result.reason ||
            "Prompt flagged for suggestive physical contact or sexual content.",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    console.log(
      `✅ [orchestrate-media] All 3 moderation layers passed! Proceeding to Minimax video generation.`,
    );

    console.log(
      `🎬 [orchestrate-media] ${isFriendsHighlights ? "Friends Highlights" : "Micro-Scene"} "${room.title}" - Generating Scene ${targetTurnNumber}/${totalScenes} (${sceneSeconds}s Cut)`,
    );

    // The outer request guard reserves credits before any generation work.

    // Update status to generating_media in DB if room exists
    if (isUuid) {
      try {
        await supabase
          .from("story_rooms")
          .update({
            status: "generating_media",
            current_block_index: 1,
          })
          .eq("id", roomId);
      } catch (err) {
        console.warn("[orchestrate-media] Status update warning:", err);
      }
    }

    // Validate whether a URL points to a real, valid photographic reference (disallow cartoon bots & generic unsplash placeholders)
    const isRealPhotoUrl = (url: any): boolean => {
      if (!url || typeof url !== "string") return false;
      const trimmed = url.trim();
      if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://"))
        return false;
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
        if (
          item &&
          typeof item === "object" &&
          item.url &&
          typeof item.url === "string"
        )
          return item.url.trim();
      }
      return null;
    };

    // Find any real photo avatar attached to turn author or room members (ignoring cartoon robots)
    const firstAuthorAvatar =
      allTurns
        .map((t: any) => t.author_profile?.avatar_url)
        .find((u: any) => isRealPhotoUrl(u)) ||
      room.members
        ?.map((m: any) => m.profile?.avatar_url)
        .find((u: any) => isRealPhotoUrl(u)) ||
      null;

    const isFrameScreenshotUrl = (url: any): boolean => {
      if (!url || typeof url !== "string") return false;
      const u = url.trim();
      return (
        u.includes("last_frame") ||
        u.includes("frames/") ||
        u.includes("thumbnail") ||
        u.includes("frame_") ||
        u.includes("extracted") ||
        u.includes("scene_frame")
      );
    };

    const rawCharA = introSceneReferenceUrl || (isFriendsScene2Plus
      ? (typeof bodyRoom?.character_a_url === "string" &&
          !isFrameScreenshotUrl(bodyRoom.character_a_url) &&
          bodyRoom.character_a_url.trim()) ||
        getRefImg(bodyRoom?.reference_images, 0) ||
        (typeof room.character_a_url === "string" &&
          !isFrameScreenshotUrl(room.character_a_url) &&
          room.character_a_url.trim()) ||
        getRefImg(room.reference_images, 0) ||
        (targetTurn?.reference_image_urls &&
          targetTurn.reference_image_urls[0] &&
          !isFrameScreenshotUrl(targetTurn.reference_image_urls[0]) &&
          targetTurn.reference_image_urls[0].trim()) ||
        null
      : (isFriendsHighlights &&
          typeof room.original_character_a_url === "string" &&
          room.original_character_a_url.trim()) ||
        (isFriendsHighlights &&
          typeof bodyRoom?.original_character_a_url === "string" &&
          bodyRoom.original_character_a_url.trim()) ||
        (typeof room.character_a_url === "string" &&
          (!isFriendsHighlights ||
            !isFrameScreenshotUrl(room.character_a_url)) &&
          room.character_a_url.trim()) ||
        getRefImg(room.reference_images, 0) ||
        (typeof bodyRoom?.character_a_url === "string" &&
          (!isFriendsHighlights ||
            !isFrameScreenshotUrl(bodyRoom.character_a_url)) &&
          bodyRoom.character_a_url.trim()) ||
        getRefImg(bodyRoom?.reference_images, 0) ||
        (typeof room.original_character_a_url === "string" &&
          room.original_character_a_url.trim()) ||
        (typeof bodyRoom?.original_character_a_url === "string" &&
          bodyRoom.original_character_a_url.trim()) ||
        firstAuthorAvatar ||
        null);

    // Friends Highlights must use the image submitted for this scene. Do not
    // silently reuse a previous scene's photo or the author's profile avatar.
    const characterA = isFriendsHighlights
      ? isRealPhotoUrl(friendsScenePhoto) &&
          !isFrameScreenshotUrl(friendsScenePhoto)
        ? friendsScenePhoto
        : null
      : isRealPhotoUrl(rawCharA) ? rawCharA : null;
    const isIntroSceneReference = Boolean(
      !isFriendsHighlights && (targetTurnNumber === 1 || isFriendScene) && characterA &&
      sceneStory?.intro_image_url === characterA,
    );

    if (isFriendsHighlights && !characterA) {
      throw new Error(
        "Friends Highlights requires a valid reference photo for this scene. Take a photo and try again.",
      );
    }

    const rawCharB = isFriendsScene2Plus
      ? (typeof bodyRoom?.character_b_url === "string" &&
          bodyRoom.character_b_url.trim()) ||
        getRefImg(bodyRoom?.reference_images, 1) ||
        (typeof room.character_b_url === "string" &&
          room.character_b_url.trim()) ||
        getRefImg(room.reference_images, 1) ||
        null
      : (typeof room.character_b_url === "string" &&
          room.character_b_url.trim()) ||
        getRefImg(room.reference_images, 1) ||
        (typeof bodyRoom?.character_b_url === "string" &&
          bodyRoom.character_b_url.trim()) ||
        getRefImg(bodyRoom?.reference_images, 1) ||
        null;

    const characterB = isRealPhotoUrl(rawCharB) ? rawCharB : null;

    for (const referenceUrl of [characterA, characterB].filter(Boolean)) {
      // This exact URL was signed above from the authenticated owner's private
      // upload. Private originals and composites are moderated on upload and
      // their rotating signed URLs must never enter the public-image registry.
      if (isComposedIntroReference && referenceUrl === privateReferenceUrl) continue;
      const checked = await supabase.rpc("get_image_publication_access", { p_url: referenceUrl });
      if (checked.error || checked.data !== true) throw new Error("Photo safety check required. Update the app and upload your photo again.");
    }

    const hasCharacters = Boolean(characterA || characterB);

    console.log(`🎬 [orchestrate-media] Character references loaded:`);
    console.log(`- Character 1 (A): ${characterA || "none"}`);
    console.log(`- Character 2 (B): ${characterB || "none"}`);

    // =========================================================================
    // STAGE 1: Prompt Optimization with Narrative Continuity
    // =========================================================================
    console.log(`[Stage 1] Generating video prompts with narrative continuity`);

    let videoPrompts: string[] = [];

    const expandShorthand = (text: string) => {
      if (!text) return text;
      return text
        .replace(/\b[Cc]1\b/g, "Character 1")
        .replace(/\b[Cc]2\b/g, "Character 2");
    };

    const priorTurns = allTurns.filter(
      (t: TurnData) => t.turn_index < targetTurnNumber,
    );
    const priorContext =
      priorTurns.length > 0
        ? `Continuing from previous scene where: ${priorTurns.map((t: TurnData) => expandShorthand(t.scene_text)).join(" -> ")}. Maintain exact setting, lighting, and wardrobe consistency.`
        : "";

    videoPrompts = currentBlockTurns.map((t: TurnData) => {
      const expanded = expandShorthand(t.scene_text);
      if (hasCharacters) {
        const char1Anchor = characterA
          ? isComposedIntroReference
            ? compositeCharacterAnchor
            : isIntroSceneReference
            ? "Use the generated intro image as the scene's visual reference for its setting, lighting, colors, and composition. Treat it as an establishing image, not as a character identity reference."
            : "The person shown in the starting reference image is Character 1. Maintain Character 1's exact face, hairstyle, skin tone, and visual identity from the starting image throughout the scene."
          : "";
        const charDescriptions = [
          charADesc ? `Character 1 appearance: ${charADesc}` : "",
          charBDesc ? `Character 2 appearance: ${charBDesc}` : "",
        ]
          .filter(Boolean)
          .join(". ");
        return `${char1Anchor} ${charDescriptions ? `(${charDescriptions})` : ""}\n\n${priorContext ? `[Narrative Continuity: ${priorContext}]\n` : ""}${expanded}`.trim();
      }
      return priorContext
        ? `[Narrative Continuity: ${priorContext}]\n${expanded}`
        : expanded;
    });

    // =========================================================================
    // STAGE 2: Sound Track Verification
    // =========================================================================
    let finalSongUrl = room.final_song_url;
    if (!finalSongUrl) {
      finalSongUrl =
        "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3";
    }

    // =========================================================================
    // STAGE 3: fal.ai MiniMax Video Generation with Last-Frame Chaining
    // =========================================================================
    console.log(
      `[Stage 3] Rendering video clip with visual continuity (Fal.ai MiniMax)...`,
    );

    const clipVideoUrls: string[] = [];
    const lastFrameUrls: string[] = [];
    let shot1RenderedUrl: string | null = null;
    let shot2RenderedUrl: string | null = null;

    // Continuity frame: condition on prior turn's last frame or room's last_frame_url
    let previousLastFrameUrl: string | null = room.last_frame_url || null;
    if (targetTurnNumber > 1) {
      const prevTurn = allTurns.find(
        (t: TurnData) => t.turn_index === targetTurnNumber - 1,
      );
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
      requireImage?: boolean;
      duration: number;
      label: string;
    }): Promise<string> => {
      const { prompt, imageUrl, requireImage, duration, label } = params;
      const hasImg = Boolean(
        imageUrl &&
        (imageUrl.startsWith("http://") || imageUrl.startsWith("https://")),
      );
      if (requireImage && !hasImg) {
        throw new Error("This scene requires a valid reference photo for image-to-video generation.");
      }

      const endpoint = hasImg
        ? "https://queue.fal.run/minimax/h3-max-turbo/image-to-video"
        : "https://queue.fal.run/minimax/h3-max-turbo/text-to-video";

      const reqBody: Record<string, any> = hasImg
        ? {
            prompt,
            image_url: imageUrl,
            duration,
            resolution: "480P",
            prompt_expansion_mode: isFriendScene ? "disabled" : "balanced",
          }
        : {
            prompt,
            duration,
            resolution: "480P",
            prompt_expansion_mode: isFriendScene ? "disabled" : "balanced",
          };

      console.log(
        `[Fal.ai] Submitting ${label} (${duration}s) to ${endpoint}...`,
      );
      const queueRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Key ${falKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(reqBody),
      });

      if (!queueRes.ok) {
        const errText = await queueRes.text();
        console.error(`[Fal.ai] ${label} queue submission failed: ${errText}`);
        throw new Error(
          `minimax/h3-max-turbo ${label} failed (${queueRes.status}): ${errText}`,
        );
      }

      const queueData = await queueRes.json();
      const statusUrl = queueData.status_url;

      // Detect ready clips promptly without shortening the provider's original
      // 125-second processing window or submitting another charged request.
      const pollDeadline = Date.now() + 125_000;
      let renderedUrl = "";
      while (Date.now() < pollDeadline) {
        await new Promise((r) => setTimeout(r, Math.min(1000, pollDeadline - Date.now())));
        const pollRes = await fetch(statusUrl, {
          headers: { Authorization: `Key ${falKey}` },
        });
        if (pollRes.ok) {
          const pollData = await pollRes.json();
          if (pollData.status === "COMPLETED") {
            const resultUrl =
              pollData.response_url ||
              queueData.response_url ||
              statusUrl.replace(/\/status$/, "");
            const resultRes = await fetch(resultUrl, {
              headers: { Authorization: `Key ${falKey}` },
            });
            if (resultRes.ok) {
              const resultData = await resultRes.json();
              renderedUrl =
                resultData.video?.url ||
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
            console.error(
              `[Fal.ai] ${label} task failed on Fal.ai:`,
              pollData.error,
            );
            throw new Error(
              `minimax/h3-max-turbo ${label} failed: ${JSON.stringify(pollData.error || "Unknown error")}`,
            );
          }
        }
      }

      if (!renderedUrl) {
        throw new Error(
          `minimax/h3-max-turbo ${label} produced no video URL. Generation canceled.`,
        );
      }

      return renderedUrl;
    };

    for (let i = 0; i < currentBlockTurns.length; i++) {
      const overallSceneIdx = targetTurnNumber;
      let clipUrl = "";
      let lastFrameUrl: string | null = null;

      // Audio conditioning
      const characterVoiceAudios = [
        currentBlockTurns[i]?.shot_1_audio_url,
        currentBlockTurns[i]?.shot_2_audio_url,
      ].filter(Boolean) as string[];
      const segmentVocalAudioUrl =
        characterVoiceAudios.length > 0
          ? characterVoiceAudios[0]
          : finalSongUrl;

      console.log(
        `[Scene ${overallSceneIdx}] Video Audio: ${segmentVocalAudioUrl}`,
      );

      if (isFinal && currentBlockTurns[i]?.clip_video_url) {
        clipUrl = currentBlockTurns[i].clip_video_url!;
        console.log(
          `🎬 [Scene ${overallSceneIdx}] Final stitch mode: reusing existing clip: ${clipUrl}`,
        );
      } else if (falKey && !forceMock) {
        // =========================================================================
        // UNIFIED 5-SECOND CINEMATIC SCENE (One clear action beat)
        // =========================================================================
        const t = currentBlockTurns[i];
        const priorTurns = allTurns.filter(
          (pt: TurnData) => pt.turn_index < overallSceneIdx,
        );
        // Visual continuity anchor without leaking previous action sequences into the current clip
        const priorContext =
          priorTurns.length > 0
            ? "Maintain exact environment, cinematic color grade, lighting, wardrobe, and character appearance from the prior scene. Direct ONLY the current scene action described below."
            : "";

        // Resolve previous scene last-frame screenshot
        const prevSceneTurn = allTurns.find(
          (pt: TurnData) => pt.turn_index === overallSceneIdx - 1,
        );
        const previousLastFrameUrl =
          prevSceneTurn?.last_frame_url ||
          (overallSceneIdx === 2
            ? room.last_frame_url || bodyRoom?.last_frame_url
            : null) ||
          null;

        const authorAvatar = (t as any).author_profile?.avatar_url || null;
        let sceneStartingImage: string | null = null;
        let charAnchor = "";

        // Character and visual continuity anchor:
        // - For Friends Highlights: EVERY scene directly uses characterA (the user-uploaded character reference photo),
        //   providing a fresh solo highlight spotlight without chaining intermediate video screenshot frames.
        // - For Micro-Scene: Chains from previousLastFrameUrl if scene > 1, or uses characterA.
        if (isFriendScene) {
          sceneStartingImage = introSceneReferenceUrl;
          charAnchor = isComposedIntroReference
            ? compositeCharacterAnchor
            : "Use the intro photo as the exact starting frame and preserve its same location throughout the shot, whether indoors or outdoors. Place exactly one person in that setting, facing the camera; keep all other people offscreen.";
        } else if (isFriendsHighlights) {
          if (isRealPhotoUrl(characterA)) {
            sceneStartingImage = characterA;
            charAnchor =
              "The person shown in the starting reference image is the featured character. Maintain this character's exact facial features, hairstyle, skin tone, clothing, and visual identity throughout the 5-second scene.";
            console.log(
              `🎬 [Friends Highlights Scene ${overallSceneIdx}] Using character reference photo: ${characterA}`,
            );
          }
        } else {
          if (movieAnalysis && overallSceneIdx > 1 && isRealPhotoUrl(previousLastFrameUrl || characterA)) {
            sceneStartingImage = previousLastFrameUrl || characterA;
            charAnchor = "Use the reference frame for consistent character appearance where present and cinematic style. Transition to the distinct setting, camera framing, and action described in this movie act.";
          } else if (isRealPhotoUrl(characterA)) {
            sceneStartingImage = characterA;
            charAnchor = isComposedIntroReference
              ? compositeCharacterAnchor
              : isIntroSceneReference
              ? "Use the generated intro image as the scene's visual reference for its setting, lighting, colors, and composition. Treat it as an establishing image, not as a character identity reference."
              : "The person shown in the starting reference image is the lead character. Maintain this character's exact facial features, hairstyle, skin tone, clothing, and visual identity throughout the 5-second scene.";
            console.log(
              `🎬 [Scene ${overallSceneIdx}] Using lead character reference photo: ${characterA}`,
            );
          } else if (
            overallSceneIdx > 1 &&
            isRealPhotoUrl(previousLastFrameUrl)
          ) {
            sceneStartingImage = previousLastFrameUrl;
            charAnchor = "Seamlessly continue the scene from the reference frame, maintaining identical character appearance, clothing, lighting, camera perspective, and environment.";
            console.log(
              `🎬 [Scene ${overallSceneIdx}] Using previous scene frame reference: ${previousLastFrameUrl}`,
            );
          } else if (isRealPhotoUrl(authorAvatar)) {
            sceneStartingImage = authorAvatar;
          }
        }

        const sceneSubject =
          t.shot_1_subject ||
          t.scene_text ||
          "Lead character in cinematic environment";
        const sceneCamera =
          t.shot_1_camera ||
          "Smooth cinematic camera tracking, 35mm lens, atmospheric lighting";
        const sceneAction =
          t.shot_1_action ||
          "Engages naturally in the scene with expressive movement and presence";
        const sceneDialogue = t.shot_1_dialogue || "";
        const sceneSound = t.shot_1_sound || "Atmospheric cinematic ambience";

        const basePrompt = isFriendScene
          ? [
              isComposedIntroReference ? compositeCharacterAnchor : "",
              await expandFriendScenePrompt(openAiKey, t.scene_text || "", introSceneReferenceUrl!),
            ].filter(Boolean).join("\n\n")
          : movieAnalysis
          ? `${charAnchor}\n${storyContext ? `[Movie context: ${storyContext}]\n` : ""}${t.scene_text || movieScene?.video_prompt || ""}\nShow exactly one person in a standalone 5-second continuous cinematic scene; keep every other person offscreen, with no crowds, bystanders, or background people. Give the visible person one clear action beat. Dialogue must be spoken in natural English, translating any source line as needed. That person speaks one short sentence; no other speaker, narration, or extra dialogue. Avoid multi-step action.`.trim()
          : `${charAnchor} ${charADesc ? `(Character description: ${charADesc})` : ""}\n${storyContext ? `[Story Blueprint: ${storyContext}]\n` : ""}${priorContext ? `[Visual Consistency: ${priorContext}]\n` : ""}Subject: ${expandShorthand(sceneSubject)}. Camera: ${expandShorthand(sceneCamera)}. Action: ${expandShorthand(sceneAction)}.${sceneDialogue ? ` One speaker only; say this line in natural English, translating if needed: ${expandShorthand(sceneDialogue)}.` : ""}${sceneSound ? ` Ambience: ${expandShorthand(sceneSound)}.` : ""} Show exactly one person in a standalone 5-second continuous cinematic scene; keep every other person offscreen, with no crowds or background people. Show one simple, readable action beat. Any dialogue must be in English; only the visible person speaks and all others stay silent.`.trim();

        // Keep every clip to one readable action beat without a forced ending pose.
        const scenePrompt = basePrompt;

        console.log(
          `🎬 [Scene ${overallSceneIdx}] Triggering ${sceneSeconds}s scene with Fal.ai MiniMax H3 Max Turbo:`,
        );
        console.log(
          `- Reference Image Input: ${sceneStartingImage || "none (text-to-video)"}`,
        );

        clipUrl = await renderFalMinimaxClip({
          prompt: scenePrompt,
          imageUrl: sceneStartingImage,
          requireImage: isFriendsHighlights || isFriendScene,
          duration: sceneSeconds,
          label: `Scene ${overallSceneIdx} (${sceneSeconds}s Cut)`,
        });
      }

      // If no video clip was produced, cancel generation immediately (no fallback)
      if (!clipUrl) {
        const failureReason =
          "No video clip URL returned by minimax/h3-max-turbo";
        console.error(
          `[orchestrate-media] Canceling video generation: ${failureReason}`,
        );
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
      if (isUuid && isPrimaryMovie) {
        const turnId = currentBlockTurns[i]?.id;
        const turnIdx = currentBlockTurns[i]?.turn_index || overallSceneIdx;
        try {
          const updatePayload: Record<string, any> = {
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
              .eq("id", turnId)
              .eq("room_id", roomId);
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
    const newlyRenderedUrl =
      clipVideoUrls[0] ||
      "https://xglkynabkhbusmgsnnga.supabase.co/storage/v1/object/public/story-media/defaults/sample_scene.mp4";
    let storedVideoUrl = newlyRenderedUrl;
    const generatedAt = new Date().toISOString();
    const videoExpiresAt = new Date(
      Date.parse(generatedAt) + 7 * 24 * 60 * 60 * 1000,
    ).toISOString();

    // Store generated clips in R2 before publishing their URL.
    const isRealAiVideo = !forceMock && Boolean(clipVideoUrls[0]);
    if (isRealAiVideo) {
      try {
        const videoRes = await fetch(newlyRenderedUrl);
        if (!videoRes.ok) throw new Error(`Generated clip download failed (${videoRes.status}).`);
        const videoBuffer = await videoRes.arrayBuffer();
        const movieId = targetMovieId || room.movie_id || roomId;
        const storagePath = `rooms/${roomId}/movies/${movieId}/scene_${targetTurnNumber}_${Date.now()}.mp4`;
        storedVideoUrl = await uploadToR2({
          key: storagePath,
          data: videoBuffer,
          contentType: "video/mp4",
        });
      } catch (err) {
        console.error("Video upload to R2 failed:", err);
        throw err;
      }
    }

    const savedScene = {
      ...targetTurn, room_id: roomId, user_id: actor.user.id,
      turn_index: targetTurnNumber, clip_video_url: storedVideoUrl,
      shot_1_video_url: storedVideoUrl, shot_2_video_url: null,
      last_frame_url: null, generated_at: generatedAt,
      reference_image_urls: isComposedIntroReference ? [sceneStory.intro_image_url] : introSceneReferenceUrl ? [introSceneReferenceUrl] : targetTurn.reference_image_urls,
      reference_composition: undefined,
    };
    const { error: saveSceneError } = await supabase.rpc("save_generated_movie_scene", {
      p_room_id: roomId, p_movie_id: targetMovieId || roomId,
      p_scene_index: targetTurnNumber, p_scene: savedScene,
    });
    if (saveSceneError) throw saveSceneError;
    const { error: reservationReleaseError } = await supabase.rpc(
      "release_scene_reservation_after_generation",
      {
        p_room_id: roomId,
        p_movie_id: targetMovieId || roomId,
        p_scene_index: targetTurnNumber,
      },
    );
    if (reservationReleaseError) {
      console.warn(
        "[orchestrate-media] Could not clear the rendered scene reservation:",
        reservationReleaseError,
      );
    }

    // Only the original room movie stores its clip URL in story_turns.
    if (isUuid && isPrimaryMovie && !isFriendScene) {
      const currentTurnId = currentBlockTurns[0]?.id;
      let turnUpdate = supabase.from("story_turns")
        .update({
          clip_video_url: storedVideoUrl,
          generated_at: generatedAt,
          user_id: actor.user.id,
        })
        .eq("room_id", roomId);
      turnUpdate = currentTurnId && !currentTurnId.startsWith("turn_")
        ? turnUpdate.eq("id", currentTurnId)
        : turnUpdate.eq("turn_index", targetTurnNumber);
      const { error: clipUpdateError } = await turnUpdate;
      if (clipUpdateError) throw clipUpdateError;
    }
    clipVideoUrls[0] = storedVideoUrl;
    const activeTurn = allTurns.find((turn) => turn.turn_index === targetTurnNumber);
    if (activeTurn) activeTurn.clip_video_url = storedVideoUrl;

    // Update room's block_video_urls array, preserving existing clips from DB, bodyRoom, and allTurns
    const rawRoomBlocks = Array.isArray(room.block_video_urls)
      ? [...room.block_video_urls]
      : [];
    const rawBodyBlocks = Array.isArray(bodyRoom?.block_video_urls)
      ? [...bodyRoom.block_video_urls]
      : [];
    const existingBlockUrls: string[] = [];
    const maxLen = Math.max(rawRoomBlocks.length, rawBodyBlocks.length, totalScenes);

    for (let bIdx = 0; bIdx < maxLen; bIdx++) {
      const bFromRoom = rawRoomBlocks[bIdx];
      const bFromBody = rawBodyBlocks[bIdx];
      // Discard corrupted duplicate entries where slot > 0 copies slot 0
      const isRoomDup = bIdx > 0 && bFromRoom && bFromRoom === rawRoomBlocks[0];
      const isBodyDup = bIdx > 0 && bFromBody && bFromBody === rawBodyBlocks[0];
      existingBlockUrls[bIdx] =
        (!isRoomDup && bFromRoom) || (!isBodyDup && bFromBody) || "";
    }

    allTurns.forEach((t: any) => {
      const tIdx = t.turn_index;
      if (tIdx && tIdx >= 1 && t.clip_video_url && tIdx !== targetTurnNumber) {
        existingBlockUrls[tIdx - 1] = t.clip_video_url;
      }
    });
    const updatedBlockUrls = [...existingBlockUrls];
    updatedBlockUrls[targetTurnNumber - 1] = storedVideoUrl;

    const finalLastFrameUrl =
      lastFrameUrls[lastFrameUrls.length - 1] || previousLastFrameUrl;
    const isFinalCompletion = isFinal === true;
    const isWatermarked = true;

    let masterVideoUrl = storedVideoUrl;

    if (isFinalCompletion) {
      // =========================================================================
      // FINAL MILESTONE: Stitch all clips into master film with Modal FFmpeg
      // =========================================================================
      console.log(`🎉 [Final Completion] Stitching into Master Film!`);

      // 1. Collect all video clips across all scenes
      let allClipUrls: string[] = [];
      if (isUuid && isPrimaryMovie) {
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
        const sortedTurns = [...bodyTurns].sort(
          (a: any, b: any) => (a.turn_index || 0) - (b.turn_index || 0),
        );
        const bodyClips = sortedTurns
          .map((t: any) => t.clip_video_url)
          .filter(Boolean);
        if (bodyClips.length >= allClipUrls.length) {
          allClipUrls = bodyClips;
        }
      }

      // Ensure current clip is included if latest turn wasn't in refreshedTurns yet
      if (storedVideoUrl && !allClipUrls.includes(storedVideoUrl)) {
        allClipUrls.push(storedVideoUrl);
      }

      console.log(
        `🎬 Passing ${allClipUrls.length} clips to Modal FFmpeg Stitcher:`,
        allClipUrls,
      );

      // 2. Delegate to Modal FFmpeg Worker if configured
      let stitchedSuccess = false;
      let stitchFailureReason = "The video stitch could not be completed. Please try again.";
      const targetMovieId =
        bodyMovieId || bodyRoom?.movie_id || room?.movie_id || roomId;

      if (modalFfmpegWebhook && allClipUrls.length > 0) {
        try {
          const workerClipUrls = await Promise.all(
            allClipUrls.map(getStitchDownloadUrl),
          );
          console.log(
            `⚡ Calling Modal FFmpeg worker for movie ${targetMovieId} in room ${roomId} at: ${modalFfmpegWebhook} (watermarked: ${isWatermarked})`,
          );
          const modalRes = await fetch(modalFfmpegWebhook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              internal_stitch_key: Deno.env.get("MODAL_STITCH_SHARED_SECRET") || Deno.env.get("R2_SECRET_ACCESS_KEY") || "",
              room_id: roomId,
              movie_id: targetMovieId,
              project_type: room.project_type || "micro_scene",
              video_clip_urls: workerClipUrls,
              master_audio_url: isFriendScene ? "" : finalSongUrl,
              supabase_url: supabaseUrl,
              service_role_key: supabaseServiceKey,
              access_token: req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "",
              is_watermarked: isWatermarked,
            }),
          });

          if (modalRes.ok) {
            const modalData = await modalRes.json();
            const stitchedUrl =
              modalData.master_video_url || modalData.output_url;
            if (
              modalData.success === true &&
              typeof stitchedUrl === "string" &&
              isR2PublicUrl(stitchedUrl) &&
              !allClipUrls.includes(stitchedUrl)
            ) {
              masterVideoUrl = stitchedUrl;
              stitchedSuccess = true;
              console.log(
                `✅ Modal FFmpeg stitched successfully for movie ${targetMovieId}: ${masterVideoUrl}`,
              );
            } else {
              console.warn("Modal stitch worker reported failure:", modalData.error || modalData);
              if (/timed out/i.test(String(modalData.error || ""))) {
                stitchFailureReason = "A scene clip timed out while downloading. Please try stitching again.";
              }
            }
          } else {
            console.warn(
              `Modal stitch worker returned HTTP ${modalRes.status}:`,
              await modalRes.text(),
            );
          }
        } catch (modalErr) {
          console.warn("Modal FFmpeg worker error:", modalErr);
        }
      }

      if (!stitchedSuccess) {
        return new Response(
          JSON.stringify({ error: stitchFailureReason }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      // The source clip expiry remains separate from the master's 90-day expiry.

      if (isUuid && isPrimaryMovie) {
        try {
          const { error: completedRoomUpdateError } = await supabase
            .from("story_rooms")
            .update({
              status: "completed",
              block_video_urls: updatedBlockUrls,
              final_video_url: masterVideoUrl,
              master_video_url: masterVideoUrl,
              master_watermarked_url: isWatermarked
                ? masterVideoUrl
                : room.master_watermarked_url || null,
              is_watermarked: isWatermarked,
              final_song_url: finalSongUrl,
              last_frame_url: finalLastFrameUrl,
              video_expires_at: videoExpiresAt,
              video_expired: false,
              final_stitch_at: generatedAt,
              last_scene_rendered_at: generatedAt,
              active_claim_scene_index: null,
              active_claim_user_id: null,
              active_claim_username: null,
              active_claim_expires_at: null,
            })
            .eq("id", roomId);
          if (completedRoomUpdateError) {
            console.error(
              "[orchestrate-media] Could not clear the scene reservation after final render:",
              completedRoomUpdateError,
            );
          }
        } catch (e) {
          console.warn(
            "[orchestrate-media] Completed status update warning:",
            e,
          );
        }
      }

      // Clean up temporary audio segments
      if (room.audio_track_id) {
        try {
          await supabase
            .from("audio_segments")
            .delete()
            .eq("track_id", room.audio_track_id);
          const segmentFolder = `tracks/${room.audio_track_id}/segments`;
          await deletePrefixFromR2AndSupabase({ prefix: segmentFolder, supabase });
        } catch (cleanupErr) {
          console.warn("Segment cleanup warning:", cleanupErr);
        }
      }

      console.log(
        `🏆 Film Relay "${room.title}" completely finished with master: ${masterVideoUrl}`,
      );
    } else {
      // Intermediate scene: keep room open for next turn, update last_scene_rendered_at, and release claim
      if (isUuid) {
        try {
          const { error: inProgressRoomUpdateError } = await supabase
            .from("story_rooms")
            .update({
              status: "in_progress",
              ...(isPrimaryMovie
                ? {
                    last_frame_url: finalLastFrameUrl,
                    final_video_url: storedVideoUrl,
                  }
                : {}),
              last_scene_rendered_at: generatedAt,
              video_expires_at: videoExpiresAt,
              video_expired: false,
            })
            .eq("id", roomId);
          if (inProgressRoomUpdateError) {
            console.error(
              `[orchestrate-media] Could not clear the reservation after Scene ${targetTurnNumber} rendered:`,
              inProgressRoomUpdateError,
            );
          }
        } catch (e) {
          console.warn(
            "[orchestrate-media] In-progress status update warning:",
            e,
          );
        }
      }

      console.log(
        `✅ [Scene ${targetTurnNumber} Done] ${sceneSeconds}s video saved. Ready for next scene.`,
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
        masterWatermarkedUrl:
          isFinalCompletion && isWatermarked ? masterVideoUrl : undefined,
        is_watermarked: isFinalCompletion ? isWatermarked : undefined,
        movieId: targetMovieId,
        allBlockUrls: updatedBlockUrls,
        lastFrameUrl: finalLastFrameUrl,
        generatedAt,
        videoExpiresAt,
        falDebug: lastFalDebug,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    console.error("orchestrate-media error:", err);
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
}

Deno.serve((req: Request) =>
  handleMeteredGeneration(
    req,
    createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    ),
    generateMedia,
  ),
);
