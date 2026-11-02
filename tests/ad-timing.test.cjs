const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, mocks = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: name => {
    assert.ok(name in mocks, `Unexpected import ${name}`); return mocks[name];
  }, performance, console, ...globals });
  return exports;
}
const timing = load('src/services/adTiming.ts');
const base = Date.parse('2026-11-01T12:00:00Z');
const date = offset => new Date(base + offset).toISOString();
test('countdowns use server time and elapsed monotonic time; zero and long waits format correctly', () => {
  const state = { serverNow: date(0), adNextAllowedAt: date(15000), adCooldownUntil: null };
  assert.equal(timing.adWait(state, 1000, 1000).seconds, 15);
  assert.equal(timing.adWait(state, 1000, 6499).seconds, 10);
  assert.equal(timing.adWait(state, 1000, 16000).seconds, 0);
  assert.equal(timing.adWait(null, null).seconds, 0);
  const long = { ...state, adCooldownUntil: date(600000) };
  assert.equal(timing.adWait(long, 1000, 1000).seconds, 600);
  assert.equal(timing.adWait(long, 1000, 1000).cooldown, true);
  assert.equal(timing.adWaitLabel(600), '10:00');
  assert.equal(timing.adWaitLabel(15), '0:15');
  assert.equal(timing.adWaitLabel(0), '0:00');
});

function setup({ wait = 15000, cooldown = false, eligibilityError = null, providerError = null, platform = 'android', network = 'allowed', localBlocked = false } = {}) {
  let elapsed = 0, events, prepared = 0;
  const calls = [];
  let status = { serverNow: date(0), balance: 0, adsEnabled: true, cpxEnabled: false,
    adConfig: { appKey: 'app', adUnitId: 'unit', placement: 'EarnCredit' },
    adRemaining: 20, adDailyLimit: 20, adPendingId: null,
    adNextAllowedAt: wait ? date(wait) : null, adCooldownUntil: cooldown ? date(wait) : null };
  const monotonic = { now: () => elapsed };
  const helper = load('src/services/adTiming.ts', {}, { performance: monotonic });
  const api = async (action, params) => {
    calls.push({ action, params });
    if (action === 'ad-network') return { adNetworkStatus: network };
    if (providerError && (action === 'ad-check' || action === 'ad-start')) throw new Error(providerError);
    if (action === 'ad-start') status = { ...status, adAttemptId: 'attempt', adPendingId: 'attempt', adRemaining: 19 };
    if (action === 'ad-closed') status = { ...status, adPendingId: null, adNextAllowedAt: date(elapsed + 15000) };
    return { ...status, serverNow: date(elapsed) };
  };
  const store = load('src/stores/freeRewardsStore.ts', {
    zustand: require('zustand'),
    'react-native': { Alert: { alert: () => {} }, Platform: { OS: platform } },
    '../services/freeRewards': { CPX_RESEARCH_ENABLED: false, rewardRequest: api },
    '../services/adTiming': helper,
    '../services/adEligibility': {
      allowAdLocationCheck: async () => false,
      checkAdConnection: async () => { if (localBlocked) throw Object.assign(new Error('VPN or proxy detected'), { code: 'VPN_BLOCKED' }); return platform === 'ios' ? null : false; },
      collectAdLocationSignals: async () => {
        if (localBlocked) throw Object.assign(new Error('VPN or proxy detected'), { code: 'VPN_BLOCKED' });
        if (eligibilityError) throw new Error(eligibilityError);
        return { vpnDetected: false, mocked: null, gpsCountry: null };
      },
    },
    './authStore': { useAuthStore: { getState: () => ({ session: { user: { id: 'owner' } }, refreshProfile: async () => {} }) } },
    '../services/rewardedAds': {
      adDoNotSell: async () => true, discardRewardedAd: () => {}, nativeAdsAvailable: () => true,
      prepareRewardedAd: async (owner, config, listener) => { prepared++; events = listener; listener.ready(); },
      rewardedAdReady: async () => true,
      showRewardedAd: async () => events.displayed(),
    },
  }, { performance: monotonic, setTimeout: () => 0 }).useFreeRewardsStore;
  return { store, calls, prepared: () => prepared, events: () => events, advance: ms => { elapsed += ms; }, setNetwork: value => { network = value; }, setLocalBlocked: value => { localBlocked = value; },
    remaining: () => helper.adWait(store.getState().status, store.getState().adStatusReceivedAt).seconds };
}
test('direct load/watch calls cannot bypass the 15-second timer; reopening keeps the server deadline', async () => {
  const f = setup();
  await f.store.getState().open();
  assert.equal(f.prepared(), 0);
  f.store.setState({ adReady: true });
  await f.store.getState().watchAd();
  assert.equal(f.calls.some(x => x.action === 'ad-start'), false);
  f.advance(5000);
  f.store.getState().close();
  await f.store.getState().open();
  assert.equal(f.remaining(), 10);
  f.advance(10000);
  await f.store.getState().loadAd();
  assert.equal(f.prepared(), 1);
  await f.store.getState().watchAd();
  assert.equal(f.calls.filter(x => x.action === 'ad-start').length, 1);
  f.events().closed();
  await new Promise(setImmediate);
  assert.equal(f.calls.filter(x => x.action === 'ad-closed').length, 1);
  assert.equal(f.store.getState().busy, false);
  assert.equal(f.remaining(), 15);
  await f.store.getState().loadAd();
  assert.equal(f.prepared(), 1);
});

