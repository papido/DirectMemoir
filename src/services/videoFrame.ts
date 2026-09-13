// Video Frame Extractor & Storage Uploader
import * as VideoThumbnails from 'expo-video-thumbnails';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from './supabase';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://xyzcompany.supabase.co';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.dummy_anon_key';

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
function decodeBase64ToUint8Array(input: string): Uint8Array {
  const str = input.replace(/=+$/, '');
  const bytes = new Uint8Array((str.length * 3) >> 2);
  let byteIndex = 0;
  for (let i = 0; i < str.length; i += 4) {
    const encoded1 = B64_CHARS.indexOf(str.charAt(i));
    const encoded2 = B64_CHARS.indexOf(str.charAt(i + 1));
    const encoded3 = B64_CHARS.indexOf(str.charAt(i + 2));
    const encoded4 = B64_CHARS.indexOf(str.charAt(i + 3));

    const byte1 = (encoded1 << 2) | (encoded2 >> 4);
    bytes[byteIndex++] = byte1;

    if (encoded3 !== -1) {
      const byte2 = ((encoded2 & 15) << 4) | (encoded3 >> 2);
      bytes[byteIndex++] = byte2;
    }
    if (encoded4 !== -1) {
      const byte3 = ((encoded3 & 3) << 6) | encoded4;
      bytes[byteIndex++] = byte3;
    }
  }
  return bytes.subarray(0, byteIndex);
}

/**
 * Upload an extracted video frame to Supabase Storage bucket 'story-media'
 */
export async function uploadFrameImage(
  roomId: string,
  imageUri: string,
  sceneIndex: number = 1
): Promise<string> {
  if (imageUri.startsWith('http://') || imageUri.startsWith('https://')) {
    return imageUri;
  }

  try {
    const filename = `scene_${sceneIndex}_last_frame_${Date.now()}.jpg`;
    const filePath = `frames/${roomId}/${filename}`;
    const cleanUrl = SUPABASE_URL.replace(/\/$/, '');

    if (imageUri.startsWith('file://') || imageUri.startsWith('ph://') || imageUri.startsWith('content://')) {
      try {
        const uploadEndpoint = `${cleanUrl}/storage/v1/object/story-media/${filePath}`;
        const uploadResponse = await FileSystem.uploadAsync(uploadEndpoint, imageUri, {
          httpMethod: 'POST',
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: {
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            apikey: SUPABASE_ANON_KEY,
            'Content-Type': 'image/jpeg',
            'x-upsert': 'true',
          },
        });

        if (uploadResponse.status >= 200 && uploadResponse.status < 300) {
          const { data: { publicUrl } } = supabase.storage
            .from('story-media')
            .getPublicUrl(filePath);
          return publicUrl || imageUri;
        }
      } catch (nativeUploadErr) {
        console.warn('Native FileSystem.uploadAsync frame error:', nativeUploadErr);
      }
    }

    // Fallback: Pure JS Base64 upload
    try {
      const base64 = await FileSystem.readAsStringAsync(imageUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const binary = decodeBase64ToUint8Array(base64);

      const { error: uploadError } = await supabase.storage
        .from('story-media')
        .upload(filePath, binary, {
          contentType: 'image/jpeg',
          upsert: true,
        });

      if (!uploadError) {
        const { data: { publicUrl } } = supabase.storage
          .from('story-media')
          .getPublicUrl(filePath);
        return publicUrl || imageUri;
      }
    } catch (base64Err) {
      console.warn('Base64 upload error for frame:', base64Err);
    }
  } catch (err) {
    console.warn('uploadFrameImage error:', err);
  }

  return imageUri;
}

/**
 * Checks whether a given URL is an extracted scene video frame screenshot
 */
export function isFrameScreenshot(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const u = url.trim();
  if (!u.startsWith('http://') && !u.startsWith('https://') && !u.startsWith('file://')) return false;
  return (
    u.includes('last_frame') ||
    u.includes('frames/') ||
    u.includes('thumbnail') ||
    u.includes('frame_') ||
    u.includes('extracted') ||
    u.includes('scene_frame')
  );
}

/**
 * Extracts screenshot of the last second (~9.5s timestamp) of a 10s video clip
 * and uploads it to Supabase storage to replace lead character photo input
 * for visual reference continuity into subsequent scenes.
 */
export async function extractLastFrameFromVideo(
  videoUrl: string,
  roomId?: string,
  sceneIndex: number = 1
): Promise<string | null> {
  if (!videoUrl) return null;

  // Prioritize the final second (9500ms - 9000ms) where all characters look directly at the camera
  const timestamps = [9500, 9200, 9000, 8800, 8500, 8000, 7000, 6000];
  for (const time of timestamps) {
    try {
      const result = await VideoThumbnails.getThumbnailAsync(videoUrl, {
        time,
        quality: 0.88,
      });

      if (result?.uri) {
        console.log(`📸 [extractLastFrameFromVideo] Captured last second frame at ${time}ms for Scene ${sceneIndex}`);
        if (roomId) {
          const publicUrl = await uploadFrameImage(roomId, result.uri, sceneIndex);
          return publicUrl || result.uri;
        }
        return result.uri;
      }
    } catch (err) {
      console.warn(`[extractLastFrameFromVideo] Capture at ${time}ms failed, attempting fallback timestamp:`, err);
    }
  }

  return null;
}

