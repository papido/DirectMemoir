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
const MEDIA_FIELDS = [
  ...TURN_MEDIA_FIELDS,
  "reference_composition",
  "intro_image_url",
  "outro_image_url",
  "audio_segment_url",
  "final_video_url",
  "final_song_url",
  "master_video_url",
  "master_watermarked_url",
  "block_video_urls",
  "reference_images",
  "character_a_url",
  "character_b_url",
  "avatar_url",
  "person_image_url",
  "image_url",
  "imageUrl",
  "video_url",
  "audio_url",
] as const;
const TRACK_FIELDS = ["full_audio_path", "vocals_path", "instrumental_path"] as const;

function collectUrls(value: unknown, urls: Set<string>, key?: string): void {
  if (typeof value === "string") {
    if (key && MEDIA_FIELDS.includes(key as typeof MEDIA_FIELDS[number]) && /^https?:\/\//i.test(value)) {
      urls.add(value);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectUrls(entry, urls, key);
    return;
  }
  if (value && typeof value === "object") {
    for (const [childKey, childValue] of Object.entries(value)) collectUrls(childValue, urls, childKey);
  }
}

function mediaKeyFromUrl(value: string, userId: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  const r2Bases = [Deno.env.get("R2_PUBLIC_URL"), Deno.env.get("R2_LEGACY_PUBLIC_URL")]
    .filter((base): base is string => Boolean(base))
    .map((base) => {
      try { return new URL(base); } catch { return null; }
    })
    .filter((base): base is URL => base !== null);
  const r2Base = r2Bases.find((base) => url.host === base.host &&
    url.pathname.startsWith(`${base.pathname.replace(/\/$/, "")}/`));

  let key: string | null = null;
  if (r2Base) {
    key = url.pathname.slice(r2Base.pathname.replace(/\/$/, "").length + 1);
  } else {
    const publicMarker = "/storage/v1/object/public/story-media/";
    const signedMarker = "/storage/v1/object/sign/story-media/";
    const marker = url.pathname.includes(publicMarker) ? publicMarker
      : url.pathname.includes(signedMarker) ? signedMarker : null;
    if (marker) key = url.pathname.slice(url.pathname.indexOf(marker) + marker.length);
  }
  if (!key) return null;

  try { key = decodeURIComponent(key); } catch { return null; }
  if (key.includes("..") || key.includes("\\") || key.startsWith("/")) return null;
  if (key.startsWith(`profile-avatars/${userId}/`) ||
      key.startsWith(`reference-images/drafts/${userId}/`)) return key;
  if (/^tracks\/[a-zA-Z0-9_-]{1,128}\//.test(key)) return key;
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

async function rowsIn<T>(admin: any, table: string, columns: string, column: string, values: string[], orderColumns: string[]) {
  const rows: T[] = [];
  for (let offset = 0; offset < values.length; offset += 100) {
    const batch = values.slice(offset, offset + 100);
    rows.push(...await readAllRows<T>(
      () => admin.from(table).select(columns).in(column, batch), orderColumns,
    ));
  }
  return rows;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed." });

  let stage = "checking your session";
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return reply(401, { error: "Sign in again before deleting your account." });
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    if (!supabaseUrl || !serviceKey || !anonKey) throw new Error("Supabase account deletion is not configured.");

    const admin = createClient(supabaseUrl, serviceKey);
    const auth = await admin.auth.getUser(token);
    if (auth.error || !auth.data.user) return reply(401, { error: "Your session expired. Sign in again." });
    const userId = auth.data.user.id;
    const caller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    stage = "finding your stored media";
    const [profileResult, pictures, turns, memberships, ownedRooms, tracks] = await Promise.all([
      admin.from("profiles").select("avatar_url").eq("id", userId).maybeSingle(),
      readAllRows<{ storage_path: string; room_id: string; movie_id: string }>(() =>
        admin.from("personal_scene_pictures").select("storage_path, room_id, movie_id").eq("user_id", userId),
        ["room_id", "movie_id"]),
      readAllRows<Record<string, unknown>>(() =>
        admin.from("story_turns")
          .select("id, room_id, turn_index, user_id, clip_video_url, watermarked_clip_url, last_frame_url, reference_image_urls, shot_1_audio_url, shot_1_video_url, shot_2_audio_url, shot_2_video_url")
          .eq("user_id", userId)),
      readAllRows<{ room_id: string }>(() => admin.from("room_members").select("room_id").eq("user_id", userId), ["room_id"]),
      readAllRows<{ id: string }>(() => admin.from("story_rooms").select("id").eq("created_by", userId)),
      readAllRows<Record<string, unknown>>(() =>
        admin.from("tracks").select("id, full_audio_path, vocals_path, instrumental_path").eq("user_id", userId)),
    ]);
    if (profileResult.error) throw profileResult.error;

    const urls = new Set<string>();
    const objectKeys = new Set<string>();
    const objectPrefixes = new Set<string>();
    const rememberUrl = (value: unknown) => {
      if (typeof value !== "string") return;
      urls.add(value);
      const key = mediaKeyFromUrl(value, userId);
      if (key) objectKeys.add(key);
    };
    const rememberFields = (value: Record<string, unknown>, fields: readonly string[]) => {
      for (const field of fields) {
        const found = new Set<string>();
        collectUrls({ [field]: value[field] }, found);
        for (const url of found) rememberUrl(url);
      }
    };
    rememberUrl(profileResult.data?.avatar_url);

    for (const track of tracks) {
      if (typeof track.id !== "string") continue;
      const prefix = `tracks/${track.id}/`;
      objectPrefixes.add(prefix);
      for (const field of TRACK_FIELDS) {
        const path = track[field];
        if (typeof path !== "string") continue;
        if (/^https?:\/\//i.test(path)) {
          rememberUrl(path);
          const key = mediaKeyFromUrl(path, userId);
          if (key?.startsWith(prefix)) objectKeys.add(key);
        } else if (path.startsWith(prefix) && !path.includes("..") && !path.includes("\\")) {
          objectKeys.add(path.replace(/^\/+/, ""));
        }
      }
    }

    const turnRoomIds = new Set<string>();
    for (const turn of turns) {
      if (typeof turn.room_id === "string") turnRoomIds.add(turn.room_id);
      rememberFields(turn, TURN_MEDIA_FIELDS);
    }

    const roomIds = Array.from(new Set([
      ...turnRoomIds,
      ...memberships.map((row) => row.room_id),
      ...ownedRooms.map((row) => row.id),
    ]));
    const rooms = await rowsIn<Record<string, unknown>>(
      admin, "story_rooms",
      "id, created_by, scene_claims, reference_images, character_a_url, character_b_url, final_video_url, final_song_url, master_video_url, master_watermarked_url, block_video_urls, final_stitch_scene_indices, final_stitch_includes_story_cards, turn_order",
      "id", roomIds, ["id"],
    );
    const roomsById = new Map(rooms.map((room) => [String(room.id), room] as const));
    const stories = await rowsIn<Record<string, unknown>>(
      admin, "micro_scene_stories",
      "room_id, movie_id, created_by, scene_clips, intro_image_url, outro_image_url, final_cut",
      "room_id", roomIds, ["room_id", "movie_id"],
    );

    const contributedRooms = new Set(turnRoomIds);
    const storyUpdates: { roomId: string; movieId: string; values: Record<string, unknown> }[] = [];
    for (const story of stories) {
      const roomId = String(story.room_id);
      const claims = (roomsById.get(roomId)?.scene_claims || {}) as Record<string, { user_id?: string }>;
      const sceneClips = story.scene_clips && typeof story.scene_clips === "object"
        ? story.scene_clips as Record<string, Record<string, unknown>>
        : {};
      const cleaned = { ...sceneClips };
      let changed = false;
      for (const [sceneNumber, scene] of Object.entries(sceneClips)) {
        const owner = claims[`${story.movie_id}:${sceneNumber}`]?.user_id ??
          (sceneNumber === "1" && story.created_by === userId ? userId : null);
        if (owner !== userId || !scene || typeof scene !== "object") continue;
        rememberFields(scene, MEDIA_FIELDS);
        delete cleaned[sceneNumber];
        changed = true;
        contributedRooms.add(roomId);
      }
      const values: Record<string, unknown> = {};
      if (changed) values.scene_clips = cleaned;
      if (story.created_by === userId) {
        rememberFields(story, ["intro_image_url", "outro_image_url"]);
        values.intro_image_url = null;
        values.outro_image_url = null;
        contributedRooms.add(roomId);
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
      if (room.created_by === userId) {
        rememberFields(room, ["reference_images", "character_a_url", "character_b_url"]);
        values.reference_images = [];
        values.character_a_url = null;
        values.character_b_url = null;
      } else if (Array.isArray(room.reference_images)) {
        const kept = room.reference_images.filter((value) => {
          if (typeof value !== "string") return true;
          const key = mediaKeyFromUrl(value, userId);
          if (!key?.startsWith(`reference-images/drafts/${userId}/`)) return true;
          rememberUrl(value);
          return false;
        });
        if (kept.length !== room.reference_images.length) values.reference_images = kept;
      }
      if (contributedRooms.has(roomId)) {
        rememberFields(room, ["final_video_url", "final_song_url", "master_video_url", "master_watermarked_url", "block_video_urls"]);
        values.final_video_url = null;
        values.final_song_url = null;
        values.master_video_url = null;
        values.master_watermarked_url = null;
        values.block_video_urls = [];
        values.final_stitch_scene_indices = [];
        values.final_stitch_includes_story_cards = false;
      }
      const claims = room.scene_claims && typeof room.scene_claims === "object"
        ? room.scene_claims as Record<string, { user_id?: string }>
        : {};
      const retainedClaims = Object.fromEntries(Object.entries(claims).filter(([, claim]) => claim?.user_id !== userId));
      if (Object.keys(retainedClaims).length !== Object.keys(claims).length) values.scene_claims = retainedClaims;
      if (Array.isArray(room.turn_order)) {
        const retainedOrder = room.turn_order.filter((id) => id !== userId);
        if (retainedOrder.length !== room.turn_order.length) values.turn_order = retainedOrder;
      }
      if (Object.keys(values).length) roomUpdates.push({ id: roomId, values });
    }

    const audioSegments = await rowsIn<{ id: string; track_id: string; audio_segment_url: string }>(
      admin, "audio_segments", "id, track_id, audio_segment_url", "room_id", Array.from(contributedRooms), ["id"],
    );
    for (const segment of audioSegments) {
      rememberUrl(segment.audio_segment_url);
      if (/^[a-zA-Z0-9_-]{1,128}$/.test(segment.track_id)) objectPrefixes.add(`tracks/${segment.track_id}/segments/`);
    }

    const personalStorage = admin.storage.from("personal-scene-pictures");
    for (const picture of pictures) {
      if (!picture.storage_path.startsWith(`${userId}/`) || picture.storage_path.includes("..") || picture.storage_path.includes("\\")) {
        throw new Error("A private picture path could not be verified. Contact support before retrying.");
      }
    }

    stage = "removing files from R2 and Supabase Storage";
    const deleted = await deleteReportedUserMedia({
      userId,
      objectKeys: Array.from(objectKeys),
      objectPrefixes: Array.from(objectPrefixes),
      supabase: admin,
    });
    for (let offset = 0; offset < pictures.length; offset += 100) {
      const batch = pictures.slice(offset, offset + 100).map((picture) => picture.storage_path);
      if (!batch.length) continue;
      const { error } = await personalStorage.remove(batch);
      if (error) throw error;
    }

    stage = "purging cached media";
    await purgeReportedUserMediaCache(userId, Array.from(urls), cachePurgeConfig());

    stage = "clearing media references";
    for (const story of storyUpdates) {
      const { error } = await admin.from("micro_scene_stories").update(story.values)
        .eq("room_id", story.roomId).eq("movie_id", story.movieId);
      if (error) throw error;
    }
    for (const room of roomUpdates) {
      const { error } = await admin.from("story_rooms").update(room.values).eq("id", room.id);
      if (error) throw error;
    }
    if (audioSegments.length) {
      const { error } = await admin.from("audio_segments").delete()
        .in("id", audioSegments.map((segment) => segment.id));
      if (error) throw error;
    }

    stage = "deleting your account records";
    const deletion = await caller.rpc("delete_user_account");
    if (deletion.error) throw deletion.error;
    if (deletion.data?.success !== true) {
      throw new Error(typeof deletion.data?.error === "string"
        ? deletion.data.error
        : "The account deletion was not confirmed.");
    }

    return reply(200, {
      success: true,
      r2Deleted: deleted.r2Deleted,
      legacyStorageDeleted: deleted.supabaseDeleted,
      personalScenePicturesDeleted: pictures.length,
    });
  } catch (error) {
    console.error(`Account deletion failed while ${stage}:`, error);
    return reply(500, {
      error: `Could not finish ${stage}. Your account was not confirmed deleted. Please retry or contact support.`,
    });
  }
});
