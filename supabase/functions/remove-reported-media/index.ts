/// <reference path="../deno.d.ts" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { deleteReportedUserMedia } from "../_shared/r2Storage.ts";
import {
  cachePurgeConfig,
  purgeReportedUserMediaCache,
} from "../_shared/mediaCachePurge.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: cors });

const TURN_MEDIA_FIELDS = [
  "clip_video_url",
  "watermarked_clip_url",
  "last_frame_url",
  "reference_image_urls",
  "shot_1_audio_url",
  "shot_1_video_url",
  "shot_2_audio_url",
  "shot_2_video_url",
] as const;
const SCENE_MEDIA_FIELDS = [
  ...TURN_MEDIA_FIELDS,
  "reference_composition",
  "intro_image_url",
  "outro_image_url",
  "audio_segment_url",
] as const;
const ROOM_EXPORT_FIELDS = [
  "final_video_url",
  "final_song_url",
  "master_video_url",
  "master_watermarked_url",
  "block_video_urls",
] as const;
const ROOM_CREATOR_MEDIA_FIELDS = [
  "reference_images",
  "character_a_url",
  "character_b_url",
] as const;
const TRACK_MEDIA_FIELDS = ["full_audio_path", "vocals_path", "instrumental_path"] as const;
const MEDIA_URL_KEYS = new Set<string>([
  ...SCENE_MEDIA_FIELDS,
  ...ROOM_EXPORT_FIELDS,
  ...ROOM_CREATOR_MEDIA_FIELDS,
  "avatar_url",
  "person_image_url",
  "image_url",
  "imageUrl",
  "video_url",
  "audio_url",
]);

