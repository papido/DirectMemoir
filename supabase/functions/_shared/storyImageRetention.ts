import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command } from "npm:@aws-sdk/client-s3";
import { getR2BucketName, getR2Client } from "./r2Storage.ts";

export const STORY_IMAGE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_KEY = /^rooms\/[^/]+\/movies\/[^/]+\/(?:intro|outro)_[^/]+\.(?:png|jpe?g|webp)$/i;

export function storyImageKey(url: string): string | null {
  try {
    const path = decodeURIComponent(new URL(url).pathname);
    const key = path.slice(path.indexOf("/rooms/") + 1);
    return IMAGE_KEY.test(key) ? key : null;
  } catch {
    return null;
  }
}

/** Expire individual story stills by upload time, including old retakes. */
export async function cleanupStoryImages(supabase: any, now = Date.now()): Promise<number> {
  const r2 = getR2Client();
  if (!r2) throw new Error("R2 credentials are required for story image cleanup.");
  const cutoff = now - STORY_IMAGE_LIFETIME_MS;
  const liveKeys = new Set<string>();
  let deletedCount = 0;
  let continuationToken: string | undefined;
  do {
    const page = await r2.send(new ListObjectsV2Command({
      Bucket: getR2BucketName(), Prefix: "rooms/", ContinuationToken: continuationToken,
    }));
    const expiredKeys: string[] = [];
    for (const item of page.Contents || []) {
      if (!item.Key || !IMAGE_KEY.test(item.Key)) continue;
      if (item.LastModified && item.LastModified.getTime() <= cutoff) {
        expiredKeys.push(item.Key);
      } else {
        liveKeys.add(item.Key);
      }
    }
    if (expiredKeys.length) {
      const result = await r2.send(new DeleteObjectsCommand({
        Bucket: getR2BucketName(), Delete: { Objects: expiredKeys.map((Key) => ({ Key })) },
      }));
      if (result.Errors?.length) throw new Error("Could not delete all expired story images; cleanup will retry.");
      deletedCount += expiredKeys.length;
    }
    continuationToken = page.NextContinuationToken;
  } while (continuationToken);

  // Clear broken references too, so a failed metadata update is retried on the
  // next run even when the old file was already removed. Guard against retakes.
  for (let offset = 0; ; offset += 500) {
    const { data: stories, error } = await supabase.from("micro_scene_stories")
      .select("room_id, movie_id, intro_image_url, outro_image_url")
      .order("room_id").order("movie_id").range(offset, offset + 499);
    if (error) throw error;
    for (const story of stories || []) {
      for (const field of ["intro_image_url", "outro_image_url"] as const) {
        const url = story[field];
        if (typeof url !== "string") continue;
        const key = storyImageKey(url);
        if (!key || !key.startsWith(`rooms/${story.room_id}/movies/${story.movie_id}/`)) continue;
        let expired = !liveKeys.has(key);
        if (url.includes("/storage/v1/object/")) {
          const storage = supabase.storage.from("story-media");
          const split = key.lastIndexOf("/");
          const filename = key.slice(split + 1);
          const { data: files, error: listError } = await storage.list(key.slice(0, split), {
            search: filename, limit: 1000,
          });
          if (listError) throw listError;
          const file = files?.find((item: any) => item.name === filename);
          const createdAt = file?.created_at ? Date.parse(file.created_at) : NaN;
          expired = !file || (Number.isFinite(createdAt) && createdAt <= cutoff);
          if (expired && file) {
            const { error: removeError } = await storage.remove([key]);
            if (removeError) throw removeError;
            deletedCount++;
          }
        } else if (expired) {
          // A retake can be uploaded after the listing snapshot. Recheck it
          // before clearing the current URL; transient errors must not erase it.
          try {
            const current = await r2.send(new HeadObjectCommand({ Bucket: getR2BucketName(), Key: key }));
            expired = Boolean(current.LastModified && current.LastModified.getTime() <= cutoff);
            if (expired) {
              const result = await r2.send(new DeleteObjectsCommand({
                Bucket: getR2BucketName(), Delete: { Objects: [{ Key: key }] },
              }));
              if (result.Errors?.length) throw new Error(`Could not delete expired image ${key}`);
              deletedCount++;
            }
          } catch (error: any) {
            if (error?.$metadata?.httpStatusCode !== 404 &&
                !["NotFound", "NoSuchKey"].includes(error?.name)) throw error;
          }
        }
        if (!expired) continue;
        const { error: updateError } = await supabase.from("micro_scene_stories")
          .update({ [field]: null }).eq("room_id", story.room_id)
          .eq("movie_id", story.movie_id).eq(field, url);
        if (updateError) throw updateError;
      }
    }
    if (!stories || stories.length < 500) break;
  }
  return deletedCount;
}