test('iOS blocks only ad actions for flagged connections and permits retry after switching networks', async () => {
  const f = setup({ wait: 0, platform: 'ios', network: 'blocked' });
  await f.store.getState().checkAdNetwork();
  assert.equal(f.store.getState().adNetworkStatus, 'blocked');
  await f.store.getState().open();
  await new Promise(setImmediate);
  await f.store.getState().watchAd();
  assert.equal(f.prepared(), 0);
  assert.equal(f.calls.some(x => x.action === 'ad-start'), false);
  f.setNetwork('allowed');
  await f.store.getState().checkAdNetwork();
  await f.store.getState().watchAd();
  assert.equal(f.calls.filter(x => x.action === 'ad-start').length, 1);
});
test('the ten-minute server cooldown and exhausted daily budget prevent new loads and starts', async () => {
  const f = setup({ wait: 600000, cooldown: true });
  await f.store.getState().open();
  assert.equal(f.remaining(), 600);
  f.advance(599000);
  f.store.setState({ adReady: true });
  await f.store.getState().watchAd();
  assert.equal(f.calls.some(x => x.action === 'ad-start'), false);
  f.advance(1000);
  f.store.setState({ status: { ...f.store.getState().status, adRemaining: 0 } });
  await f.store.getState().loadAd();
  await f.store.getState().watchAd();
  assert.equal(f.prepared(), 0);
  assert.equal(f.calls.some(x => x.action === 'ad-start'), false);
});

test('one click checks, loads and starts an ad; opening never loads or requests location', async () => {
  const f = setup({ wait: 0 });
  await f.store.getState().open();
  assert.equal(f.prepared(), 0);
  assert.equal(f.calls.some(x => x.action === 'ad-check'), false);
  await f.store.getState().watchAd();
  assert.equal(f.prepared(), 1);
  assert.equal(f.calls.filter(x => x.action === 'ad-check').length, 1);
  assert.equal(f.calls.filter(x => x.action === 'ad-start').length, 1);
  assert.equal(f.store.getState().adChecking, false);
  assert.equal(f.store.getState().busy, true);
  f.events().closed();
  await new Promise(setImmediate);
  assert.equal(f.store.getState().busy, false);
});

test('VPN/mismatch/provider failures clear the spinner, never load an SDK ad or reserve a slot', async () => {
  for (const options of [{ eligibilityError: 'Please turn off VPN/Fake GPS apps.' },
    { providerError: 'Location mismatch detected. Turn off VPN.' }, { providerError: 'Network lookup unavailable' }]) {
    const f = setup({ wait: 0, ...options });
    await f.store.getState().open();
    await f.store.getState().watchAd();
    assert.equal(f.prepared(), 0);
    assert.equal(f.calls.some(x => x.action === 'ad-start'), false);
    assert.equal(f.store.getState().adChecking, false);
    assert.equal(f.store.getState().adLoading, false);
    assert.equal(f.store.getState().busy, false);
    assert.ok(f.store.getState().error);
  }
});

test('declining optional location does not prevent watching an ad', async () => {
  const f = setup({ wait: 0 });
  await f.store.getState().open();
  await f.store.getState().setLocationChecks(true);
  assert.equal(f.store.getState().locationChecksEnabled, false);
  assert.equal(f.store.getState().adChecking, false);
  await f.store.getState().watchAd();
  const start = f.calls.find(x => x.action === 'ad-start');
  assert.equal(start.params.locationSignals.gpsCountry, null);
});
