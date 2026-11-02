import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const hash = (algorithm: 'md5' | 'sha1', value: string) => createHash(algorithm).update(value).digest('hex');
export function secretMatches(actual: string | null, expected: string | undefined): boolean {
  if (!actual || !expected) return false;
  const a = new TextEncoder().encode(actual), b = new TextEncoder().encode(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Use only the address appended by the trusted gateway, never client-supplied
// country, GPS, locale, X-Real-IP, CF-IPCountry, or a request-body IP.
// Deploy only behind a gateway that sanitizes/appends X-Forwarded-For.
export function gatewayIP(req: Request): string {
  const ip = req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || '';
  if (!isIP(ip)) throw new Error('Cannot verify network location');
  return ip;
}
// Decimal parsing avoids floating-point errors at the $0.13 boundary.
export function usdMicros(value: string | null): number {
  if (!value || !/^-?\d{1,6}(\.\d{1,6})?$/.test(value)) throw new Error('Invalid USD reward');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const amount = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  if (amount > 100_000_000_000) throw new Error('Reward exceeds limit');
  return negative ? -amount : amount;
}
// CPX's configured local currency is app Credits. Convert those units back to
// their USD-equivalent ledger value at $0.13 per credit before the shared grant RPC.
export function creditUnitsToUsdMicros(value: string | null): number {
  const unitMicros = BigInt(usdMicros(value));
  return Number(unitMicros * 130_000n / 1_000_000n);
}
export function safeProviderURL(value: unknown, provider: 'cpx' | 'torox'): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const root = provider === 'cpx' ? 'cpx-research.com' : 'torox.io';
    return url.protocol === 'https:' && !url.username && !url.password &&
      (url.hostname === root || url.hostname.endsWith(`.${root}`)) ? url.href : null;
  } catch { return null; }
}
export function quickSurveys(payload: any, maxMinutes: number) {
  if (payload?.status !== 'success' || !Array.isArray(payload.surveys)) return [];
  return payload.surveys.filter((s: any) => Number(s.loi) > 0 && Number(s.loi) <= maxMinutes && Number(s.webcam || 0) === 0)
    .map((s: any) => ({ id: String(s.id), minutes: Number(s.loi), url: safeProviderURL(s.href_new, 'cpx') }))
    .filter((s: any) => s.url).sort((a: any, b: any) => a.minutes - b.minutes);
}
