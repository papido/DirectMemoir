import { Platform, TurboModuleRegistry } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LevelPlayRewardedAd } from 'unity-levelplay-mediation';
import type { LevelPlayImpressionData } from 'unity-levelplay-mediation';
import type { AdConfig } from './freeRewards';
import { adChecksAvailable } from './adEligibility';

// Keep the rewarded-ad UI and native SDK inactive until intentionally re-enabled.
export const REWARDED_ADS_ENABLED = false;
export const nativeAdsAvailable = () => REWARDED_ADS_ENABLED && process.env.EXPO_PUBLIC_LEVELPLAY_NATIVE_ENABLED === 'true' &&
  (Platform.OS === 'ios' || Platform.OS === 'android') &&
  !!TurboModuleRegistry.get('LevelPlayMediation') && !!TurboModuleRegistry.get('RNGoogleMobileAdsConsentModule') && adChecksAvailable();
const sdk = () => {
  if (!nativeAdsAvailable()) throw new Error('Rewarded ads require the updated mobile app.');
  return require('unity-levelplay-mediation') as typeof import('unity-levelplay-mediation');
};
const consent = () => require('react-native-google-mobile-ads').AdsConsent as typeof import('react-native-google-mobile-ads').AdsConsent;
const privacyKey = 'directmemoir_ad_do_not_sell';
let initializedOwner: string | null = null;
let initializedKey: string | null = null;
let initialization: Promise<void> | null = null;
let consentGathered = false;
let ad: LevelPlayRewardedAd | null = null;
let adAttempt: string | null = null;
let generation = 0;
let loadTimer: ReturnType<typeof setTimeout> | null = null;
let finishLoad: (() => void) | null = null;

export async function adDoNotSell(): Promise<boolean> {
  return (await AsyncStorage.getItem(privacyKey)) !== 'false';
}
export async function setAdDoNotSell(value: boolean): Promise<void> {
  await AsyncStorage.setItem(privacyKey, String(value));
  if (nativeAdsAvailable()) await sdk().LevelPlayPrivacySettings.setCCPA(value);
  discardRewardedAd();
}
export async function showAdPrivacyOptions(): Promise<void> {
  sdk();
  await consent().requestInfoUpdate();
  const info = await consent().getConsentInfo();
  if (info.privacyOptionsRequirementStatus === 'REQUIRED') await consent().showPrivacyOptionsForm();
  else if (info.isConsentFormAvailable) await consent().showForm();
  consentGathered = false;
  discardRewardedAd();
}
export function discardRewardedAd(): void {
  generation++;
  if (loadTimer) clearTimeout(loadTimer);
  loadTimer = null;
  finishLoad?.(); finishLoad = null;
  const previous = ad;
  ad = null;
  adAttempt = null;
  if (previous) void previous.remove().catch(() => {});
}

type AdEvents = {
  ready: () => void; unavailable: () => void;
  displayed: () => void; closed: () => void; rewarded: () => void;
  displayFailed: () => void;
  impression: (attemptId: string, data: LevelPlayImpressionData) => void;
};
export async function prepareRewardedAd(owner: string, config: AdConfig, events: AdEvents): Promise<void> {
  const { LevelPlay, LevelPlayInitRequest, LevelPlayPrivacySettings, ATTrackingManager, LevelPlayRewardedAd } = sdk();
  // LevelPlay initializes once per process. Never attribute a second account's
  // ad to the first account's signed provider user ID.
  if (initializedOwner && (initializedOwner !== owner || initializedKey !== config.appKey)) {
    throw new Error('Restart the app to watch rewarded ads with this account.');
  }
  discardRewardedAd();
  const current = generation;
  if (!consentGathered) {
    const info = await consent().gatherConsent({ tagForUnderAgeOfConsent: false });
    if (!info.canRequestAds) throw new Error('Ads are unavailable with the current privacy choices.');
    consentGathered = true;
    // UMP stores TCF/Additional Consent values; LevelPlay reads and forwards them
    // to supported networks. Do not overwrite individual vendor choices.
    if (Platform.OS === 'ios') await ATTrackingManager.requestTrackingAuthorization();
  }
  await LevelPlayPrivacySettings.setCCPA(await adDoNotSell());
  await LevelPlayPrivacySettings.setCOPPA(false); // DirectMemoir is restricted to adults.
  if (current !== generation) return;
  if (initializedOwner && (initializedOwner !== owner || initializedKey !== config.appKey)) {
    throw new Error('Restart the app to watch rewarded ads with this account.');
  }
  if (!initialization) {
    initializedOwner = owner;
    initializedKey = config.appKey;
    initialization = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Ads took too long to initialize. Please try again.')), 30000);
      const request = LevelPlayInitRequest.builder(config.appKey).withUserId(owner).build();
      LevelPlay.init(request, {
        onInitSuccess: () => { clearTimeout(timer); resolve(); },
        onInitFailed: () => { clearTimeout(timer); reject(new Error('Ads could not initialize. Please try again.')); },
      }).catch(error => { clearTimeout(timer); reject(error); });
    });
    initialization.catch(() => { initialization = null; });
  }
  await initialization;
  if (current !== generation) return;
  if (initializedOwner !== owner || initializedKey !== config.appKey) throw new Error('Restart the app to watch rewarded ads with this account.');
  const instance = new LevelPlayRewardedAd(config.adUnitId);
  ad = instance;
  const loading = new Promise<void>(resolve => { finishLoad = resolve; });
  const active = () => current === generation && ad === instance;
  const loaded = () => {
    if (!active()) return;
    if (loadTimer) clearTimeout(loadTimer);
    loadTimer = null;
    finishLoad?.(); finishLoad = null;
    events.ready();
  };
  const unavailable = () => {
    if (!active()) return;
    discardRewardedAd();
    events.unavailable();
  };
  instance.setListener({
    onAdLoaded: loaded, onAdLoadFailed: unavailable,
    onAdDisplayed: () => { if (active()) events.displayed(); },
    onAdClosed: () => { if (active()) events.closed(); },
    onAdRewarded: () => { if (active()) events.rewarded(); },
    onAdDisplayFailed: () => { if (active()) events.displayFailed(); },
  });
  instance.setImpressionDataListener({ onImpressionSuccess: data => {
    if (active() && adAttempt) events.impression(adAttempt, data);
  } });
  // No bid floor: let the mediator's configured demand compete for each view.
  loadTimer = setTimeout(unavailable, 30000);
  try {
    await instance.loadAd();
    await loading;
    if (!active()) await instance.remove().catch(() => {});
  } catch { unavailable(); }
}
export async function rewardedAdReady(config: AdConfig): Promise<boolean> {
  return !!ad && await ad.isAdReady() && !await sdk().LevelPlayRewardedAd.isPlacementCapped(config.placement);
}
export async function showRewardedAd(attemptId: string, config: AdConfig): Promise<void> {
  if (!await rewardedAdReady(config)) throw new Error('No ad is ready. Please load another ad.');
  adAttempt = attemptId;
  await sdk().LevelPlay.setDynamicUserId(attemptId.replaceAll('-', ''));
  await ad!.showAd(config.placement);
}
