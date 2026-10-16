// Cloudflare R2 storage for new media; legacy Supabase objects remain deletable during migration.

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "npm:@aws-sdk/client-s3";
import { getSignedUrl } from "npm:@aws-sdk/s3-request-presigner";
import { crewMediaPrefixes } from "./mediaCachePurge.ts";

export interface StorageUploadParams {
  key: string;
  data: Uint8Array | ArrayBuffer;
  contentType: string;
  bucketName?: string;
}

export interface StorageDeleteParams {
  key: string;
  supabase?: any;
  bucketName?: string;
}

export interface StorageDeletePrefixParams {
  prefix: string;
  supabase?: any;
  bucketName?: string;
}

export interface DeleteShortMovieMediaParams {
  roomId: string;
  movieId: string;
  legacyKeys?: string[];
  supabase: any;
  bucketName?: string;
}

export interface DeleteCrewRoomMediaParams {
  roomId: string;
  creatorId?: string;
  supabase: any;
  bucketName?: string;
}

let cachedS3Client: S3Client | null = null;

export function isR2Configured(): boolean {
  const accountId = Deno.env.get("R2_ACCOUNT_ID");
  const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID");
  const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY");
  return Boolean(accountId && accessKeyId && secretAccessKey);
}

export function getR2Client(): S3Client | null {
  if (!isR2Configured()) {
    return null;
  }
  if (!cachedS3Client) {
    const accountId = Deno.env.get("R2_ACCOUNT_ID")!;
    const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID")!;
    const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY")!;

    cachedS3Client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
  }
  return cachedS3Client;
}

export function getR2BucketName(overrideBucket?: string): string {
  return overrideBucket || Deno.env.get("R2_BUCKET_NAME") || "directmemoir-media";
}

export function getR2PublicUrl(key: string): string {
  const customPublicBase = Deno.env.get("R2_PUBLIC_URL");
  const cleanKey = key.startsWith("/") ? key.slice(1) : key;
  if (!customPublicBase || !/^https:\/\/[^/]+$/.test(customPublicBase.replace(/\/$/, ""))) {
    throw new Error("R2_PUBLIC_URL must be a production HTTPS custom domain.");
  }
  const base = customPublicBase.replace(/\/$/, "");
  if (new URL(base).hostname.endsWith("r2.dev")) {
    throw new Error("R2_PUBLIC_URL must use a custom domain for production.");
  }
  return `${base}/${cleanKey}`;
}

export function isR2PublicUrl(url: string): boolean {
  const base = Deno.env.get("R2_PUBLIC_URL")?.replace(/\/$/, "");
  return Boolean(base && url.startsWith(`${base}/`));
}

/** Delete one reported object from its configured origin, failing on errors. */
export async function deleteReportedItemObject(urlValue: string, supabase: any): Promise<void> {
  let url: URL;
  try {
    url = new URL(urlValue);
  } catch {
    throw new Error("The reported media URL is invalid.");
  }
  if (url.protocol !== "https:") throw new Error("Only HTTPS reported media can be removed.");

  const r2Bases = [Deno.env.get("R2_PUBLIC_URL"), Deno.env.get("R2_LEGACY_PUBLIC_URL")]
    .filter((base): base is string => Boolean(base))
    .map((base) => {
      try { return new URL(base); } catch { return null; }
    })
    .filter((base): base is URL => base !== null);
  const r2Base = r2Bases.find((base) => url.host === base.host &&
    url.pathname.startsWith(`${base.pathname.replace(/\/$/, "")}/`));
  if (r2Base) {
    const marker = `${r2Base.pathname.replace(/\/$/, "")}/`;
    let key: string;
    try { key = decodeURIComponent(url.pathname.slice(marker.length)); } catch {
      throw new Error("The reported R2 media path is invalid.");
    }
    if (!key || key.includes("..") || key.includes("\\") || key.startsWith("/")) {
      throw new Error("The reported R2 media path is invalid.");
    }
    const s3 = getR2Client();
    if (!s3) throw new Error("R2 credentials are required to remove this reported media.");
    await s3.send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: key }));
    const { error } = await supabase.storage.from("story-media").remove([key]);
    if (error) throw error;
    return;
  }

  const serviceUrl = Deno.env.get("SUPABASE_URL");
  if (!serviceUrl || new URL(serviceUrl).host !== url.host) {
    throw new Error("The reported media is not stored in a managed media bucket.");
  }
  const match = url.pathname.match(/^\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+)$/);
  if (!match || !["story-media", "personal-scene-pictures"].includes(match[1])) {
    throw new Error("The reported media is not stored in a managed media bucket.");
  }
  let path: string;
  try { path = decodeURIComponent(match[2]); } catch {
    throw new Error("The reported Storage media path is invalid.");
  }
  if (!path || path.includes("..") || path.includes("\\") || path.startsWith("/")) {
    throw new Error("The reported Storage media path is invalid.");
  }
  const { error } = await supabase.storage.from(match[1]).remove([path]);
  if (error) throw error;
}

