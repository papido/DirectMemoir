// Video Frame Extractor & Storage Uploader
import * as VideoThumbnails from 'expo-video-thumbnails';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from './supabase';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://xyzcompany.supabase.co';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.dummy_anon_key';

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
    const filename = `scene_${sceneIndex}_frame_${Date.now()}.jpg`;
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

    // Fallback: Base64 upload
    const base64 = await FileSystem.readAsStringAsync(imageUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const binary = Uint8Array.from(atob(base64), c => c.charCodeAt(0));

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
  } catch (err) {
    console.warn('uploadFrameImage error:', err);
  }

  return imageUri;
}

/**
 * Extracts the actual final frame of a 10s video clip (at ~9.5s timestamp)
 * and uploads it to Supabase storage to provide true character continuity.
 */
export async function extractLastFrameFromVideo(
  videoUrl: string,
  roomId?: string,
  sceneIndex: number = 1
): Promise<string | null> {
  if (!videoUrl) return null;

  try {
    // Attempt 1: Extract at 9500ms (9.5s into the 10-second scene)
    const result = await VideoThumbnails.getThumbnailAsync(videoUrl, {
      time: 9500,
      quality: 0.85,
    });

    if (result?.uri) {
      if (roomId) {
        const publicUrl = await uploadFrameImage(roomId, result.uri, sceneIndex);
        return publicUrl || result.uri;
      }
      return result.uri;
    }
  } catch (err) {
    console.warn('[extractLastFrameFromVideo] 9.5s capture failed, attempting 8s fallback:', err);
    try {
      // Attempt 2: Extract at 8000ms in case video is slightly shorter than 10s
      const fallbackResult = await VideoThumbnails.getThumbnailAsync(videoUrl, {
        time: 8000,
        quality: 0.85,
      });

      if (fallbackResult?.uri) {
        if (roomId) {
          const publicUrl = await uploadFrameImage(roomId, fallbackResult.uri, sceneIndex);
          return publicUrl || fallbackResult.uri;
        }
        return fallbackResult.uri;
      }
    } catch (fallbackErr) {
      console.warn('[extractLastFrameFromVideo] Fallback capture error:', fallbackErr);
    }
  }

  return null;
}
