const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function run(file, mocks, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, require: name => { assert.ok(name in mocks, name); return mocks[name]; },
    console: { log() {}, error() {} }, Set, Response, ...globals });
  return exports;
}
function client(key = 'appl_valid') {
  let configured = 0;
  const listeners = new Set();
  const appState = {
    currentState: 'active',
    addEventListener: (_event, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  const purchases = {
    configure: async () => { configured++; },
    getOfferings: async () => ({ current: { availablePackages: [{ product: { identifier: '4cred' } }] } }),
    purchasePackage: async () => ({ transaction: { transactionIdentifier: 'tx-1' } }),
  };
  const store = run('src/services/revenuecat.ts', {
    'react-native': { AppState: appState, Platform: { OS: 'ios', select: x => x.ios } },
    'expo-constants': { __esModule: true, default: { executionEnvironment: 'standalone' }, ExecutionEnvironment: { StoreClient: 'expo' } },
    'react-native-purchases': { __esModule: true, default: purchases, PURCHASES_ERROR_CODE: { PURCHASE_CANCELLED_ERROR: 'cancelled' } },
    'react-native-purchases-ui': {},
  }, { __DEV__: false, process: { env: { EXPO_PUBLIC_REVENUECAT_APPLE_KEY: key } } });
  return { store, purchases, configured: () => configured,
    changeState(state) { appState.currentState = state; [...listeners].forEach(listener => listener(state)); },
    listeners };
}

test('render profile refreshes do not repeat purchase identity networking for the same account', async () => {
  const f = client();
  f.purchases.logIn = () => assert.fail('same-account profile refresh must not log in again');
  f.purchases.getCustomerInfo = () => assert.fail('profile refresh does not need purchase information');
  await f.store.identifyUser('actor');
  assert.equal(f.configured(), 1);
  await f.store.identifyUser('actor');
  f.changeState('background');
  await f.store.identifyUser('actor');
  assert.equal(f.listeners.size, 0);
});

test('background purchase identity syncing waits for foreground and uses the latest account', async () => {
  const f = client();
  f.changeState('background');
  await f.store.identifyUser('old-actor');
  await f.store.identifyUser('actor');
  assert.equal(f.configured(), 0);
  assert.equal(f.listeners.size, 1);
  let configuredUser;
  f.purchases.configure = async ({ appUserID }) => { configuredUser = appUserID; };
  f.changeState('active');
  await new Promise(setImmediate);
  assert.equal(configuredUser, 'actor');
  assert.equal(f.listeners.size, 0);
});

test('logging out cancels deferred purchase identity syncing', async () => {
  const f = client();
  f.changeState('background');
  await f.store.identifyUser('actor');
  await f.store.logOutRevenueCat();
  f.changeState('active');
  assert.equal(f.configured(), 0);
  assert.equal(f.listeners.size, 0);
});
const pack = { identifier: '4cred', credits: 4 };
test('iOS credit packs prefer the App Store IDs used by current purchases', async () => {
  const f = client();
  assert.equal(f.store.CREDIT_PACKAGES[0].identifier, 'directmemoir_2_credits');
  assert.equal(f.store.CREDIT_PACKAGES[0].credits, 2);
  assert.equal(f.store.CREDIT_PACKAGES[0].priceString, '$0.99');
  assert.equal(f.store.CREDIT_PACKAGES[1].identifier, 'directmemoir_4_credits');
  assert.equal(f.store.CREDIT_PACKAGES[2].identifier, 'directmemoir_7_credits');
  assert.equal(f.store.CREDIT_PACKAGES[3].identifier, 'directmemoir_16_credits');
  let purchasedId;
  f.purchases.getOfferings = async () => ({ current: { availablePackages: [
    { product: { identifier: '4cred' } },
    { product: { identifier: 'directmemoir_4_credits' } },
  ] } });
  f.purchases.purchasePackage = async (selected) => {
    purchasedId = selected.product.identifier;
    return { transaction: { transactionIdentifier: 'tx-1' } };
  };
  await f.store.setupRevenueCat();
  assert.equal((await f.store.purchaseCreditPackage(f.store.CREDIT_PACKAGES[1])).success, true);
  assert.equal(purchasedId, 'directmemoir_4_credits');

  f.purchases.getOfferings = async () => ({ current: { availablePackages: [
    { product: { identifier: '4cred' } },
  ] } });
  assert.equal((await f.store.purchaseCreditPackage(f.store.CREDIT_PACKAGES[1])).success, true);
  assert.equal(purchasedId, '4cred');

  f.purchases.getOfferings = async () => ({ current: { availablePackages: [
    { product: { identifier: 'directmemoir_2_credits' } },
  ] } });
  await f.store.setupRevenueCat();
  assert.equal((await f.store.purchaseCreditPackage(f.store.CREDIT_PACKAGES[0])).credits, 2);
  assert.equal(purchasedId, 'directmemoir_2_credits');
});
test('missing/test/wrong-platform keys disable release purchases', async () => {
  for (const key of ['', 'test_fake', 'goog_wrong']) {
    const f = client(key);
    await f.store.setupRevenueCat();
    assert.equal(f.configured(), 0);
    const result = await f.store.purchaseCreditPackage(pack);
    assert.equal(result.success, false); assert.equal(result.credits, 0);
  }
});
test('only a completed native purchase returns success', async () => {
  const f = client();
  await f.store.setupRevenueCat();
  assert.equal((await f.store.purchaseCreditPackage(pack)).transactionId, 'tx-1');
  for (const error of [{ userCancelled: true }, new Error('network failure')]) {
    f.purchases.purchasePackage = async () => { throw error; };
    const result = await f.store.purchaseCreditPackage(pack);
    assert.equal(result.success, false); assert.equal(result.credits, 0);
  }
  f.purchases.getOfferings = async () => ({ current: null });
  assert.equal((await f.store.purchaseCreditPackage(pack)).success, false);
});
function webhook(env = {}) {
  let handler; const calls = [];
  const rpc = async (...args) => { calls.push(args); return { data: { granted: true } }; };
  run('supabase/functions/revenuecat-webhook/index.ts', {
    'https://esm.sh/@supabase/supabase-js@2.39.0': { createClient: () => ({ rpc }) },
  }, { Deno: { env: { get: k => ({ SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fake',
    REVENUECAT_WEBHOOK_SECRET: 'secret', ...env })[k] }, serve: h => { handler = h; } } });
  return { calls, send: (event, auth = 'Bearer secret') => handler(new Request('https://example.invalid', {
    method: 'POST', headers: { Authorization: auth }, body: JSON.stringify({ event }),
  })) };
}
const event = { type: 'NON_RENEWING_PURCHASE', environment: 'PRODUCTION', store: 'APP_STORE',
  product_id: '4cred', id: 'event-1', transaction_id: 'tx-1', app_id: 'app-1', app_user_id: 'user-1' };
test('webhook fails closed and filters unpaid, unknown, and sandbox events', async () => {
  const f = webhook();
  assert.equal((await f.send(event, 'wrong')).status, 401);
  for (const patch of [{ type: 'TEST' }, { type: 'RENEWAL' }, { type: 'INITIAL_PURCHASE' },
    { environment: 'SANDBOX' }, { product_id: 'unknown' }, { store: 'TEST_STORE' }]) {
    assert.equal((await f.send({ ...event, ...patch })).status, 200);
  }
  assert.equal(f.calls.length, 0);
  assert.equal((await f.send({ ...event, transaction_id: '' })).status, 400);
  assert.equal((await webhook({ REVENUECAT_WEBHOOK_SECRET: '' }).send(event)).status, 503);
  assert.equal((await f.send(event)).status, 200);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][0], 'grant_revenuecat_purchase');
  assert.equal((await f.send({ ...event, product_id: 'directmemoir_2_credits', transaction_id: 'tx-2' })).status, 200);
  assert.equal((await f.send({ ...event, product_id: '2cred', transaction_id: 'tx-3' })).status, 200);
  assert.equal(f.calls.length, 3);
});
test('sandbox backend accepts sandbox and ignores production', async () => {
  const f = webhook({ REVENUECAT_PURCHASE_ENVIRONMENT: 'SANDBOX' });
  await f.send(event); assert.equal(f.calls.length, 0);
  await f.send({ ...event, environment: 'SANDBOX' }); assert.equal(f.calls.length, 1);
});

