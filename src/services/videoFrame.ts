// Video Frame Extractor & Storage Uploader
import * as VideoThumbnails from 'expo-video-thumbnails';
import { uploadLocalMediaToR2 } from './r2Upload';
import { supabase } from './supabase';

/** Upload an extracted scene frame to R2. */
export async function uploadFrameImage(
  roomId: string,
  imageUri: string,
  _sceneIndex: number = 1,
): Promise<string> {
  return uploadLocalMediaToR2(supabase, roomId, imageUri, 'frame');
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
 * and uploads it to R2 to replace lead character photo input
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

