import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { LocationObject } from 'expo-location';

export type AdLocationSignals = {
  vpnDetected: boolean | null;
  mocked: boolean | null;
  gpsCountry: string | null;
};

const blocked = 'Please turn off VPN/Fake GPS apps.';
class AdConnectionError extends Error {
  constructor(message: string, public code: 'VPN_BLOCKED' | 'NETWORK_CHECK_UNAVAILABLE') { super(message); }
}
const location = () => require('expo-location') as typeof import('expo-location');
export const adChecksAvailable = () => Platform.OS === 'ios' ||
  (!!requireOptionalNativeModule('RewardSafety') && !!requireOptionalNativeModule('ExpoLocation'));

async function bounded<T>(task: Promise<T>, milliseconds: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([task, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), milliseconds); })]);
  } finally { if (timer) clearTimeout(timer); }
}

export async function checkAdConnection(): Promise<boolean | null> {
  if (Platform.OS === 'ios') return null;
  if (Platform.OS !== 'android') throw new Error('Open rewarded ads in the mobile app.');
  const native = requireOptionalNativeModule<{ getConnectionSignals?: () => Promise<{ vpnDetected: boolean; available?: boolean }> }>('RewardSafety');
  if (!native?.getConnectionSignals) throw new AdConnectionError('Update the app to watch rewarded ads.', 'NETWORK_CHECK_UNAVAILABLE');
  const result = await bounded(native.getConnectionSignals(), 3000);
  if (!result || typeof result.vpnDetected !== 'boolean') throw new AdConnectionError('Could not check your connection. Please try again.', 'NETWORK_CHECK_UNAVAILABLE');
  if (result.vpnDetected) throw new AdConnectionError(blocked, 'VPN_BLOCKED');
  return false;
}

// Called only from the explicit optional location control, never the ad button.
export async function allowAdLocationCheck(): Promise<boolean> {
  const permission = await location().requestForegroundPermissionsAsync();
  return permission.granted;
}

export async function collectAdLocationSignals(useLocation: boolean): Promise<AdLocationSignals> {
  const vpnDetected = await checkAdConnection();
  const signals: AdLocationSignals = { vpnDetected, mocked: null, gpsCountry: null };
  if (!useLocation || Platform.OS === 'ios') return signals;
  const gps = location();
  if (!(await gps.getForegroundPermissionsAsync()).granted || !await gps.hasServicesEnabledAsync()) return signals;

  // A cache entry is a past estimate, not a sensor measurement at button-click
  // time. A missing/stale/inaccurate fix falls back to a bounded foreground watch.
  const usable = (fix: LocationObject | null): fix is LocationObject => !!fix &&
    Number.isFinite(fix.timestamp) && Date.now() - fix.timestamp >= -5000 && Date.now() - fix.timestamp <= 120000 &&
    Number.isFinite(fix.coords.latitude) && Math.abs(fix.coords.latitude) <= 90 &&
    Number.isFinite(fix.coords.longitude) && Math.abs(fix.coords.longitude) <= 180 &&
    fix.coords.accuracy !== null && fix.coords.accuracy >= 0 && fix.coords.accuracy <= 5000;
  const cached = await bounded(gps.getLastKnownPositionAsync({ maxAge: 120000, requiredAccuracy: 5000 }).catch(() => null), 1500);
  if (cached?.mocked) throw new Error(blocked);
  let fix = usable(cached) ? cached : null;
  if (!fix) {
    let subscription: import('expo-location').LocationSubscription | undefined;
    let expired = false;
    try {
      fix = await bounded(new Promise<LocationObject>((resolve, reject) => {
        void gps.watchPositionAsync({ accuracy: gps.Accuracy.Balanced, distanceInterval: 0, mayShowUserSettingsDialog: false }, value => {
          if (!expired && (value.mocked || usable(value))) resolve(value);
        }).then(value => { subscription = value; if (expired) value.remove(); }).catch(reject);
      }).catch(() => null), 10000);
    } finally { expired = true; subscription?.remove(); }
  }
  if (fix?.mocked) throw new Error(blocked);
  // Missing permission/fix/geocoder never removes access to rewards. Location is
  // optional on both platforms; these client signals are not fraud-proof evidence.
  if (!usable(fix)) return signals;
  signals.mocked = fix.mocked ?? null;
  const addresses = await bounded(gps.reverseGeocodeAsync(fix.coords).catch(() => []), 4000);
  const country = addresses?.find(address => /^[A-Z]{2}$/i.test(address.isoCountryCode || ''))?.isoCountryCode;
  signals.gpsCountry = country?.toUpperCase() || null;
  return signals;
}
