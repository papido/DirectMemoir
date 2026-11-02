import { BlockList, isIP } from 'node:net';
import { gatewayIP } from './free-rewards.ts';

export class AdNetworkError extends Error {
  constructor(message: string, public code: 'VPN_BLOCKED' | 'NETWORK_CHECK_UNAVAILABLE', public status: number) { super(message); }
}

const cache = new Map<string, { blocked: boolean; until: number }>();
const inFlight = new Map<string, Promise<boolean>>();
let relayFeed: { text: string; until: number } | null = null;
let relayFetch: Promise<string | null> | null = null;

// On a positive provider result, verify Apple's authoritative egress list before
// blocking. If the feed is unavailable or malformed, do not block the user.
async function appleRelay(ip: string, result: any): Promise<boolean | null> {
  const names = [result?.operator?.name, result?.network?.organisation, result?.network?.provider];
  if (names.some(name => typeof name === 'string' && /^(icloud|apple) private relay$/i.test(name.trim()))) return true;
  const family = isIP(ip);
  // Avoid misclassifying IPv4-mapped addresses; their IPv4 prefix needs separate normalization.
  if (!family || (family === 6 && ip.toLowerCase().includes('ffff:'))) return null;
  if (!relayFeed || relayFeed.until <= Date.now()) {
    if (!relayFetch) relayFetch = (async () => {
      try {
        const response = await fetch('https://mask-api.icloud.com/egress-ip-ranges.csv', { signal: AbortSignal.timeout(8000), redirect: 'error' });
        if (!response.ok) return null;
        const text = await response.text();
        // A truncated or unexpectedly small feed is not authoritative enough
        // to decide that an address is outside Apple's relay ranges.
        if (text.length < 100000 || text.length > 20000000) return null;
        relayFeed = { text, until: Date.now() + 6 * 60 * 60 * 1000 };
        return text;
      } catch { return null; }
    })();
    try { if (!await relayFetch) return null; } finally { relayFetch = null; }
  }
  const text = relayFeed?.text;
  if (!text) return null;
  const first = (address: string) => family === 4 ? address.split('.')[0] : (address.split(':')[0].replace(/^0+/, '') || '0').toLowerCase();
  const targetFirst = first(ip);
  const candidates = new BlockList();
  let count = 0;
  try {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cidr = line.split(',', 1)[0].trim().replace(/^"|"$/g, '');
      const [address, prefixText, extra] = cidr.split('/');
      const addressFamily = isIP(address);
      if (!addressFamily || extra !== undefined || prefixText === undefined || !/^\d+$/.test(prefixText)) return null;
      const prefix = Number(prefixText);
      if (prefix < 0 || prefix > (addressFamily === 4 ? 32 : 128)) return null;
      count++;
      if (addressFamily !== family) continue;
      // Skip prefixes whose first component cannot match; broad prefixes still get checked.
      if (prefix >= (family === 4 ? 8 : 16) && first(address) !== targetFirst) continue;
      candidates.addSubnet(address, prefix, family === 4 ? 'ipv4' : 'ipv6');
    }
    if (count < 10000) return null;
    return candidates.check(ip, family === 4 ? 'ipv4' : 'ipv6');
  } catch { return null; }
}

export async function checkIosAdNetwork(req: Request, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  let ip: string;
  try { ip = gatewayIP(req); } catch { return false; }
  const cached = cache.get(ip);
  if (cached && cached.until > Date.now()) return cached.blocked;
  const pending = inFlight.get(ip);
  if (pending) return pending;
  const request = (async () => {
    try {
      const url = new URL(`https://proxycheck.io/v3/${encodeURIComponent(ip)}`);
      url.searchParams.set('key', token);
      url.searchParams.set('tag', '0');
      url.searchParams.set('ver', '24-June-2026');
      const response = await fetch(url, { signal: AbortSignal.timeout(6000), redirect: 'error' });
      if (!response.ok) return false;
      const data = await response.json();
      const result = data?.[ip], detections = result?.detections, operator = result?.operator;
      if (!['ok', 'warning'].includes(data?.status) || !detections ||
          typeof detections.vpn !== 'boolean' || typeof detections.hosting !== 'boolean') return false;
      const confidence = detections.confidence;
      const highConfidence = typeof confidence === 'number' && confidence >= 90 && confidence <= 100;
      const commercialVpn = detections.vpn === true && typeof operator?.name === 'string' && operator.name.trim().length > 0 &&
        operator?.policies?.paid_access === true && Array.isArray(operator?.services) &&
        operator.services.some((service: unknown) => typeof service === 'string' && /vpn/i.test(service));
      const dataCenter = detections.hosting === true && result?.network?.type === 'Hosting';
      let blocked = false;
      if (highConfidence && (commercialVpn || dataCenter)) {
        const relay = await appleRelay(ip, result);
        blocked = relay === false;
      }
      if (cache.size >= 1000) {
        for (const [key, item] of cache) if (item.until <= Date.now()) cache.delete(key);
        if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
      }
      cache.set(ip, { blocked, until: Date.now() + 60000 });
      return blocked;
    } catch {
      // Provider URL contains a secret. An unknown result must not block ads.
      return false;
    }
  })();
  inFlight.set(ip, request);
  try { return await request; } finally { inFlight.delete(ip); }
}

export async function requireIosAdNetwork(req: Request, token: string | undefined): Promise<void> {
  if (await checkIosAdNetwork(req, token)) {
    throw new AdNetworkError('Ads unavailable on this network. Turn off your VPN or try another network.', 'VPN_BLOCKED', 403);
  }
}
