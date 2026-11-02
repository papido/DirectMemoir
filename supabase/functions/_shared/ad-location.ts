import { gatewayIP } from './free-rewards.ts';

export class AdLocationError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function verifyAdLocation(req: Request, value: unknown, platform: string, token: string | undefined): Promise<void> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AdLocationError('Update the app to watch rewarded ads.', 400);
  const signals = value as Record<string, unknown>;
  const { vpnDetected, mocked, gpsCountry } = signals;
  if (vpnDetected === true || mocked === true) throw new AdLocationError('Please turn off VPN/Fake GPS apps.', 403);
  if ((platform === 'android' ? vpnDetected !== false : vpnDetected !== null) ||
    (mocked !== null && mocked !== false) ||
    (gpsCountry !== null && (typeof gpsCountry !== 'string' || !/^[A-Z]{2}$/.test(gpsCountry)))) {
    throw new AdLocationError('Could not check your connection. Please try again.', 400);
  }
  if (!token) throw new AdLocationError('Ad connection checks are unavailable. Please try again later.', 503);
  let country: string;
  try {
    // Always geolocate the trusted gateway address, never a client-supplied IP or
    // country header. IPinfo receives the IP only, not GPS or account identifiers.
    const ip = gatewayIP(req);
    const response = await fetch(`https://api.ipinfo.io/lite/${encodeURIComponent(ip)}/country_code`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000), redirect: 'error',
    });
    if (!response.ok) throw new Error('IP lookup failed');
    country = (await response.text()).trim();
    if (!/^[A-Z]{2}$/.test(country)) throw new Error('IP country unavailable');
  } catch {
    // Provider errors/URLs may contain credentials: never expose or log them.
    throw new AdLocationError('Could not check your network country. Please try again.', 503);
  }
  if (gpsCountry !== null && gpsCountry !== country) {
    throw new AdLocationError('Location mismatch detected. Turn off VPN. If no VPN is active, try another network.', 403);
  }
}
