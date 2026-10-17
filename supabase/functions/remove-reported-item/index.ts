/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { deleteReportedItemObject } from "../_shared/r2Storage.ts";
import { purgeReportedItemMediaCache } from "../_shared/mediaCachePurge.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (status: number, body: unknown) =>
  Response.json(body, { status, headers: cors });
const SCENE_VIDEO_FIELDS = [
  "clip_video_url",
  "watermarked_clip_url",
  "last_frame_url",
  "shot_1_audio_url",
  "shot_1_video_url",
  "shot_2_audio_url",
  "shot_2_video_url",
  "audio_segment_url",
] as const;
const MEDIA_FIELDS = new Set<string>([
  ...SCENE_VIDEO_FIELDS,
  "reference_image_urls",
  "intro_image_url",
  "outro_image_url",
  "reference_images",
  "final_video_url",
  "master_video_url",
  "master_watermarked_url",
  "block_video_urls",
  "masterVideoUrl",
  "masterWatermarkedUrl",
  "blockVideoUrl",
  "shot1VideoUrl",
  "shot2VideoUrl",
]);

type ReportRow = {
  id: string;
  room_id: string;
  movie_id: string | null;
  scene_index: number | null;
  target_type: "member" | "scene" | "photo" | "video" | "room";
  photo_slot: "intro" | "outro" | "reference" | null;
  evidence: Record<string, any>;
  last_action: string | null;
};