test('checkout refreshes webhook credits without any client grant', async () => {
  let outcome = { success: true, credits: 4, transactionId: 'tx-1' };
  let reads = 0; let refreshes = 0;
  const state = { session: { user: { id: 'user-1' } },
    refreshProfile: async () => { refreshes++; },
    updateCreditsLocally: () => assert.fail('Checkout must not grant local credits') };
  const supabase = {
    rpc: () => assert.fail('Checkout must not grant server credits'),
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({
      maybeSingle: async () => { reads++; return { data: { event_id: 'event-1' } }; },
    }) }) }) }),
  };
  const { usePaywallStore } = run('src/stores/paywallStore.ts', {
    zustand: require('zustand'),
    '../services/revenuecat': { CREDIT_PACKAGES: [pack], purchaseCreditPackage: async () => outcome,
      logInRevenueCat: async () => ({}), restorePurchases: async () => ({ success: true }) },
    './authStore': { useAuthStore: { getState: () => state } },
    '../services/supabase': { supabase },
  }, { setTimeout: () => {} });
  assert.equal(await usePaywallStore.getState().buyPackage(pack), true);
  assert.equal(reads, 1); assert.equal(refreshes, 1);
  outcome = { success: false, credits: 0, error: 'Payment failed' };
  assert.equal(await usePaywallStore.getState().buyPackage(pack), false);
  assert.equal(reads, 1); assert.equal(refreshes, 1);
  assert.equal(usePaywallStore.getState().error, 'Payment failed');
  state.session = null;
  assert.equal(await usePaywallStore.getState().buyPackage(pack), false);
  assert.match(usePaywallStore.getState().error, /Sign in/);
});