/** Use the R2 S3 API for server-side reads instead of the throttled r2.dev URL. */
export async function getStitchDownloadUrl(publicUrl: string): Promise<string> {
  const publicBases = [Deno.env.get("R2_PUBLIC_URL"), Deno.env.get("R2_LEGACY_PUBLIC_URL")]
    .filter(Boolean).map((url) => url!.replace(/\/$/, ""));
  const r2 = getR2Client();
  const publicBase = publicBases.find((base) => publicUrl.startsWith(`${base}/`));
  if (!r2 || !publicBase) {
    return publicUrl;
  }

  const objectKey = decodeURIComponent(
    publicUrl.slice(publicBase.length + 1).split(/[?#]/, 1)[0],
  );
  if (!objectKey) return publicUrl;

  return await getSignedUrl(
    r2,
    new GetObjectCommand({ Bucket: getR2BucketName(), Key: objectKey }),
    { expiresIn: 15 * 60 },
  );
}

/**
 * Uploads new media to R2. A failed upload must fail the operation instead of
 * placing some production videos in Supabase Storage.
 */
export async function uploadToR2(params: StorageUploadParams): Promise<string> {
  const { key, data, contentType, bucketName } = params;
  const cleanKey = key.startsWith("/") ? key.slice(1) : key;
  const s3 = getR2Client();
  const r2Bucket = getR2BucketName(bucketName);
  if (!s3) {
    throw new Error("R2 credentials are required for media uploads.");
  }
  const publicUrl = getR2PublicUrl(cleanKey);
  const roomId = cleanKey.match(/^(?:rooms|reference-images|frames|voice-audio)\/(?:drafts\/[0-9a-f-]{36}\/)?([0-9a-f-]{36})\//i)?.[1] ?? null;
  const serviceUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const callStorageRpc = async (name: string, body: unknown) => {
    if (!serviceUrl || !serviceKey) throw new Error("Storage moderation configuration is missing.");
    const response = await fetch(`${serviceUrl}/rest/v1/rpc/${name}`, {
      method: "POST", headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok || (await response.json()) !== true) throw new Error("This crew is unavailable for media publication.");
  };
  await callStorageRpc("get_room_storage_write_access", { p_room_id: roomId });
  const bodyBytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  await s3.send(new PutObjectCommand({
    Bucket: r2Bucket,
    Key: cleanKey,
    Body: bodyBytes,
    ContentType: contentType,
    CacheControl: "no-store",
  }));
  try {
    if (contentType.startsWith("image/")) {
      await callStorageRpc("approve_uploaded_image", { p_url: publicUrl, p_room_id: roomId });
    } else {
      await callStorageRpc("get_room_storage_write_access", { p_room_id: roomId });
    }
  } catch (error) {
    // A generation already in flight must not republish media after takedown.
    await s3.send(new DeleteObjectCommand({ Bucket: r2Bucket, Key: cleanKey }));
    throw error;
  }
  return publicUrl;
}

/**
 * Deletes a single object from Cloudflare R2 and/or Supabase Storage.
 */
export async function deleteFromR2AndSupabase(params: StorageDeleteParams): Promise<boolean> {
  const { key, supabase, bucketName } = params;
  const cleanKey = key.startsWith("/") ? key.slice(1) : key;
  const s3 = getR2Client();
  const r2Bucket = getR2BucketName(bucketName);
  let success = false;

  if (s3) {
    try {
      await s3.send(
        new DeleteObjectCommand({
          Bucket: r2Bucket,
          Key: cleanKey,
        })
      );
      console.log(`🗑️ [R2] Deleted ${cleanKey} from ${r2Bucket}`);
      success = true;
    } catch (err) {
      console.warn(`⚠️ [R2] Error deleting ${cleanKey}:`, err);
    }
  }

  if (supabase) {
    try {
      const { error } = await supabase.storage.from("story-media").remove([cleanKey]);
      if (error) throw error;
      success = true;
    } catch (err) {
      console.warn(`⚠️ [Supabase Storage] Error deleting ${cleanKey}:`, err);
    }
  }

  return success;
}

/**
 * Deletes all objects matching a prefix from Cloudflare R2 and Supabase Storage.
 */
export async function deletePrefixFromR2AndSupabase(params: StorageDeletePrefixParams): Promise<number> {
  const { prefix, supabase, bucketName } = params;
  const cleanPrefix = prefix.startsWith("/") ? prefix.slice(1) : prefix;
  const s3 = getR2Client();
  const r2Bucket = getR2BucketName(bucketName);
  let deletedCount = 0;

  if (s3) {
    try {
      let continuationToken: string | undefined;
      do {
        const listRes = await s3.send(
          new ListObjectsV2Command({
            Bucket: r2Bucket,
            Prefix: cleanPrefix,
            ContinuationToken: continuationToken,
          })
        );

        if (listRes.Contents && listRes.Contents.length > 0) {
          const keysToDelete = listRes.Contents
            .map((obj: { Key?: string }) => obj.Key ? { Key: obj.Key } : null)
            .filter(Boolean) as { Key: string }[];

          if (keysToDelete.length > 0) {
            await s3.send(
              new DeleteObjectsCommand({
                Bucket: r2Bucket,
                Delete: { Objects: keysToDelete },
              })
            );
            deletedCount += keysToDelete.length;
            console.log(`🗑️ [R2] Purged ${keysToDelete.length} objects under ${cleanPrefix}`);
          }
        }
        continuationToken = listRes.NextContinuationToken;
      } while (continuationToken);
    } catch (err) {
      console.error(`❌ [R2] Error deleting prefix ${cleanPrefix}:`, err);
      throw err;
    }
  }

  if (supabase) {
    try {
      const { data: fileList } = await supabase.storage.from("story-media").list(cleanPrefix);
      if (fileList && fileList.length > 0) {
        const pathsToDelete = fileList.map((f: any) => `${cleanPrefix}/${f.name}`);
        await supabase.storage.from("story-media").remove(pathsToDelete);
        deletedCount += pathsToDelete.length;
        console.log(`🗑️ [Supabase Storage] Purged ${pathsToDelete.length} files under ${cleanPrefix}`);
      }
    } catch (err) {
      console.warn(`⚠️ [Supabase Storage] Error deleting prefix ${cleanPrefix}:`, err);
    }
  }

  return deletedCount;
}

/** Delete only generated scene clips, preserving master_film_*.mp4 in the same movie folders. */
export async function deleteSceneClips(params: StorageDeletePrefixParams): Promise<number> {
  const { prefix, supabase, bucketName } = params;
  const cleanPrefix = prefix.replace(/^\/+/, "").replace(/\/*$/, "/");
  const s3 = getR2Client();
  let deletedCount = 0;
  if (s3) {
    let continuationToken: string | undefined;
    do {
      const page = await s3.send(new ListObjectsV2Command({
        Bucket: getR2BucketName(bucketName), Prefix: cleanPrefix,
        ContinuationToken: continuationToken,
      }));
      const sceneKeys = (page.Contents || []).map((item) => item.Key)
        .filter((key): key is string => Boolean(key && /\/scene_\d+_[^/]+\.mp4$/.test(key)));
      if (sceneKeys.length) {
        await s3.send(new DeleteObjectsCommand({
          Bucket: getR2BucketName(bucketName),
          Delete: { Objects: sceneKeys.map((Key) => ({ Key })) },
        }));
        deletedCount += sceneKeys.length;
      }
      continuationToken = page.NextContinuationToken;
    } while (continuationToken);
  }

  // Legacy scene uploads may still exist in Supabase Storage.
  if (supabase) {
    const { data: movieFolders } = await supabase.storage.from("story-media").list(cleanPrefix.replace(/\/$/, ""));
    for (const folder of movieFolders || []) {
      if (!folder.name) continue;
      const folderPath = `${cleanPrefix}${folder.name}`;
      const { data: files } = await supabase.storage.from("story-media").list(folderPath);
      const paths = (files || []).filter((file: { name: string }) => /^scene_\d+_[^/]+\.mp4$/.test(file.name))
        .map((file: { name: string }) => `${folderPath}/${file.name}`);
      if (paths.length) {
        const { error } = await supabase.storage.from("story-media").remove(paths);
        if (error) throw error;
        deletedCount += paths.length;
      }
    }
  }
  return deletedCount;
}

/** Delete stitched master files 90 days after upload, including non-primary movies. */
export async function deleteExpiredMasterCuts(
  cutoff: Date,
  protectedKeys: ReadonlySet<string> = new Set(),
): Promise<number> {
  const s3 = getR2Client();
  if (!s3) throw new Error("R2 credentials are required for master cleanup.");
  let deletedCount = 0;
  let continuationToken: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({
      Bucket: getR2BucketName(),
      Prefix: "rooms/",
      ContinuationToken: continuationToken,
    }));
    const keys = (page.Contents || [])
      .filter((object) =>
        object.Key &&
        object.LastModified &&
        object.LastModified <= cutoff &&
        !protectedKeys.has(object.Key) &&
        /^rooms\/[^/]+\/(?:movies\/[^/]+\/)?master_film_[^/]+\.mp4$/.test(object.Key)
      )
      .map((object) => ({ Key: object.Key! }));
    if (keys.length > 0) {
      await s3.send(new DeleteObjectsCommand({
        Bucket: getR2BucketName(),
        Delete: { Objects: keys },
      }));
      deletedCount += keys.length;
    }
    continuationToken = page.NextContinuationToken;
  } while (continuationToken);
  return deletedCount;
}

/** Delete one movie's files only; legacy exact keys are restricted to its room root. */
export async function deleteShortMovieMedia(
  params: DeleteShortMovieMediaParams,
): Promise<{ r2Deleted: number; supabaseDeleted: number }> {
  const { roomId, movieId, legacyKeys = [], supabase, bucketName } = params;
  if (!/^[0-9a-f-]{36}$/i.test(roomId) || !/^[a-zA-Z0-9_-]{1,80}$/.test(movieId)) {
    throw new Error("Invalid room or movie id for media deletion.");
  }

  const prefix = `rooms/${roomId}/movies/${movieId}/`;
  const permittedLegacyKeys = legacyKeys.filter((key) => {
    if (!key.startsWith(`rooms/${roomId}/`) || key.includes("/movies/")) return false;
    const filename = key.slice(`rooms/${roomId}/`.length);
    return !filename.includes("/") &&
      /^(?:scene_\d+_[^/]+|master_film[^/]*|watermarked_\d+)\.mp4$/i.test(filename);
  });

  const r2 = getR2Client();
  if (!r2) throw new Error("R2 credentials are required to delete movie videos.");
  const r2Keys = new Set<string>(permittedLegacyKeys);

  let continuationToken: string | undefined;
  do {
    const page = await r2.send(new ListObjectsV2Command({
      Bucket: getR2BucketName(bucketName),
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));
    for (const item of page.Contents || []) {
      if (item.Key) r2Keys.add(item.Key);
    }
    continuationToken = page.NextContinuationToken;
  } while (continuationToken);

  const allR2Keys = Array.from(r2Keys);
  let r2Deleted = 0;
  for (let offset = 0; offset < allR2Keys.length; offset += 1000) {
    const result = await r2.send(new DeleteObjectsCommand({
      Bucket: getR2BucketName(bucketName),
      Delete: { Objects: allR2Keys.slice(offset, offset + 1000).map((Key) => ({ Key })) },
    }));
    if (result.Errors?.length) {
      throw new Error(`R2 could not delete ${result.Errors.length} movie objects.`);
    }
    r2Deleted += allR2Keys.slice(offset, offset + 1000).length;
  }

  const storage = supabase.storage.from("story-media");
  const legacyPaths = new Set<string>(permittedLegacyKeys);
  const listFolder = async (folderPath: string): Promise<void> => {
    let offset = 0;
    while (true) {
      const { data, error } = await storage.list(folderPath, {
        limit: 1000,
        offset,
      });
      if (error) throw error;
      const files = data || [];
      for (const item of files) {
        if (!item.name || item.name === ".emptyFolderPlaceholder") continue;
        const itemPath = `${folderPath}/${item.name}`;
        if (item.id == null && item.metadata == null) {
          await listFolder(itemPath);
        } else {
          legacyPaths.add(itemPath);
        }
      }
      if (files.length < 1000) break;
      offset += files.length;
    }
  };
  await listFolder(prefix.replace(/\/$/, ""));

  const allLegacyPaths = Array.from(legacyPaths);
  let supabaseDeleted = 0;
  for (let offset = 0; offset < allLegacyPaths.length; offset += 100) {
    const batch = allLegacyPaths.slice(offset, offset + 100);
    const { error } = await storage.remove(batch);
    if (error) throw error;
    supabaseDeleted += batch.length;
  }

  return { r2Deleted, supabaseDeleted };
}

/** Remove every media object owned by one crew room, including all movie folders. */
export async function deleteCrewRoomMedia(
  params: DeleteCrewRoomMediaParams,
): Promise<{ r2Deleted: number; supabaseDeleted: number }> {
  const { roomId, supabase, bucketName } = params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomId)) {
    throw new Error("Invalid room id for media deletion.");
  }

  const prefixes = crewMediaPrefixes(roomId, params.creatorId);
  const r2 = getR2Client();
  if (!r2) throw new Error("R2 credentials are required to delete crew room media.");
  const bucket = getR2BucketName(bucketName);
  const r2Keys: string[] = [];
  for (const prefix of prefixes) {
    let continuationToken: string | undefined;
    do {
      const page = await r2.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }));
      for (const item of page.Contents || []) {
        if (item.Key) r2Keys.push(item.Key);
      }
      continuationToken = page.NextContinuationToken;
    } while (continuationToken);
  }

  let r2Deleted = 0;
  for (let offset = 0; offset < r2Keys.length; offset += 1000) {
    const batch = r2Keys.slice(offset, offset + 1000);
    const result = await r2.send(new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: { Objects: batch.map((Key) => ({ Key })) },
    }));
    if (result.Errors?.length) {
      throw new Error(`R2 could not delete ${result.Errors.length} crew room objects.`);
    }
    r2Deleted += batch.length;
  }

  // Supabase Storage has no recursive delete; enumerate all legacy folders first.
  const storage = supabase.storage.from("story-media");
  const legacyPaths: string[] = [];
  const listFolder = async (folderPath: string): Promise<void> => {
    let offset = 0;
    while (true) {
      const { data, error } = await storage.list(folderPath, { limit: 1000, offset });
      if (error) throw error;
      const files = data || [];
      for (const item of files) {
        if (!item.name || item.name === ".emptyFolderPlaceholder") continue;
        const itemPath = `${folderPath}/${item.name}`;
        if (item.id == null && item.metadata == null) {
          await listFolder(itemPath);
        } else {
          legacyPaths.push(itemPath);
        }
      }
      if (files.length < 1000) break;
      offset += files.length;
    }
  };
  for (const prefix of prefixes) {
    await listFolder(prefix.replace(/\/$/, ""));
  }

  let supabaseDeleted = 0;
  for (let offset = 0; offset < legacyPaths.length; offset += 100) {
    const batch = legacyPaths.slice(offset, offset + 100);
    const { error } = await storage.remove(batch);
    if (error) throw error;
    supabaseDeleted += batch.length;
  }

  return { r2Deleted, supabaseDeleted };
}

