import type { ProjectType } from "../types";

const DAY_MS = 24 * 60 * 60 * 1000;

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

export function sceneStorageLabel({
  finalStitchAt,
  isStitched,
  lastSceneRenderedAt,
  createdAt,
  now = Date.now(),
}: {
  finalStitchAt?: string | null;
  isStitched?: boolean;
  lastSceneRenderedAt?: string | null;
  createdAt?: string | null;
  now?: number;
}): string {
  const stitchedAt = validTime(finalStitchAt);
  if (stitchedAt !== null) {
    return `${remainingLabel(stitchedAt + 7 * DAY_MS, now)} · 7 days after stitch`;
  }
  if (isStitched) return "Stored for 7 days after stitching";

  const lastActivity = validTime(lastSceneRenderedAt) ?? validTime(createdAt);
  if (lastActivity !== null) {
    return `${remainingLabel(lastActivity + 3 * DAY_MS, now)} if not stitched`;
  }
  return "3 days after last scene if not stitched";
}

export function masterStorageLabel({
  projectType,
  videoExpiresAt,
  finalStitchAt,
  videoExpired,
  now = Date.now(),
}: {
  projectType?: ProjectType;
  videoExpiresAt?: string | null;
  finalStitchAt?: string | null;
  videoExpired?: boolean;
  now?: number;
}): string {
  if (projectType !== "friends_highlights") return "No scheduled expiration";
  if (videoExpired) return "Storage time ended";

  const expiresAt = validTime(videoExpiresAt);
  if (expiresAt !== null) return remainingLabel(expiresAt, now);

  const stitchedAt = validTime(finalStitchAt);
  if (stitchedAt !== null) return remainingLabel(stitchedAt + 14 * DAY_MS, now);
  return "Stored for 14 days after stitching";
}
