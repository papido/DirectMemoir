import { create } from 'zustand';
import { Alert, Platform } from 'react-native';
import { CPX_RESEARCH_ENABLED, rewardRequest, RewardStatus, SurveyResult, AdStatus } from '../services/freeRewards';
import { adDoNotSell, discardRewardedAd, nativeAdsAvailable, prepareRewardedAd, rewardedAdReady,
  setAdDoNotSell, showAdPrivacyOptions, showRewardedAd } from '../services/rewardedAds';
import { useAuthStore } from './authStore';
import { adWait } from '../services/adTiming';
import { allowAdLocationCheck, checkAdConnection, collectAdLocationSignals } from '../services/adEligibility';

type RewardsStore = {
  visible: boolean; opening: boolean; busy: boolean;
  status: RewardStatus | null;
  adStatusReceivedAt: number | null;
  owner: string | null; error: string | null; notice: string | null;
  surveys: SurveyResult | null; surveysLoading: boolean;
  wall: { url: string; provider: 'cpx' | 'torox' } | null;
  adLoading: boolean; adReady: boolean; adDoNotSell: boolean;
  adChecking: boolean; locationChecksEnabled: boolean;
  adNetworkStatus: 'unknown' | 'checking' | 'allowed' | 'blocked' | 'unavailable';
  checkAdNetwork: () => Promise<void>;
  setLocationChecks: (enabled: boolean) => Promise<void>;
  open: () => Promise<void>; close: () => void; reset: () => void;
  refresh: () => Promise<void>;
  checkSurveys: () => Promise<void>; openSurvey: () => Promise<void>;
  openTorox: () => Promise<void>; closeWall: () => void;
  loadAd: () => Promise<void>; watchAd: () => Promise<void>;
  adPrivacy: () => Promise<void>; setAdDataSharing: (doNotSell: boolean) => Promise<void>;
};
let pollInFlight = false;
let activeAdAttempt: string | null = null;
let adDisplayed = false;
let networkCheckGeneration = 0;
const account = () => useAuthStore.getState().session?.user.id;
const message = (error: unknown) => error instanceof Error ? error.message : 'Please try again.';
const networkErrorState = (error: unknown): Partial<RewardsStore> => {
  const code = (error as { code?: string } | null)?.code;
  if (code === 'VPN_BLOCKED') return { adNetworkStatus: 'blocked' };
  if (code === 'NETWORK_CHECK_UNAVAILABLE') return { adNetworkStatus: 'unavailable' };
  return {};
};
export const useFreeRewardsStore = create<RewardsStore>((set, get) => {
  const accept = (status: RewardStatus, owner: string) => {
    if (account() !== owner || get().owner !== owner) return;
    const before = get().status;
    if (before && Date.parse(status.serverNow) < Date.parse(before.serverNow)) return;
    set({ status, adStatusReceivedAt: performance.now() });
    if (before && status.balance > before.balance && (before.adRevenuePending || 0) > (status.adRevenuePending || 0)) {
      set({ notice: 'Ad reward credits were added to your account.' });
    }
    if (before && status.balance !== before.balance) void useAuthStore.getState().refreshProfile();
  };
  return {
    visible: false, opening: false, busy: false,
    status: null, adStatusReceivedAt: null, owner: null, error: null, notice: null,
    surveys: null, surveysLoading: false, wall: null,
    adLoading: false, adReady: false, adDoNotSell: true, adChecking: false, locationChecksEnabled: false,
    adNetworkStatus: 'unknown',
    checkAdNetwork: async () => {
      const owner = account();
      if (Platform.OS !== 'ios' || !owner || useAuthStore.getState().session?.user.is_anonymous || !nativeAdsAvailable()) return;
      const generation = ++networkCheckGeneration;
      set({ adNetworkStatus: 'checking' });
      try {
        const result = await rewardRequest<{ adNetworkStatus: 'allowed' | 'blocked' }>('ad-network');
        if (result.adNetworkStatus !== 'allowed' && result.adNetworkStatus !== 'blocked') throw new Error('Invalid connection check');
        if (account() === owner && networkCheckGeneration === generation) {
          set({ adNetworkStatus: result.adNetworkStatus });
        }
      } catch (error) {
        if (account() === owner && networkCheckGeneration === generation) {
          set({ adNetworkStatus: (error as { code?: string } | null)?.code === 'VPN_BLOCKED' ? 'blocked' : 'unavailable' });
        }
      }
    },
    open: async () => {
      if (get().opening || get().visible) return;
      const owner = account();
      if (!owner) { Alert.alert('Sign in required', 'Sign in to earn free credits.'); return; }
      if (get().owner !== owner) get().reset();
      set({ opening: true, owner, error: null, surveys: null, notice: null });
      try {
        const state = await rewardRequest<RewardStatus>('bootstrap');
        if (account() !== owner || get().owner !== owner) return;
        accept(state, owner); set({ visible: true });
        if (state.adsEnabled && Platform.OS === 'ios') void get().checkAdNetwork();
        void adDoNotSell().then(value => { if (get().owner === owner) set({ adDoNotSell: value }); }).catch(() => {});
        if (CPX_RESEARCH_ENABLED) void get().checkSurveys();
      } catch (error) {
        if (get().owner !== owner) return;
        if (get().visible) set({ error: message(error) });
        else Alert.alert('Free credits', message(error));
      } finally { if (get().owner === owner) set({ opening: false }); }
    },
    close: () => { if (!get().busy && !get().adChecking && !get().adLoading) { discardRewardedAd(); set({ visible: false, wall: null, adReady: false, adLoading: false }); } },
    reset: () => {
      networkCheckGeneration++;
      discardRewardedAd(); activeAdAttempt = null;
      set({ visible: false, opening: false, busy: false,
        status: null, adStatusReceivedAt: null, owner: null, error: null, notice: null,
        surveys: null, surveysLoading: false, wall: null, adLoading: false, adReady: false, adDoNotSell: true,
        adChecking: false, locationChecksEnabled: false, adNetworkStatus: 'unknown' });
    },
    refresh: async () => {
      const owner = get().owner;
      if (!owner || owner !== account() || pollInFlight) return;
      pollInFlight = true;
      try {
        accept(await rewardRequest<RewardStatus>('status'), owner);
      } catch (error) { if (get().owner === owner) set({ error: message(error) }); }
      finally { pollInFlight = false; }
    },
    checkSurveys: async () => {
      const { owner, status, surveysLoading } = get();
      if (!CPX_RESEARCH_ENABLED || !owner || account() !== owner || !status?.cpxEnabled || surveysLoading) return;
      set({ surveysLoading: true });
      try { const result = await rewardRequest<SurveyResult>('surveys'); if (get().owner === owner && account() === owner) set({ surveys: result }); }
      catch (error) { if (get().owner === owner) set({ surveys: { available: false, surveys: [] }, error: message(error) }); }
      finally { if (get().owner === owner) set({ surveysLoading: false }); }
    },
    openSurvey: async () => {
      if (!CPX_RESEARCH_ENABLED || get().busy || get().surveysLoading) return;
      if (!get().surveys?.expiresAt || Date.parse(get().surveys!.expiresAt!) <= Date.now()) await get().checkSurveys();
      const survey = get().surveys?.surveys[0];
      if (get().surveys?.available && survey && get().owner === account()) set({ wall: { url: survey.url, provider: 'cpx' }, error: null });
    },
    openTorox: async () => {
      const { owner, busy } = get();
      if (!owner || owner !== account() || busy) return;
      set({ busy: true, error: null });
      try { const { url } = await rewardRequest<{ url: string }>('torox'); if (get().owner === owner && account() === owner) set({ wall: { url, provider: 'torox' } }); }
      catch (error) { if (get().owner === owner) set({ error: message(error) }); }
      finally { if (get().owner === owner) set({ busy: false }); }
    },
    closeWall: () => { set({ wall: null }); void get().refresh(); void useAuthStore.getState().refreshProfile(); },
    setLocationChecks: async enabled => {
      const owner = get().owner;
      if (!owner || owner !== account() || get().busy || get().adLoading || get().adChecking) return;
      if (!enabled) { set({ locationChecksEnabled: false, error: null }); return; }
      set({ adChecking: true, error: null });
      try {
        const granted = await allowAdLocationCheck();
        if (get().owner === owner && account() === owner) set({ locationChecksEnabled: granted,
          notice: granted ? null : 'Location is optional. You can still watch ads without it.' });
      } catch (error) { if (get().owner === owner && account() === owner) set({ error: message(error) }); }
      finally { if (get().owner === owner && account() === owner) set({ adChecking: false }); }
    },
    loadAd: async () => {
      const { owner, status, adLoading, busy } = get();
      if (!owner || owner !== account() || !get().visible || busy || adLoading || get().adChecking || !nativeAdsAvailable() ||
        !status?.adsEnabled || !status.adConfig || (status.adRemaining || 0) < 1) return;
      if (Platform.OS === 'ios' && get().adNetworkStatus === 'blocked') return;
      if (status.adPendingId || adWait(status, get().adStatusReceivedAt).seconds > 0) return;
      const valid = () => get().owner === owner && account() === owner && get().visible;
      set({ adChecking: true, adReady: false, error: null });
      const displayFailed = async () => {
        if (!valid()) return;
        const attempt = activeAdAttempt;
        activeAdAttempt = null;
        set({ busy: false, adReady: false, error: 'The ad could not be shown. Please load another ad.' });
        if (attempt) {
          try {
            const state = await rewardRequest<AdStatus>('ad-cancel', { attemptId: attempt });
            if (valid() && get().status) accept({ ...get().status!, ...state }, owner);
          } catch { void get().refresh(); }
        }
      };
      try {
        const locationSignals = await collectAdLocationSignals(get().locationChecksEnabled);
        if (!valid()) return;
        await rewardRequest('ad-check', { locationSignals });
        if (!valid()) return;
        set({ adChecking: false, adLoading: true });
        await prepareRewardedAd(owner, status.adConfig, {
          ready: () => { if (valid()) set({ adLoading: false, adReady: true }); },
          unavailable: () => { if (valid()) set({ adLoading: false, adReady: false, error: 'No ad is available right now. Please try again later.' }); },
          displayed: () => { if (valid()) { adDisplayed = true; set({ adReady: false }); } },
          closed: () => {
            if (!valid()) return;
            const attempt = activeAdAttempt;
            activeAdAttempt = null; adDisplayed = false;
            set({ busy: !!attempt, adReady: false, notice: 'Completed ads are checked for reward progress after the provider report is available.' });
            if (attempt) {
              void rewardRequest<AdStatus>('ad-closed', { attemptId: attempt }).then(state => {
                if (valid() && get().status) accept({ ...get().status!, ...state }, owner);
              }).catch(error => { if (valid()) set({ error: message(error) }); })
                .finally(() => { if (valid()) { set({ busy: false }); void get().refresh(); } });
            } else void get().refresh();
            void useAuthStore.getState().refreshProfile();
          },
          // This event is only UI feedback. The server verifies the completion.
          rewarded: () => { if (valid()) { set({ notice: 'Ad completed. Reward progress will appear after the provider report is checked.' }); void get().refresh(); } },
          displayFailed: () => { void displayFailed(); },
          impression: (attemptId, data) => {
            if (!valid()) return;
            void rewardRequest('ad-impression', { attemptId, impression: {
              auctionId: data.auctionId, country: data.country, revenue: data.revenue,
              precision: data.precision, adNetwork: data.adNetwork,
            } }).catch(() => {});
          },
        });
      } catch (error) { if (valid()) set({ adLoading: false, adReady: false, error: message(error), ...networkErrorState(error) }); }
      finally { if (valid()) set({ adChecking: false }); }
    },
    watchAd: async () => {
      const { owner, status, adReady, busy } = get();
      if (!owner || owner !== account() || !get().visible || busy || get().adChecking || get().adLoading || !nativeAdsAvailable() || !status?.adsEnabled || !status.adConfig ||
        status.adPendingId || (status.adRemaining || 0) < 1 || adWait(status, get().adStatusReceivedAt).seconds > 0) return;
      if (Platform.OS === 'ios' && get().adNetworkStatus === 'blocked') return;
      if (!adReady) {
        await get().loadAd();
        if (get().owner === owner && account() === owner && get().adReady) await get().watchAd();
        return;
      }
      const valid = () => get().owner === owner && account() === owner && get().visible;
      set({ busy: true, adChecking: true, error: null, notice: null });
      let attempt: string | null = null;
      try {
        const locationSignals = await collectAdLocationSignals(get().locationChecksEnabled);
        if (!valid()) return;
        if (!await rewardedAdReady(status.adConfig)) throw new Error('No ad is ready. Please load another ad.');
        if (!valid()) return;
        const state = await rewardRequest<AdStatus>('ad-start', { locationSignals });
        attempt = state.adAttemptId || null;
        if (!attempt) throw new Error('Could not reserve an ad reward. Please try again.');
        if (!valid()) {
          // The server authenticated the original owner. Do not send this
          // reservation under a newly signed-in account or display its ad.
          return;
        }
        accept({ ...get().status!, ...state }, owner);
        activeAdAttempt = attempt;
        adDisplayed = false;
        await checkAdConnection(); // Recheck after the network request/consent delay.
        if (!valid()) return;
        set({ adChecking: false });
        await showRewardedAd(attempt, status.adConfig);
        // A missing SDK display event must not leave the app controls locked.
        // Keep the reservation payable: a late S2S completion may still arrive.
        setTimeout(() => {
          if (valid() && activeAdAttempt === attempt && !adDisplayed) {
            activeAdAttempt = null;
            set({ busy: false, adReady: false, notice: 'The ad did not start. Any completed reward will still be confirmed.' });
            void get().refresh();
          }
        }, 15000);
      } catch (error) {
        if (!valid()) return;
        activeAdAttempt = null;
        set({ busy: false, adReady: false, error: message(error), ...networkErrorState(error) });
        if (attempt) {
          try { await rewardRequest('ad-cancel', { attemptId: attempt }); } catch { /* poll authoritative state */ }
        }
        void get().refresh();
      } finally {
        if (valid()) set({ adChecking: false });
        if (valid() && !activeAdAttempt) set({ busy: false });
      }
    },
    adPrivacy: async () => {
      if (get().busy || get().adLoading || get().adChecking) return;
      set({ adReady: false, error: null });
      try { await showAdPrivacyOptions(); }
      catch (error) { set({ error: message(error) }); Alert.alert('Ad privacy', message(error)); }
    },
    setAdDataSharing: async doNotSell => {
      if (get().busy || get().adLoading || get().adChecking) return;
      try { await setAdDoNotSell(doNotSell); set({ adDoNotSell: doNotSell, adReady: false }); }
      catch (error) { set({ error: message(error) }); Alert.alert('Ad privacy', message(error)); }
    },
  };
});
