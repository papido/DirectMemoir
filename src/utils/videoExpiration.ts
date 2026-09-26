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

export function masterStorageLabel(): string {
  return "No scheduled expiration";
}
