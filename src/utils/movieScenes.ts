import type { ProjectType } from "../types";

/** Movie controls unlock only once the requested scene has a saved render. */
export function hasRenderedMovieScene(
  movie: {
    id: string;
    turns?: readonly { turn_index: number; clip_video_url?: string | null }[];
    story?: { scene_clips?: Record<string, { turn_index: number; clip_video_url?: string | null }> } | null;
    block_video_urls?: readonly string[] | null;
  },
  roomId: string,
  sceneIndex = 1,
): boolean {
  return Boolean(
    [...(movie.turns ?? []), ...Object.values(movie.story?.scene_clips ?? {})]
      .some((turn) => turn.turn_index === sceneIndex &&
        movieClipUrlForScene(turn.clip_video_url, roomId, movie.id, sceneIndex)) ||
    movieSceneBlockUrl(movie.block_video_urls ?? [], roomId, movie.id, sceneIndex),
  );
}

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

/** Resolve a clip only when its stored scene number agrees with the requested slot. */
export function movieClipUrlForScene(
  url: unknown,
  roomId: string,
  movieId: string,
  sceneIndex: number,
): string | null {
  const clip = movieClipUrl(url, roomId, movieId);
  if (!clip) return null;
  const sceneMatch = clip.match(/(?:^|\/)scene_(\d+)_/i);
  return sceneMatch && Number(sceneMatch[1]) !== sceneIndex ? null : clip;
}

/** Recover scene positions from clip names if a serialized array was compacted. */
export function movieSceneBlockUrl(
  blocks: readonly unknown[],
  roomId: string,
  movieId: string,
  sceneIndex: number,
): string | null {
  const ownedBlocks = blocks
    .map((block) => movieClipUrl(block, roomId, movieId))
    .filter((block): block is string => Boolean(block));
  const sceneSpecificBlock = ownedBlocks.find((block) => {
    const sceneMatch = block.match(/(?:^|\/)scene_(\d+)_/i);
    return sceneMatch && Number(sceneMatch[1]) === sceneIndex;
  });
  if (sceneSpecificBlock) return sceneSpecificBlock;

  return movieClipUrlForScene(
    blocks[sceneIndex - 1],
    roomId,
    movieId,
    sceneIndex,
  );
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