/** Delete user-owned objects plus explicitly attributed media objects. */
export async function deleteReportedUserMedia(params: {
  userId: string;
  objectKeys: string[];
  objectPrefixes?: string[];
  supabase: any;
}): Promise<{ r2Deleted: number; supabaseDeleted: number }> {
  const { userId, supabase } = params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId)) {
    throw new Error("Invalid reported account for media deletion.");
  }

  const prefixes = [
    `profile-avatars/${userId}/`,
    `reference-images/drafts/${userId}/`,
  ];
  for (const prefix of params.objectPrefixes || []) {
    if (!/^tracks\/[a-zA-Z0-9_-]{1,128}\//.test(prefix) || prefix.includes("..") || prefix.includes("\\")) {
      throw new Error("Invalid media prefix for reported account.");
    }
    prefixes.push(prefix);
  }
  const keys = new Set<string>();
  for (const key of params.objectKeys) {
    const cleanKey = key.replace(/^\/+/, "");
    if (cleanKey.includes("..") || cleanKey.includes("\\") || cleanKey.startsWith("/")) {
      throw new Error("Invalid media object path for reported account.");
    }
    if (/^(rooms|reference-images|frames|voice-audio|profile-avatars|tracks)\//.test(cleanKey)) {
      keys.add(cleanKey);
    }
  }

  const s3 = getR2Client();
  if (!s3) throw new Error("R2 credentials are required to remove reported account media.");
  const bucket = getR2BucketName();
  for (const prefix of prefixes) {
    let continuationToken: string | undefined;
    do {
      const page = await s3.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }));
      for (const item of page.Contents || []) {
        if (item.Key) keys.add(item.Key);
      }
      continuationToken = page.NextContinuationToken;
    } while (continuationToken);
  }

  const allKeys = Array.from(keys);
  let r2Deleted = 0;
  for (let offset = 0; offset < allKeys.length; offset += 1000) {
    const batch = allKeys.slice(offset, offset + 1000);
    const result = await s3.send(new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: { Objects: batch.map((Key) => ({ Key })) },
    }));
    if (result.Errors?.length) {
      throw new Error(`R2 could not delete ${result.Errors.length} reported account objects.`);
    }
    r2Deleted += batch.length;
  }

  const storage = supabase.storage.from("story-media");
  const legacyPaths = new Set(allKeys);
  const listFolder = async (folderPath: string): Promise<void> => {
    let offset = 0;
    while (true) {
      const { data, error } = await storage.list(folderPath, { limit: 1000, offset });
      if (error) throw error;
      const files = data || [];
      for (const item of files) {
        if (!item.name || item.name === ".emptyFolderPlaceholder") continue;
        const itemPath = `${folderPath}/${item.name}`;
        if (item.id == null && item.metadata == null) await listFolder(itemPath);
        else legacyPaths.add(itemPath);
      }
      if (files.length < 1000) break;
      offset += files.length;
    }
  };
  for (const prefix of prefixes) await listFolder(prefix.replace(/\/$/, ""));

  const allLegacyPaths = Array.from(legacyPaths);
  let supabaseDeleted = 0;
  for (let offset = 0; offset < allLegacyPaths.length; offset += 100) {
    const batch = allLegacyPaths.slice(offset, offset + 100);
    const { error } = await storage.remove(batch);
    if (error) throw error;
    supabaseDeleted += batch.length;
  }
  return { r2Deleted, supabaseDeleted };
}
