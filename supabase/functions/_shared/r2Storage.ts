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
  const bodyBytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  await s3.send(new PutObjectCommand({
    Bucket: r2Bucket,
    Key: cleanKey,
    Body: bodyBytes,
    ContentType: contentType,
  }));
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
      await supabase.storage.from("story-media").remove([cleanKey]);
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
