// Supabase Edge Function Shared Utility: Cloudflare R2 / S3 Storage with Supabase Fallback
// Provides resilient object upload, deletion, and public URL generation for video clips and master cuts.

import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "npm:@aws-sdk/client-s3";

export interface StorageUploadParams {
  key: string;
  data: Uint8Array | ArrayBuffer;
  contentType: string;
  supabase?: any;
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

export function getR2PublicUrl(key: string, overrideBucket?: string): string {
  const customPublicBase = Deno.env.get("R2_PUBLIC_URL");
  const cleanKey = key.startsWith("/") ? key.slice(1) : key;
  if (customPublicBase) {
    const base = customPublicBase.endsWith("/") ? customPublicBase.slice(0, -1) : customPublicBase;
    return `${base}/${cleanKey}`;
  }
  const accountId = Deno.env.get("R2_ACCOUNT_ID") || "";
  const bucket = getR2BucketName(overrideBucket);
  return `https://${bucket}.${accountId}.r2.cloudflarestorage.com/${cleanKey}`;
}

/**
 * Uploads data to Cloudflare R2 if configured; otherwise gracefully falls back to Supabase Storage.
 * Returns the accessible public URL of the uploaded object.
 */
export async function uploadToR2OrSupabase(params: StorageUploadParams): Promise<string> {
  const { key, data, contentType, supabase, bucketName } = params;
  const cleanKey = key.startsWith("/") ? key.slice(1) : key;
  const s3 = getR2Client();
  const r2Bucket = getR2BucketName(bucketName);

  if (s3) {
    try {
      console.log(`☁️ [R2] Uploading ${cleanKey} to Cloudflare R2 bucket: ${r2Bucket}...`);
      const bodyBytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      await s3.send(
        new PutObjectCommand({
          Bucket: r2Bucket,
          Key: cleanKey,
          Body: bodyBytes,
          ContentType: contentType,
        })
      );
      const publicUrl = getR2PublicUrl(cleanKey, r2Bucket);
      console.log(`✅ [R2] Upload successful: ${publicUrl}`);
      return publicUrl;
    } catch (r2Err) {
      console.warn(`⚠️ [R2] Upload error to Cloudflare R2, falling back to Supabase Storage:`, r2Err);
    }
  }

  // Graceful fallback to Supabase Storage
  if (supabase) {
    console.log(`📦 [Supabase Storage] Uploading ${cleanKey} to story-media bucket...`);
    const { error: uploadError } = await supabase.storage
      .from("story-media")
      .upload(cleanKey, data, {
        contentType,
        upsert: true,
      });

    if (uploadError) {
      console.error(`❌ [Supabase Storage] Upload failed:`, uploadError);
      throw uploadError;
    }

    const { data: { publicUrl } } = supabase.storage
      .from("story-media")
      .getPublicUrl(cleanKey);
    console.log(`✅ [Supabase Storage] Upload successful: ${publicUrl}`);
    return publicUrl;
  }

  throw new Error("Neither Cloudflare R2 nor Supabase Storage client available for upload.");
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
      console.warn(`⚠️ [R2] Error deleting prefix ${cleanPrefix}:`, err);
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
