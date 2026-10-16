// Scope purges to the reported crew, including draft photos, and make retries
// work even when the previous attempt already deleted every origin object.
export function crewMediaPrefixes(roomId: string, creatorId?: string): string[] {
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (!uuid.test(roomId) || (creatorId !== undefined && !uuid.test(creatorId))) throw new Error("Invalid crew media scope.");
  return [
    `rooms/${roomId}/`, `reference-images/${roomId}/`, `frames/${roomId}/`, `voice-audio/${roomId}/`,
    ...(creatorId ? [`reference-images/drafts/${creatorId}/${roomId}/`] : []),
  ];
}

export function cachePurgeConfig(get = Deno.env.get.bind(Deno.env)) {
  const zoneId = get("CLOUDFLARE_MEDIA_ZONE_ID");
  const token = get("CLOUDFLARE_CACHE_PURGE_TOKEN");
  const base = get("R2_PUBLIC_URL");
  if (!zoneId || !/^[a-f0-9]{32}$/i.test(zoneId) || !token || !base || !/^https:\/\/[^/]+\/?$/.test(base)) {
    throw new Error("Configure CLOUDFLARE_MEDIA_ZONE_ID and CLOUDFLARE_CACHE_PURGE_TOKEN before media takedowns.");
  }
  return { zoneId, token, host: new URL(base).host };
}

export async function purgeCrewMediaCache(roomId: string, creatorId: string,
  config = cachePurgeConfig(), request = fetch): Promise<void> {
  const prefixes = crewMediaPrefixes(roomId, creatorId).map((prefix) => `${config.host}/${prefix}`);
  const response = await request(`https://api.cloudflare.com/client/v4/zones/${config.zoneId}/purge_cache`, {
    method: "POST", headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes }), signal: AbortSignal.timeout(25000),
  });
  if (!response.ok || (await response.json()).success !== true) throw new Error("Cloudflare media cache purge failed. Retry removal.");
}

export async function purgeReportedUserMediaCache(
  userId: string,
  mediaUrls: string[],
  config = cachePurgeConfig(),
  request = fetch,
): Promise<void> {
  const prefixes = [
    `${config.host}/profile-avatars/${userId}/`,
    `${config.host}/reference-images/drafts/${userId}/`,
  ];
  for (const value of mediaUrls) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && url.host === config.host) {
        prefixes.push(`${url.host}${url.pathname}`);
      }
    } catch {
      // Ignore non-URL values; the deletion path only passes stored media URLs.
    }
  }
  const uniquePrefixes = Array.from(new Set(prefixes));
  for (let offset = 0; offset < uniquePrefixes.length; offset += 30) {
    const batch = uniquePrefixes.slice(offset, offset + 30);
    const response = await request(`https://api.cloudflare.com/client/v4/zones/${config.zoneId}/purge_cache`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: batch }),
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok || (await response.json()).success !== true) {
      throw new Error("Cloudflare media cache purge failed. Retry removal.");
    }
  }
}

export async function purgeReportedItemMediaCache(
  mediaUrls: string[],
  request = fetch,
): Promise<void> {
  const hosts = [Deno.env.get("R2_PUBLIC_URL"), Deno.env.get("R2_LEGACY_PUBLIC_URL")]
    .filter((base): base is string => Boolean(base))
    .flatMap((base) => {
      try { return [new URL(base).host]; } catch { return []; }
    });
  if (!hosts.length) return;
  const prefixes = Array.from(new Set(mediaUrls.flatMap((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && hosts.includes(url.host)
        ? [`${url.host}${url.pathname}`]
        : [];
    } catch {
      return [];
    }
  })));
  if (!prefixes.length) return;

  const config = cachePurgeConfig();
  for (let offset = 0; offset < prefixes.length; offset += 30) {
    const batch = prefixes.slice(offset, offset + 30);
    const response = await request(`https://api.cloudflare.com/client/v4/zones/${config.zoneId}/purge_cache`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: batch }),
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok || (await response.json()).success !== true) {
      throw new Error("Cloudflare media cache purge failed. Retry removal.");
    }
  }
}
