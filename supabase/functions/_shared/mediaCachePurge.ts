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