function addUrls(value: unknown, urls: Set<string>, key?: string): void {
  if (typeof value === "string") {
    if ((!key || MEDIA_FIELDS.has(key)) && /^https:\/\//i.test(value)) urls.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) addUrls(item, urls, key);
    return;
  }
  if (value && typeof value === "object") {
    for (const [childKey, childValue] of Object.entries(value)) {
      addUrls(childValue, urls, childKey);
    }
  }
}

function addFields(value: Record<string, any> | null, fields: readonly string[], urls: Set<string>): void {
  if (!value) return;
  for (const field of fields) addUrls(value[field], urls, field);
}

function strings(value: unknown): string[] {
  if (typeof value === "string" && /^https:\/\//i.test(value)) return [value];
  if (Array.isArray(value)) return value.filter(
    (item): item is string => typeof item === "string" && /^https:\/\//i.test(item),
  );
  return [];
}

function withoutUrls(value: unknown, removed: Set<string>): unknown {
  if (Array.isArray(value)) return value.filter(
    (item) => typeof item !== "string" || !removed.has(item),
  );
  return value;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
  let stage = "authorizing removal";
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return reply(401, { error: "Sign in again." });
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const auth = await admin.auth.getUser(token);
    if (auth.error || !auth.data.user) return reply(401, { error: "Sign in again." });
    const caller = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const access = await caller.rpc("get_report_admin_access");
    if (access.error || access.data !== true) return reply(403, { error: "Admin access required." });

    const { reportId, notes } = await req.json();
    if (typeof reportId !== "string" ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reportId) ||
      typeof notes !== "string" || notes.trim().length < 3 || notes.length > 2000) {
      return reply(400, { error: "Select a report and add review notes." });
    }
    const begin = await caller.rpc("begin_reported_item_removal", {
      p_report_id: reportId,
      p_notes: notes,
    });
    if (begin.error || begin.data?.success !== true) {
      throw new Error("Could not record reported-item removal.");
    }
    if (begin.data.already_done === true) return reply(200, { success: true, alreadyDone: true });

    stage = "reading reported item";
    const { data: reportData, error: reportError } = await admin
      .from("content_reports")
      .select("id, room_id, movie_id, scene_index, target_type, photo_slot, evidence, last_action")
      .eq("id", reportId)
      .maybeSingle();
    if (reportError) throw reportError;
    if (!reportData) throw new Error("Report not found.");
    const report = reportData as ReportRow;
    if (report.last_action !== "remove_reported_item_pending") {
      if (report.last_action === "remove_reported_item") return reply(200, { success: true, alreadyDone: true });
      throw new Error("This report is not awaiting item removal.");
    }
    const movieId = report.movie_id || report.room_id;
    const evidenceMedia = report.evidence?.media;
    const targetUrls = new Set<string>(strings(evidenceMedia));
    if ((report.target_type === "scene" || report.target_type === "video") && report.scene_index) {
      const sceneUrl = report.evidence?.scene?.clip_video_url;
      if (typeof sceneUrl === "string") targetUrls.add(sceneUrl);
    }
    if (!targetUrls.size) throw new Error("The reported item has no stored media URL.");

    const allUrls = new Set<string>(targetUrls);
    const roomResult = await admin.from("story_rooms")
      .select("id, reference_images, block_video_urls, final_video_url, master_video_url, master_watermarked_url")
      .eq("id", report.room_id).maybeSingle();
    if (roomResult.error) throw roomResult.error;
    const room = roomResult.data as Record<string, any> | null;

    const storyResult = report.target_type === "room" ? { data: null, error: null } : await admin
      .from("micro_scene_stories")
      .select("room_id, movie_id, scene_clips, intro_image_url, outro_image_url, final_cut")
      .eq("room_id", report.room_id).eq("movie_id", movieId).maybeSingle();
    if (storyResult.error) throw storyResult.error;
    const story = storyResult.data as Record<string, any> | null;
    const sceneKey = report.scene_index ? String(report.scene_index) : null;
    const sceneClips = story?.scene_clips && typeof story.scene_clips === "object"
      ? story.scene_clips as Record<string, Record<string, any>>
      : {};
    const savedScene = sceneKey ? sceneClips[sceneKey] : null;
    let turn: Record<string, any> | null = null;

    if (report.scene_index && movieId === report.room_id && !savedScene) {
      const turnResult = await admin.from("story_turns").select("*")
        .eq("room_id", report.room_id).eq("turn_index", report.scene_index)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (turnResult.error) throw turnResult.error;
      turn = turnResult.data as Record<string, any> | null;
    }

    if (report.target_type === "scene" || (report.target_type === "video" && report.scene_index)) {
      addFields(savedScene, SCENE_VIDEO_FIELDS, allUrls);
      addFields(turn, SCENE_VIDEO_FIELDS, allUrls);
      if (movieId === report.room_id && Array.isArray(room?.block_video_urls)) {
        const blockUrl = room.block_video_urls[report.scene_index! - 1];
        if (typeof blockUrl === "string" && /^https:\/\//i.test(blockUrl)) allUrls.add(blockUrl);
      }
    } else if (report.target_type === "photo" && report.photo_slot === "reference") {
      addUrls(savedScene?.reference_image_urls, allUrls, "reference_image_urls");
      addUrls(turn?.reference_image_urls, allUrls, "reference_image_urls");
    }

    // A stored movie export can contain the reported scene or story-card image.
    // Remove that derived copy as well as the selected source item.
    const exportUrls = new Set<string>();
    addFields(story?.final_cut || null, ["final_video_url", "master_video_url", "master_watermarked_url"], exportUrls);
    const jobsResult = await admin.from("generation_jobs")
      .select("id, response").eq("room_id", report.room_id).eq("status", "succeeded");
    if (jobsResult.error) throw jobsResult.error;
    const matchingJobs = (jobsResult.data || []).filter((job: Record<string, any>) => {
      const response = job.response || {};
      return response.movieId === movieId || (movieId === report.room_id && !response.movieId);
    }) as Record<string, any>[];
    for (const job of matchingJobs) {
      addFields(job.response || null, ["masterVideoUrl", "masterWatermarkedUrl"], exportUrls);
    }
    if (movieId === report.room_id) {
      addFields(room, ["final_video_url", "master_video_url", "master_watermarked_url"], exportUrls);
    }
    for (const url of exportUrls) allUrls.add(url);

    stage = "deleting reported media from storage";
    for (const mediaUrl of allUrls) await deleteReportedItemObject(mediaUrl, admin);
    await purgeReportedItemMediaCache(Array.from(allUrls));

    stage = "clearing reported media references";
    if (story) {
      const { error } = await admin.from("micro_scene_stories").update({ final_cut: {} })
        .eq("room_id", report.room_id).eq("movie_id", movieId);
      if (error) throw error;
    }
    if (report.target_type === "photo" && (report.photo_slot === "intro" || report.photo_slot === "outro")) {
      const field = report.photo_slot === "intro" ? "intro_image_url" : "outro_image_url";
      const { error } = await admin.from("micro_scene_stories").update({ [field]: null })
        .eq("room_id", report.room_id).eq("movie_id", movieId);
      if (error) throw error;
    } else if (report.target_type === "photo" && report.photo_slot === "reference") {
      if (story && sceneKey && savedScene && Object.hasOwn(savedScene, "reference_image_urls")) {
        const nextClips = { ...sceneClips, [sceneKey]: {
          ...savedScene,
          reference_image_urls: withoutUrls(savedScene.reference_image_urls, targetUrls),
        } };
        const { error } = await admin.from("micro_scene_stories")
          .update({ scene_clips: nextClips }).eq("room_id", report.room_id).eq("movie_id", movieId);
        if (error) throw error;
      }
      if (turn && Object.hasOwn(turn, "reference_image_urls")) {
        const { error } = await admin.from("story_turns")
          .update({ reference_image_urls: withoutUrls(turn.reference_image_urls, targetUrls) })
          .eq("id", turn.id);
        if (error) throw error;
      }
      if (room && Array.isArray(room.reference_images)) {
        const { error } = await admin.from("story_rooms")
          .update({ reference_images: withoutUrls(room.reference_images, targetUrls) })
          .eq("id", report.room_id);
        if (error) throw error;
      }
    } else if (sceneKey) {
      if (story && savedScene) {
        const cleanedScene = { ...savedScene };
        for (const field of SCENE_VIDEO_FIELDS) delete cleanedScene[field];
        const { error } = await admin.from("micro_scene_stories")
          .update({ scene_clips: { ...sceneClips, [sceneKey]: cleanedScene } })
          .eq("room_id", report.room_id).eq("movie_id", movieId);
        if (error) throw error;
      }
      if (turn) {
        const { error } = await admin.from("story_turns").update({
          clip_video_url: null,
          watermarked_clip_url: null,
          last_frame_url: null,
          shot_1_audio_url: null,
          shot_1_video_url: null,
          shot_2_audio_url: null,
          shot_2_video_url: null,
        }).eq("id", turn.id);
        if (error) throw error;
      }
      if (movieId === report.room_id && room && Array.isArray(room.block_video_urls)) {
        const blocks = [...room.block_video_urls];
        blocks[report.scene_index! - 1] = null;
        const { error } = await admin.from("story_rooms")
          .update({ block_video_urls: blocks }).eq("id", report.room_id);
        if (error) throw error;
      }
    }

    if (movieId === report.room_id && room) {
      const { error } = await admin.from("story_rooms").update({
        final_video_url: null,
        master_video_url: null,
        master_watermarked_url: null,
        final_stitch_scene_indices: [],
        final_stitch_includes_story_cards: false,
      }).eq("id", report.room_id);
      if (error) throw error;
    }
    for (const job of matchingJobs) {
      const response = { ...(job.response || {}) };
      for (const field of ["masterVideoUrl", "masterWatermarkedUrl"]) {
        if (field in response) response[field] = null;
      }
      const { error } = await admin.from("generation_jobs").update({ response }).eq("id", job.id);
      if (error) throw error;
    }

    stage = "recording completed removal";
    const finish = await admin.rpc("finish_reported_item_removal", { p_report_id: reportId });
    if (finish.error) throw finish.error;
    return reply(200, { success: true, removedObjectCount: allUrls.size });
  } catch (error) {
    console.error(`Reported-item removal failed while ${stage}:`, error);
    return reply(500, { error: `Could not finish ${stage}. Retry removal from this report.` });
  }
});
