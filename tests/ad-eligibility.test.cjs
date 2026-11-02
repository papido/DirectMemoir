const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, mocks, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => { assert.ok(name in mocks, name); return mocks[name]; },
    setTimeout, clearTimeout, Request, Response, AbortSignal, ...globals });
  return exports;
}
function fixture({ platform = 'android', vpn = false, mocked = false, granted = true,
  cached = true, stale = false, timeout = false, nativeMocked = null } = {}) {
  const calls = [], timers = [];
  const fix = { timestamp: Date.now(), mocked, coords: { latitude: 3.1, longitude: 101.6, accuracy: 100 } };
  let callback, finishSubscription;
  const gps = {
    Accuracy: { Balanced: 3 },
    requestForegroundPermissionsAsync: async () => { calls.push('request-permission'); return { granted }; },
    getForegroundPermissionsAsync: async () => { calls.push('permission'); return { granted }; },
    hasServicesEnabledAsync: async () => true,
    getLastKnownPositionAsync: async () => { calls.push('cache'); return cached ? { ...fix, timestamp: fix.timestamp - (stale ? 180000 : 0) } : null; },
    watchPositionAsync: async (_, cb) => {
      calls.push('fresh'); callback = cb;
      if (timeout) return new Promise(resolve => { finishSubscription = resolve; });
      cb(fix);
      return { remove: () => calls.push('remove') };
    },
    reverseGeocodeAsync: async () => { calls.push('geocode'); return [{ isoCountryCode: 'my' }]; },
  };
  const service = load('src/services/adEligibility.ts', {
    'react-native': { Platform: { OS: platform } },
    'expo-location': gps,
    'expo-modules-core': { requireOptionalNativeModule: () => ({
      getConnectionSignals: async () => { calls.push('vpn'); return { vpnDetected: vpn }; },
      getLocationSimulation: async () => ({ mocked: nativeMocked }),
    }) },
  }, timeout ? { setTimeout: (cb, ms) => { const timer = { cb, ms }; timers.push(timer); return timer; }, clearTimeout: timer => { timer.cleared = true; } } : {});
  return { service, calls, timers, lateSubscription: () => finishSubscription({ remove: () => calls.push('late-remove') }),
    lateFix: () => callback(fix) };
}

test('Android VPN detection stops before touching location; optional location off reads no GPS', async () => {
  const blocked = fixture({ vpn: true });
  await assert.rejects(blocked.service.collectAdLocationSignals(true), /turn off VPN/);
  assert.deepEqual(blocked.calls, ['vpn']);
  const off = fixture();
  const signals = await off.service.collectAdLocationSignals(false);
  assert.equal(signals.gpsCountry, null);
  assert.deepEqual(off.calls, ['vpn']);
});

test('a recent cache resolves the country without fresh GPS; no coordinates leave the service', async () => {
  const f = fixture();
  const signals = await f.service.collectAdLocationSignals(true);
  assert.equal(signals.gpsCountry, 'MY');
  assert.equal(signals.mocked, false);
  assert.equal(f.calls.includes('fresh'), false);
  assert.deepEqual(Object.keys(signals).sort(), ['gpsCountry', 'mocked', 'vpnDetected']);
  assert.equal(f.calls.includes('request-permission'), false);
});

test('stale/missing caches use a foreground watch and remove it after the fix', async () => {
  for (const options of [{ stale: true }, { cached: false }]) {
    const f = fixture(options);
    assert.equal((await f.service.collectAdLocationSignals(true)).gpsCountry, 'MY');
    assert.equal(f.calls.filter(x => x === 'fresh').length, 1);
    assert.equal(f.calls.filter(x => x === 'remove').length, 1);
  }
});

test('denied permissions skip GPS and do not trigger a permission request from the ad button', async () => {
  const f = fixture({ granted: false });
  assert.equal((await f.service.collectAdLocationSignals(true)).gpsCountry, null);
  assert.deepEqual(f.calls, ['vpn', 'permission']);
  assert.equal(await f.service.allowAdLocationCheck(), false);
  assert.equal(f.calls.at(-1), 'request-permission');
});

