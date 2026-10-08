import type { ProjectType } from "../types";

/** Existing movies keep their original three scenes when no snapshot exists. */
export function movieSceneCount(
  projectType: ProjectType | undefined,
  sceneCount?: number | null,
): number {
  if (projectType === "friend_scene") return 4;
  if (projectType === "micro_scene") return sceneCount === 4 ? 4 : 3;
  if (projectType !== "friends_highlights") return 3;
  return Number.isInteger(sceneCount) && sceneCount! >= 1 && sceneCount! <= 6
    ? sceneCount!
    : 3;
}

/** Ignore scene URLs saved under a different short movie in the same room. */
export function movieClipUrl(
  url: unknown,
  roomId: string,
  movieId: string,
): string | null {
  if (
    typeof url !== "string" ||
    !url.trim() ||
    url === "master_stitched_playlist"
  ) {
    return null;
  }
  const moviesPath = `/rooms/${roomId}/movies/`;
  if (url.includes("/movies/")) {
    return url.includes(`${moviesPath}${movieId}/`) ? url : null;
  }

  // Legacy clips were stored directly under the room, before each short movie
  // had its own storage folder. Treat those as belonging only to the primary
  // movie (whose id is the room id), never to newer movies in that room.
  if (url.includes("/rooms/")) {
    const roomPath = `/rooms/${roomId}/`;
    if (!url.includes(roomPath) || movieId !== roomId) return null;
  }
  return url;
}

/** Earlier app versions also kept the full scene in shot_1_video_url. */
export function recoverMovieSceneClip(
  turn: { shot_1_video_url?: unknown } | null | undefined,
  roomId: string,
  movieId: string,
  sceneIndex: number,
): string | null {
  const shotUrl = movieClipUrl(turn?.shot_1_video_url, roomId, movieId);
  return shotUrl?.includes(
    `/rooms/${roomId}/movies/${movieId}/scene_${sceneIndex}_`,
  )
    ? shotUrl
    : null;
}

/** A partial turn refresh must not erase clips in earlier scene slots. */
export function mergeMovieSceneBlocks(
  savedBlocks: readonly string[],
  refreshedBlocks: readonly string[],
): string[] {
  return Array.from(
    { length: Math.max(savedBlocks.length, refreshedBlocks.length) },
    (_, index) => refreshedBlocks[index] || savedBlocks[index] || "",
  );
}
