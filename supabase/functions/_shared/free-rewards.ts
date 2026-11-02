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