function collectMediaUrls(value: unknown, urls: Set<string>, key?: string): void {
  if (typeof value === "string") {
    if (key && MEDIA_URL_KEYS.has(key) && /^https?:\/\//i.test(value)) urls.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectMediaUrls(entry, urls, key);
    return;
  }
  if (value && typeof value === "object") {
    for (const [childKey, childValue] of Object.entries(value)) {
      collectMediaUrls(childValue, urls, childKey);
    }
  }
}

function clearMediaFields<T extends Record<string, unknown>>(
  value: T,
): Record<string, unknown> {
  const cleaned = { ...value };
  for (const key of SCENE_MEDIA_FIELDS) delete cleaned[key];
  return cleaned;
}

function getOwnedObjectKey(value: string, userId: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const bases = [Deno.env.get("R2_PUBLIC_URL"), Deno.env.get("R2_LEGACY_PUBLIC_URL")]
    .filter((base): base is string => Boolean(base))
    .map((base) => {
      try {
        return new URL(base);
      } catch {
        return null;
      }
    })
    .filter((base): base is URL => base !== null);
  let key: string | null = null;
  const base = bases.find((candidate) => candidate.host === url.host &&
    url.pathname.startsWith(`${candidate.pathname.replace(/\/$/, "")}/`));
  if (base) {
    key = url.pathname.slice(base.pathname.replace(/\/$/, "").length + 1);
  } else {
    const storyMediaPath = "/storage/v1/object/public/story-media/";
    const signedStoryMediaPath = "/storage/v1/object/sign/story-media/";
    const marker = url.pathname.includes(storyMediaPath)
      ? storyMediaPath
      : url.pathname.includes(signedStoryMediaPath)
        ? signedStoryMediaPath
        : null;
    if (marker) key = url.pathname.slice(url.pathname.indexOf(marker) + marker.length);
  }
  if (!key) return null;
  try {
    key = decodeURIComponent(key);
  } catch {
    return null;
  }
  if (key.includes("..") || key.includes("\\") || key.startsWith("/")) return null;
  if (key.startsWith(`profile-avatars/${userId}/`) ||
      key.startsWith(`reference-images/drafts/${userId}/`)) return key;
  return /^(rooms|reference-images|frames|voice-audio)\/[0-9a-f-]{36}\//i.test(key)
    ? key
    : null;
}

async function readAllRows<T>(query: () => any, orderColumns = ["id"]): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    let pageQuery = query();
    for (const column of orderColumns) pageQuery = pageQuery.order(column);
    const { data, error } = await pageQuery.range(offset, offset + 999);
    if (error) throw error;
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function rowsIn<T>(
  admin: any,
  table: string,
  columns: string,
  column: string,
  values: string[],
  orderColumns = [column],
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < values.length; offset += 100) {
    const batch = values.slice(offset, offset + 100);
    rows.push(...await readAllRows<T>(
      () => admin.from(table).select(columns).in(column, batch),
      orderColumns,
    ));
  }
  return rows;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
  let stage = "authorizing removal";
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return reply(401, { error: "Sign in again." });
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const auth = await admin.auth.getUser(token);
    if (auth.error || !auth.data.user) return reply(401, { error: "Sign in again." });
    const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const access = await caller.rpc("get_report_admin_access");
    if (access.error || access.data !== true) return reply(403, { error: "Admin access required." });
    const { reportId, notes } = await req.json();
    if (typeof reportId !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reportId) ||
        typeof notes !== "string" || notes.trim().length < 3 || notes.length > 2000) {
      return reply(400, { error: "Select a report and add review notes." });
    }

    // The RPC derives the user ID from the report; no client-supplied user or object path is trusted.
    const begin = await caller.rpc("begin_reported_user_media_removal", {
      p_report_id: reportId,
      p_notes: notes,
    });
    if (begin.error || typeof begin.data !== "string") {
      throw new Error("Could not record reported-user media removal.");
    }
    const targetUserId = begin.data;
    const urls = new Set<string>();
    const objectKeys = new Set<string>();
    const rememberUrl = (value: unknown) => {
      if (typeof value !== "string") return;
      urls.add(value);
      const key = getOwnedObjectKey(value, targetUserId);
      if (key) objectKeys.add(key);
    };
    const rememberTrackPath = (value: unknown, trackPrefix: string) => {
      if (typeof value !== "string") return;
      if (/^https?:\/\//i.test(value)) {
        urls.add(value);
        const key = getOwnedObjectKey(value, targetUserId);
        if (key?.startsWith(trackPrefix)) objectKeys.add(key);
        return;
      }
      if (!value.startsWith(trackPrefix)) return;
      if (value.includes("..") || value.includes("\\")) return;
      objectKeys.add(value.replace(/^\/+/, ""));
    };
    const rememberFields = (value: Record<string, unknown>, fields: readonly string[]) => {
      for (const field of fields) {
        const fieldUrls = new Set<string>();
        collectMediaUrls({ [field]: value[field] }, fieldUrls);
        for (const urlValue of fieldUrls) rememberUrl(urlValue);
      }
    };

    stage = "reading reported-user media records";
    const [profileResult, personalPictures, turns, memberships, ownedRooms, tracks, authoredStories] = await Promise.all([
      admin.from("profiles").select("avatar_url").eq("id", targetUserId).maybeSingle(),
      readAllRows<{ storage_path: string; room_id: string; movie_id: string }>(() =>
        admin.from("personal_scene_pictures").select("storage_path, room_id, movie_id")
          .eq("user_id", targetUserId), ["room_id", "movie_id"]),
      readAllRows<Record<string, unknown>>(() =>
        admin.from("story_turns")
          .select("id, room_id, turn_index, clip_video_url, watermarked_clip_url, last_frame_url, reference_image_urls, shot_1_audio_url, shot_1_video_url, shot_2_audio_url, shot_2_video_url")
          .eq("user_id", targetUserId)),
      readAllRows<{ room_id: string }>(() =>
        admin.from("room_members").select("room_id").eq("user_id", targetUserId), ["room_id"]),
      readAllRows<{ id: string }>(() =>
        admin.from("story_rooms").select("id").eq("created_by", targetUserId)),
      readAllRows<Record<string, unknown>>(() =>
        admin.from("tracks").select("id, full_audio_path, vocals_path, instrumental_path")
          .eq("user_id", targetUserId)),
      readAllRows<{ room_id: string; movie_id: string }>(() =>
        admin.from("micro_scene_stories").select("room_id, movie_id")
          .or(`created_by.eq.${targetUserId},intro_title_edited_by.eq.${targetUserId},epilogue_edited_by.eq.${targetUserId}`),
        ["room_id", "movie_id"]),
    ]);
    if (profileResult.error) throw profileResult.error;
    const profile = profileResult.data as { avatar_url?: string | null } | null;
    rememberUrl(profile?.avatar_url);
    const objectPrefixes = new Set<string>();
    for (const track of tracks) {
      if (typeof track.id !== "string") continue;
      const trackPrefix = `tracks/${track.id}/`;
      objectPrefixes.add(trackPrefix);
      for (const field of TRACK_MEDIA_FIELDS) {
        rememberTrackPath(track[field], trackPrefix);
      }
    }
    for (const picture of personalPictures) {
      if (!picture.storage_path.startsWith(`${targetUserId}/`) || picture.storage_path.includes("..")) {
        throw new Error("A reported-user personal media path is invalid.");
      }
    }
    const targetTurnIds = new Set<string>();
    const turnRoomIds = new Set<string>();
    for (const turn of turns) {
      if (typeof turn.id === "string") targetTurnIds.add(turn.id);
      if (typeof turn.room_id === "string") turnRoomIds.add(turn.room_id);
      rememberFields(turn, TURN_MEDIA_FIELDS);
    }

    const roomIds = Array.from(new Set([
      ...turnRoomIds,
      ...memberships.map((item) => item.room_id),
      ...ownedRooms.map((item) => item.id),
      ...authoredStories.map((item) => item.room_id),
    ]));
    const rooms = await rowsIn<Record<string, unknown>>(
      admin,
      "story_rooms",
      "id, created_by, scene_claims, reference_images, character_a_url, character_b_url, final_video_url, final_song_url, master_video_url, master_watermarked_url, block_video_urls",
      "id",
      roomIds,
    );
    const roomsById = new Map(rooms.map((room) => [String(room.id), room] as const));
    const stories = await rowsIn<Record<string, unknown>>(
      admin,
      "micro_scene_stories",
      "room_id, movie_id, created_by, intro_title_edited_by, epilogue_edited_by, scene_clips, intro_image_url, outro_image_url, final_cut",
      "room_id",
      roomIds,
      ["room_id", "movie_id"],
    );

    const contributedRoomIds = new Set(turnRoomIds);
    const storyUpdates: { roomId: string; movieId: string; values: Record<string, unknown> }[] = [];
    for (const story of stories) {
      const roomId = String(story.room_id);
      const claims = (roomsById.get(roomId)?.scene_claims || {}) as Record<string, { user_id?: string }>;
      const sceneClips = story.scene_clips && typeof story.scene_clips === "object"
        ? story.scene_clips as Record<string, Record<string, unknown>>
        : {};
      const cleanedSceneClips = { ...sceneClips };
      let changed = false;
      for (const [sceneNumber, sceneValue] of Object.entries(sceneClips)) {
        const owner = claims[`${story.movie_id}:${sceneNumber}`]?.user_id ??
          (sceneNumber === "1" && story.created_by === targetUserId ? targetUserId : null);
        if (owner !== targetUserId || !sceneValue || typeof sceneValue !== "object") continue;
        rememberFields(sceneValue, SCENE_MEDIA_FIELDS);
        cleanedSceneClips[sceneNumber] = clearMediaFields(sceneValue);
        changed = true;
        contributedRoomIds.add(roomId);
      }
      const values: Record<string, unknown> = {};
      if (changed) values.scene_clips = cleanedSceneClips;
      for (const [field, editorField] of [
        ["intro_image_url", "intro_title_edited_by"],
        ["outro_image_url", "epilogue_edited_by"],
      ]) {
        if (story.created_by !== targetUserId && story[editorField] !== targetUserId) continue;
        // Edited cards are contributions too, including inside saved exports.
        contributedRoomIds.add(roomId);
        rememberFields(story, [field]);
        values[field] = null;
      }
      if (Object.keys(values).length) {
        if (story.final_cut && typeof story.final_cut === "object") {
          rememberFields(story.final_cut as Record<string, unknown>, ["final_video_url", "master_video_url", "master_watermarked_url"]);
        }
        values.final_cut = {};
        storyUpdates.push({ roomId, movieId: String(story.movie_id), values });
      }
    }

    const roomUpdates: { id: string; values: Record<string, unknown> }[] = [];
    for (const room of rooms) {
      const roomId = String(room.id);
      const values: Record<string, unknown> = {};
      const references = Array.isArray(room.reference_images) ? room.reference_images : [];
      if (room.created_by === targetUserId) {
        rememberFields(room, ROOM_CREATOR_MEDIA_FIELDS);
        values.reference_images = [];
        values.character_a_url = null;
        values.character_b_url = null;
      } else {
        const keptReferences = references.filter((value) => {
          if (typeof value !== "string") return true;
          const key = getOwnedObjectKey(value, targetUserId);
          if (key?.startsWith(`reference-images/drafts/${targetUserId}/`)) {
            rememberUrl(value);
            return false;
          }
          return true;
        });
        if (keptReferences.length !== references.length) values.reference_images = keptReferences;
      }
      if (contributedRoomIds.has(roomId)) {
        rememberFields(room, ROOM_EXPORT_FIELDS);
        for (const field of ROOM_EXPORT_FIELDS) {
          values[field] = field === "block_video_urls" ? [] : null;
        }
        values.final_stitch_scene_indices = [];
        values.final_stitch_includes_story_cards = false;
      }
      if (Object.keys(values).length) roomUpdates.push({ id: roomId, values });
    }

    const audioSegments = await rowsIn<{ id: string; track_id: string; audio_segment_url: string }>(
      admin,
      "audio_segments",
      "id, room_id, track_id, audio_segment_url",
      "room_id",
      Array.from(contributedRoomIds),
      ["room_id", "id"],
    );
    for (const segment of audioSegments) {
      rememberUrl(segment.audio_segment_url);
      if (/^[a-zA-Z0-9_-]{1,128}$/.test(segment.track_id)) {
        objectPrefixes.add(`tracks/${segment.track_id}/segments/`);
      }
    }

    stage = "deleting reported-user media from storage";
    const deletion = await deleteReportedUserMedia({
      userId: targetUserId,
      objectKeys: Array.from(objectKeys),
      objectPrefixes: Array.from(objectPrefixes),
      supabase: admin,
    });
    const personalStorage = admin.storage.from("personal-scene-pictures");
    for (let offset = 0; offset < personalPictures.length; offset += 100) {
      const batch = personalPictures.slice(offset, offset + 100).map((item) => item.storage_path);
      if (!batch.length) continue;
      const { error } = await personalStorage.remove(batch);
      if (error) throw error;
    }

    stage = "purging cached reported-user media";
    const r2PublicBase = Deno.env.get("R2_PUBLIC_URL")?.replace(/\/$/, "");
    if (r2PublicBase) {
      for (const prefix of objectPrefixes) urls.add(`${r2PublicBase}/${prefix}`);
      for (const key of objectKeys) urls.add(`${r2PublicBase}/${key}`);
    }
    await purgeReportedUserMediaCache(targetUserId, Array.from(urls), cachePurgeConfig());

    stage = "clearing removed media references";
    for (const turnId of targetTurnIds) {
      const { error } = await admin.from("story_turns").update({
        clip_video_url: null,
        watermarked_clip_url: null,
        last_frame_url: null,
        reference_image_urls: [],
        shot_1_audio_url: null,
        shot_1_video_url: null,
        shot_2_audio_url: null,
        shot_2_video_url: null,
      }).eq("id", turnId);
      if (error) throw error;
    }
    if (audioSegments.length) {
      const { error } = await admin.from("audio_segments").delete()
        .in("id", audioSegments.map((segment) => segment.id));
      if (error) throw error;
    }
    if (tracks.length) {
      const { error } = await admin.from("tracks").delete().eq("user_id", targetUserId);
      if (error) throw error;
    }
    for (const story of storyUpdates) {
      const { error } = await admin.from("micro_scene_stories").update(story.values)
        .eq("room_id", story.roomId).eq("movie_id", story.movieId);
      if (error) throw error;
    }
    for (const room of roomUpdates) {
      const { error } = await admin.from("story_rooms").update(room.values).eq("id", room.id);
      if (error) throw error;
    }
    if (profile) {
      const { error } = await admin.from("profiles").update({ avatar_url: null }).eq("id", targetUserId);
      if (error) throw error;
    }
    if (personalPictures.length) {
      const { error } = await admin.from("personal_scene_pictures").delete().eq("user_id", targetUserId);
      if (error) throw error;
    }

    stage = "recording completed removal";
    const finish = await admin.rpc("finish_reported_user_media_removal", { p_report_id: reportId });
    if (finish.error) throw finish.error;
    return reply(200, { success: true, ...deletion });
  } catch (error) {
    console.error(`Reported-user media removal failed while ${stage}:`, error);
    return reply(500, { error: `Could not finish ${stage}. Retry removal from this report.` });
  }
});
