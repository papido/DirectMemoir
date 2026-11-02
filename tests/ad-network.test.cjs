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
    Request, Response, URL, AbortSignal, TextEncoder, ...globals });
  return exports;
}
const shared = load('supabase/functions/_shared/free-rewards.ts', { 'node:crypto': require('node:crypto'), 'node:net': require('node:net') });
const appleFeed = '9.9.9.0/24,US,,\n'.repeat(10000) + '8.8.4.0/24,US,,\n2001:db8:1::/48,US,,\n';
function fixture({ detections = {}, network = 'Wireless', operator = null, feed = appleFeed, feedFailure = false, failure = false } = {}) {
  const calls = [];
  let now = 100000;
  class TestDate extends Date { static now() { return now; } }
  const service = load('supabase/functions/_shared/ad-network.ts', { './free-rewards.ts': shared, 'node:net': require('node:net') }, {
    Date: TestDate, fetch: async (url, options) => {
      const value = String(url); calls.push({ url: value, options });
      if (value.includes('mask-api.icloud.com')) return new Response(feed, { status: feedFailure ? 503 : 200 });
      if (failure) throw new Error('secret');
      const ip = decodeURIComponent(new URL(value).pathname.split('/').at(-1));
      return new Response(JSON.stringify({ status: 'ok', [ip]: { detections: { vpn: false, hosting: false, confidence: 95, ...detections }, network: { type: network }, operator } }));
    },
  });
  const req = ip => new Request('https://app.test', { headers: { 'x-forwarded-for': `1.2.3.4, ${ip}` } });
  return { ...service, calls, req, advance: ms => { now += ms; } };
}
const commercial = { name: 'VPN Provider', services: ['datacenter_vpns'], policies: { paid_access: true } };
test('blocks only high-confidence commercial VPN or hosting signals after confirming Apple ranges', async () => {
  for (const options of [{ detections: { vpn: true }, operator: commercial }, { detections: { hosting: true }, network: 'Hosting' }]) {
    const f = fixture(options);
    await assert.rejects(f.requireIosAdNetwork(f.req('8.8.8.8'), 'private-key'), error => error.code === 'VPN_BLOCKED');
    const url = new URL(f.calls[0].url);
    assert.equal(url.pathname, '/v3/8.8.8.8'); assert.equal(url.searchParams.get('tag'), '0');
    assert.equal(f.calls[1].url, 'https://mask-api.icloud.com/egress-ip-ranges.csv');
  }
});
test('allows low confidence, unverified VPN, proxies and anonymous flags', async () => {
  for (const options of [{ detections: { vpn: true, confidence: 89 }, operator: commercial }, { detections: { vpn: true } }, { detections: { vpn: true }, operator: { ...commercial, policies: { paid_access: false } } }, { detections: { proxy: true, tor: true, anonymous: true } }, { detections: { hosting: true }, network: 'Business' }]) {
    const f = fixture(options); assert.equal(await f.checkIosAdNetwork(f.req('8.8.8.8'), 'key'), false); assert.equal(f.calls.length, 1);
  }
});
test('Apple relay operator and published IPv4/IPv6 ranges are always allowed', async () => {
  let f = fixture({ detections: { vpn: true }, operator: { ...commercial, name: 'iCloud Private Relay' } });
  assert.equal(await f.checkIosAdNetwork(f.req('8.8.8.8'), 'key'), false); assert.equal(f.calls.length, 1);
  for (const ip of ['8.8.4.9', '2001:db8:1::42']) {
    f = fixture({ detections: { hosting: true }, network: 'Hosting' });
    assert.equal(await f.checkIosAdNetwork(f.req(ip), 'key'), false);
  }
});
test('provider or Apple list failure, invalid data and missing key do not block', async () => {
  for (const options of [{ failure: true }, { detections: { vpn: null } }, { detections: { hosting: true }, network: 'Hosting', feedFailure: true }, { detections: { hosting: true }, network: 'Hosting', feed: 'bad data,US' }]) {
    const f = fixture(options); assert.equal(await f.checkIosAdNetwork(f.req('8.8.8.8'), 'key'), false);
  }
  const f = fixture(); assert.equal(await f.checkIosAdNetwork(f.req('8.8.8.8'), undefined), false); assert.equal(f.calls.length, 0);
});
test('coalesces concurrent lookups and rechecks a changed IP or expired result', async () => {
  const f = fixture(); await Promise.all([f.checkIosAdNetwork(f.req('8.8.8.8'), 'key'), f.checkIosAdNetwork(f.req('8.8.8.8'), 'key')]);
  assert.equal(f.calls.length, 1); await f.checkIosAdNetwork(f.req('1.1.1.1'), 'key'); assert.equal(f.calls.length, 2);
  f.advance(60001); await f.checkIosAdNetwork(f.req('8.8.8.8'), 'key'); assert.equal(f.calls.length, 3);
});
