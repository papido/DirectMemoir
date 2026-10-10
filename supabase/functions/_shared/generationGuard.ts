const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
const uuid = (value: unknown): value is string => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function generationStatusResponse(reservation: any, requestId: string): Response {
  if (reservation?.status === "succeeded") return reply(200, reservation.response);
  if (reservation?.status === "refunded") return reply(409,
    reservation.response || { error: "This request failed and was refunded. Start a new attempt." });
  if (reservation?.status === "reserved") return reply(202, {
    status: "in_progress", requestId,
  });
  if (reservation?.status === "insufficient_credits") return reply(402, { error: "Not enough credits" });
  return reply(429, { error: "Generation limit reached or a job is still running. Please try later." });
}

// db is a service-role client. Identity always comes from getUser, never the body.
export async function handleMeteredGeneration(req: Request, db: any,
  generate: (req: Request) => Promise<Response>): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: {
    ...headers, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  } });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return reply(400, { error: "Invalid request body" });
    if (!uuid(body.requestId)) return reply(426, { error: "Update DirectMemoir to continue generating." });
    if (!uuid(body.roomId)) return reply(400, { error: "Valid roomId required" });
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return reply(401, { error: "A guest or signed-in session is required" });
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth?.user) return reply(401, { error: "Session expired. Please sign in again." });
    const { data: room, error: roomError } = await db.from("story_rooms").select("*").eq("id", body.roomId).maybeSingle();
    if (roomError) throw roomError;
    if (!room) return reply(404, { error: "Save the project before generating" });
    if (room.created_by !== auth.user.id) {
      const { data: member, error } = await db.from("room_members").select("user_id")
        .eq("room_id", body.roomId).eq("user_id", auth.user.id).maybeSingle();
      if (error) throw error;
      if (!member) return reply(403, { error: "You are not a member of this project" });
    }
    const { data: moderationAllowed, error: moderationError } = await db.rpc("get_moderation_access_for_user", {
      p_user_id: auth.user.id, p_room_id: body.roomId,
    });
    if (moderationError) throw moderationError;
    if (moderationAllowed !== true) return reply(403, { error: "This account or crew has been restricted by moderation." });
    // Normalize flags once; charging and rendering use exactly the same values.
    body.isFinal = body.isFinal === true;
    body.exportClean = body.exportClean === true;
    body.exportWatermarked = body.exportWatermarked === true;
    if (body.exportClean && body.exportWatermarked) return reply(400, { error: "Choose one export type" });
    if (body.isFinal && (body.exportClean || body.exportWatermarked)) return reply(400, { error: "Invalid stitch request" });
    const cost = body.isFinal || body.exportWatermarked ? 0 : 1;
    const admissionArgs = {
      p_request_id: body.requestId, p_user_id: auth.user.id, p_room_id: room.id, p_cost: cost,
    };

    // Repeated POSTs are also status polls. A successful render clears its
    // scene claim before settling the job, so only NEW jobs should require a
    // current claim. Existing jobs still require the authenticated owner,
    // matching room and cost; reserve_generation also reconciles timed-out jobs.
    const { data: existingJob, error: jobError } = await db.from("generation_jobs")
      .select("user_id, room_id, cost").eq("id", body.requestId).maybeSingle();
    if (jobError) throw jobError;
    if (existingJob) {
      if (existingJob.user_id !== auth.user.id || existingJob.room_id !== room.id || existingJob.cost !== cost) {
        return reply(409, { error: "Generation request does not match this user or project." });
      }
      const { data: status, error: statusError } = await db.rpc("reserve_generation", admissionArgs);
      if (statusError) throw statusError;
      return generationStatusResponse(status, body.requestId);
    }
    const isSceneRender = body.isFinal !== true && body.exportClean !== true &&
      body.exportWatermarked !== true;
    if (isSceneRender) {
      const sceneIndex = Number(body.turnIndex ?? body.room?.target_scene_index);
      if (!Number.isInteger(sceneIndex) || sceneIndex < 1 || sceneIndex > 6) {
        return reply(400, { error: "A valid scene number is required" });
      }
      const movieId = typeof body.movieId === "string" ? body.movieId : room.id;
      const reservation = room.scene_claims?.[`${movieId}:${sceneIndex}`];
      const hasLegacyPrimaryReservation = movieId === room.id &&
        room.active_claim_user_id === auth.user.id &&
        room.active_claim_scene_index === sceneIndex;
      if (reservation?.user_id !== auth.user.id && !(reservation == null && hasLegacyPrimaryReservation)) {
        return reply(409, { error: "This scene is reserved for another crew member." });
      }
      // Reservations may be made early, but the server also enforces the
      // previous-scene lock before spending credits or starting a render.
      if (sceneIndex > 1) {
        const { data: movieStory, error: storyError } = await db.from("micro_scene_stories")
          .select("project_type, scene_clips")
          .eq("room_id", room.id).eq("movie_id", movieId).maybeSingle();
        if (storyError) throw storyError;
        if (movieStory || movieId === room.id) {
          let previousClip = movieStory?.scene_clips?.[String(sceneIndex - 1)]?.clip_video_url;
          // Older primary Micro-Scene movies kept their clip URLs in story_turns.
          if (!previousClip && movieId === room.id) {
            const { data: previousTurn, error: turnError } = await db.from("story_turns")
              .select("clip_video_url")
              .eq("room_id", room.id).eq("turn_index", sceneIndex - 1).maybeSingle();
            if (turnError) throw turnError;
            previousClip = previousTurn?.clip_video_url;
          }
          if (!previousClip) {
            return reply(409, { error: `Finish Scene ${sceneIndex - 1} before generating this scene.` });
          }
        }
      }
    }
    // Final stitching always creates a free watermarked preview. Clean exports
    // are a separate metered operation when the user chooses Save.
    body.is_watermarked = body.isFinal ? true : body.is_watermarked !== false;
    body.forceMock = false;
    body.room = { ...body.room, id: room.id, created_by: room.created_by };
    const { data: reservation, error } = await db.rpc("reserve_generation", admissionArgs);
    if (error) throw error;
    if (!reservation?.accepted) {
      return generationStatusResponse(reservation, body.requestId);
    }
    const finishGeneration = async (): Promise<Response> => {
      let result: Response;
      try {
        result = await generate(new Request(req.url, {
          method: "POST", headers: req.headers, body: JSON.stringify(body),
        }));
      } catch (error) {
        console.error("Generation failed", body.requestId, error);
        result = reply(500, { error: "Generation failed" });
      }
      const response = await result.clone().json().catch(() => ({ error: "Invalid generation response" }));
      const { error: settlementError } = await db.rpc("settle_generation", {
        p_request_id: body.requestId, p_success: result.ok && response.success === true, p_response: response,
      });
      if (settlementError) {
        console.error("Generation settlement requires reconciliation", body.requestId, settlementError);
        // Keep the reservation; never issue a speculative refund after a successful render.
        return reply(503, { error: "Generation is awaiting confirmation. Do not retry yet.", requestId: body.requestId });
      }
      return result;
    };

    const edgeRuntime = (globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil: (work: Promise<unknown>) => void };
    }).EdgeRuntime;
    if (edgeRuntime?.waitUntil) {
      edgeRuntime.waitUntil(finishGeneration().catch((error) => {
        console.error("Background generation failed", body.requestId, error);
      }));
      return reply(202, { status: "in_progress", requestId: body.requestId });
    }
    return await finishGeneration();
  } catch (error) {
    console.error("Generation admission failed", error);
    return reply(500, { error: "Unable to authorize generation" });
  }
}
