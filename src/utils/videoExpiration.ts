const DAY_MS = 24 * 60 * 60 * 1000;
export const MASTER_VIDEO_LIFETIME_MS = 30 * DAY_MS;

function remainingLabel(expiresAt: number, now: number): string {
  const remaining = expiresAt - now;
  if (remaining <= 0) return "Storage time ended";
  if (remaining < DAY_MS) return "Less than 1 day left";
  const days = Math.ceil(remaining / DAY_MS);
  return `${days} ${days === 1 ? "day" : "days"} left`;
}

function validTime(value?: string | null): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

type SceneExpirationMetadata = {
  last_scene_rendered_at?: string | null;
  video_expires_at?: string | null;
};

export function latestSceneExpiration(
  movie: SceneExpirationMetadata,
  room: SceneExpirationMetadata,
): SceneExpirationMetadata {
  const movieRenderedAt = validTime(movie.last_scene_rendered_at);
  const roomRenderedAt = validTime(room.last_scene_rendered_at);
  // A newer cached render can precede the next room refresh. Keep its
  // expiration paired with that render instead of using the older room date.
  if (movieRenderedAt !== null && (roomRenderedAt === null || movieRenderedAt > roomRenderedAt)) {
    return {
      last_scene_rendered_at: movie.last_scene_rendered_at,
      video_expires_at: movie.video_expires_at,
    };
  }
  return {
    last_scene_rendered_at: room.last_scene_rendered_at ?? movie.last_scene_rendered_at,
    video_expires_at: room.video_expires_at ?? movie.video_expires_at,
  };
}

export function sceneVideoExpirationTime({
  videoExpiresAt,
  lastSceneRenderedAt,
}: {
  videoExpiresAt?: string | null;
  lastSceneRenderedAt?: string | null;
}): number | null {
  const databaseExpiry = validTime(videoExpiresAt);
  if (databaseExpiry !== null) return databaseExpiry;
  const generatedAt = validTime(lastSceneRenderedAt);
  return generatedAt === null ? null : generatedAt + 7 * DAY_MS;
}

export function sceneStorageLabel({
  videoExpiresAt,
  lastSceneRenderedAt,
  createdAt,
  now = Date.now(),
}: {
  videoExpiresAt?: string | null;
  lastSceneRenderedAt?: string | null;
  createdAt?: string | null;
  now?: number;
}): string {
  const databaseExpiry = validTime(videoExpiresAt);
  if (databaseExpiry !== null) {
    return `${remainingLabel(databaseExpiry, now)}`;
  }
  const generatedAt = validTime(lastSceneRenderedAt) ?? validTime(createdAt);
  if (generatedAt !== null) {
    return `${remainingLabel(generatedAt + 7 * DAY_MS, now)}`;
  }
  return "Stored for 7 days after generation";
}

export function masterVideoExpirationTime(finalStitchAt?: string | null): number | null {
  const stitchedAt = validTime(finalStitchAt);
  return stitchedAt === null ? null : stitchedAt + MASTER_VIDEO_LIFETIME_MS;
}

export function masterStorageLabel(finalStitchAt?: string | null, now = Date.now()): string {
  const expiresAt = masterVideoExpirationTime(finalStitchAt);
  return expiresAt === null
    ? "Stored for 30 days after stitching"
    : remainingLabel(expiresAt, now);
}

/** New story pictures carry their upload time in their storage key. */
export function storyPictureExpirationTime(url?: string | null): number | null {
  if (!url) return null;
  const timestamp = url.match(/\/(?:intro|outro)_(\d{13})_[^/?]+/);
  return timestamp ? Number(timestamp[1]) + 7 * DAY_MS : null;
}

export function allMovieVideosExpired(
  sceneExpiresAt: number | null,
  masterExpiresAt: number | null,
  now = Date.now(),
): boolean {
  const expiries = [sceneExpiresAt, masterExpiresAt].filter(
    (value): value is number => value !== null,
  );
  return expiries.length > 0 && expiries.every((value) => value <= now);
}