test('iOS does not run local VPN or GPS checks', async () => {
  const ios = fixture({ platform: 'ios', vpn: true, mocked: true, nativeMocked: true });
  assert.equal((await ios.service.collectAdLocationSignals(true)).gpsCountry, null);
  assert.deepEqual(ios.calls, []);
});

test('fresh-location timeout preserves access, removes a late subscription and ignores late fixes', async () => {
  const f = fixture({ cached: false, timeout: true });
  const pending = f.service.collectAdLocationSignals(true);
  // Drain microtasks until the watch starts, without a real ten-second sleep.
  for (let i = 0; i < 30; i++) await Promise.resolve();
  const timer = f.timers.find(x => x.ms === 10000);
  assert.ok(timer);
  timer.cb();
  assert.equal((await pending).gpsCountry, null);
  f.lateSubscription(); f.lateFix();
  await new Promise(setImmediate);
  assert.equal(f.calls.includes('late-remove'), true);
  assert.equal(f.calls.includes('geocode'), false);
});

const shared = load('supabase/functions/_shared/free-rewards.ts', {
  'node:crypto': require('node:crypto'), 'node:net': require('node:net'),
}, { TextEncoder });
function serverFixture({ result = 'US', status = 200, fail = false } = {}) {
  const calls = [];
  const service = load('supabase/functions/_shared/ad-location.ts', { './free-rewards.ts': shared }, {
    fetch: async (url, options) => { calls.push({ url, options }); if (fail) throw new Error('provider-secret'); return new Response(result, { status }); },
  });
  const req = new Request('https://app.test', { headers: { 'x-forwarded-for': '1.2.3.4, 8.8.8.8', 'x-real-ip': '1.2.3.4' } });
  const signals = { vpnDetected: false, mocked: false, gpsCountry: 'US' };
  return { ...service, calls, req, signals };
}

test('server geolocates the gateway IP with a private header, compares country and permits optional GPS', async () => {
  const f = serverFixture();
  await f.verifyAdLocation(f.req, { ...f.signals, ip: '1.2.3.4', ipCountry: 'MY' }, 'android', 'private-token');
  assert.equal(f.calls[0].url, 'https://api.ipinfo.io/lite/8.8.8.8/country_code');
  assert.equal(f.calls[0].options.headers.Authorization, 'Bearer private-token');
  assert.equal(f.calls[0].url.includes('private-token'), false);
  assert.equal(f.calls[0].options.redirect, 'error');
  await assert.rejects(f.verifyAdLocation(f.req, { ...f.signals, gpsCountry: 'MY' }, 'android', 'token'), error => error.status === 403 && /mismatch/.test(error.message));
  await f.verifyAdLocation(f.req, { vpnDetected: null, mocked: null, gpsCountry: null }, 'ios', 'token');
});

test('reported VPN/mock, malformed/missing signals, and old Android hardware checks are rejected before lookup', async () => {
  const f = serverFixture();
  for (const patch of [null, {}, { ...f.signals, vpnDetected: true }, { ...f.signals, mocked: true },
    { ...f.signals, vpnDetected: null }, { ...f.signals, gpsCountry: 'us<script>' }]) {
    await assert.rejects(f.verifyAdLocation(f.req, patch, 'android', 'token'));
  }
  assert.equal(f.calls.length, 0);
});

test('missing configuration, country/provider failure or missing gateway IP stop safely with no provider details', async () => {
  for (const options of [{ status: 429 }, { result: 'unknown' }, { fail: true }]) {
    const f = serverFixture(options);
    await assert.rejects(f.verifyAdLocation(f.req, f.signals, 'android', 'private-token'), error => error.status === 503 && !/private-token|provider-secret/.test(error.message));
  }
  const f = serverFixture();
  await assert.rejects(f.verifyAdLocation(f.req, f.signals, 'android', undefined), error => error.status === 503);
  await assert.rejects(f.verifyAdLocation(new Request('https://app.test'), f.signals, 'android', 'token'), error => error.status === 503);
  assert.equal(f.calls.length, 0);
});
