const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadStore() {
  let balance = 20;
  const calls = [];
  const storage = new Map();
  const warnings = [];
  const supabase = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'deduct_film_credit') {
        if (balance === 0) return { data: false };
        balance--;
        return { data: true };
      }
      balance += args.p_credits;
      return { data: balance };
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({
      data: { id: 'user-a', credits_balance: balance },
    }) }) }) }),
  };
  const mocks = {
    zustand: require('zustand'),
    '@react-native-async-storage/async-storage': {
      removeItem: async (key) => { storage.delete(key); },
      getItem: async (key) => storage.get(key) ?? null,
      setItem: async (key, value) => { storage.set(key, value); },
    },
    'expo-web-browser': { maybeCompleteAuthSession() {} },
    '../services/supabase': { supabase },
    '../services/revenuecat': { identifyUser: async () => {} },
    '../services/turnstile': { getTurnstileToken: async () => 'verified-token' },
  };
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync('src/stores/authStore.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    require: (name) => {
      assert.ok(name in mocks, `Unexpected dependency: ${name}`);
      return mocks[name];
    },
    console: { warn: (...args) => warnings.push(args) },
  });
  const store = exports.useAuthStore;
  store.setState({ user: { id: 'user-a', credits_balance: 20 }, session: { user: { id: 'user-a' } } });
  return { store, supabase, calls, storage, warnings, exports, balance: () => balance };
}

test('spends persist and client reward requests only reload server truth', async () => {
  const f = loadStore();
  f.store.getState().updateCreditsLocally(-2);
  f.store.getState().updateCreditsLocally(1);
  assert.equal(f.store.getState().user.credits_balance, 18);
  await f.store.getState().refreshProfile();
  assert.equal(f.balance(), 18);
  assert.equal(f.store.getState().user.credits_balance, 18);
  assert.deepEqual(f.calls.map(([name]) => name), ['deduct_film_credit', 'deduct_film_credit']);
  assert.equal(f.storage.has('@cinerelay_guest_profile'), false);
});

test('legacy offline cache changes do not send RPCs', async () => {
  const f = loadStore();
  f.store.setState({ session: null });
  f.store.getState().updateCreditsLocally(-1);
  await new Promise(setImmediate);
  assert.equal(f.store.getState().user.credits_balance, 19);
  assert.equal(f.calls.length, 0);
  assert.equal(JSON.parse(f.storage.get('@cinerelay_guest_profile')).credits_balance, 19);
});

test('rejected requests and declined deductions warn without blocking the queue', async () => {
  const f = loadStore();
  f.supabase.rpc = async () => { throw new Error('offline'); };
  await f.store.getState().deductCreditOnServer('user-a');
  f.supabase.rpc = async () => ({ data: false });
  await f.store.getState().deductCreditOnServer('user-a');
  assert.equal(f.warnings.length, 2);
  f.supabase.rpc = async () => ({ data: true });
  await f.store.getState().deductCreditOnServer('user-a');
  assert.equal(f.warnings.length, 2);
});

test('reading a spent trial balance never upgrades one credit back to two', async () => {
  const f = loadStore();
  assert.equal(await f.exports.getDeviceRemainingCredits(), 2);
  await f.exports.setDeviceRemainingCredits(1);
  assert.equal(await f.exports.getDeviceRemainingCredits(), 1);
  await f.exports.setDeviceRemainingCredits(0);
  assert.equal(await f.exports.getDeviceRemainingCredits(), 0);
});

test('guest sign-in creates a verified session and never invents an offline identity', async () => {
  const f = loadStore();
  f.store.setState({ user: null, session: null });
  let calls = 0;
  f.supabase.auth = { signInAnonymously: async (args) => {
    calls++; assert.ok(args.options.data.device_id);
    assert.equal(args.options.data.legacy_guest, false);
    assert.equal(args.options.captchaToken, 'verified-token');
    return { data: { session: { user: { id: 'user-a', is_anonymous: true } } } };
  } };
  f.store.setState({ syncDeviceCreditsWithServer: async () => 2 });
  await f.store.getState().signInAsGuest();
  assert.equal(f.store.getState().session.user.is_anonymous, true);
  assert.equal(f.store.getState().user.id, 'user-a');
  await f.store.getState().signInAsGuest(); assert.equal(calls, 1);
  f.store.setState({ user: null, session: null });
  f.supabase.auth.signInAnonymously = async () => ({ error: new Error('Anonymous sign-ins disabled') });
  await f.store.getState().signInAsGuest();
  assert.equal(f.store.getState().user, null);
  assert.equal(f.store.getState().session, null);
  assert.match(f.store.getState().error, /disabled/);
});

test('email sign-in and sign-up send a fresh Turnstile token to Supabase', async () => {
  const f = loadStore();
  f.store.setState({ user: null, session: null });
  f.supabase.auth = {
    signInWithPassword: async (args) => {
      assert.equal(args.options.captchaToken, 'verified-token');
      return { data: { session: { user: { id: 'user-a' } } } };
    },
    signUp: async (args) => {
      assert.equal(args.options.captchaToken, 'verified-token');
      return { data: { session: { user: { id: 'user-a' } } } };
    },
  };
  f.store.setState({ syncDeviceCreditsWithServer: async () => 2 });
  assert.equal(await f.store.getState().signInWithEmail('a@example.com', 'pass'), true);
  f.store.setState({ user: null, session: null });
  assert.equal(await f.store.getState().signUpWithEmail('a@example.com', 'pass', 'A'), true);
});

test('guest email conversion updates the same identity instead of signing up again', async () => {
  const f = loadStore();
  f.store.setState({ session: { user: { id: 'user-a', is_anonymous: true } } });
  let updates = 0;
  f.supabase.auth = {
    signUp: async () => assert.fail('Must not create another account'),
    updateUser: async (args) => {
      updates++;
      assert.equal(args.email, 'guest@example.com');
      assert.equal(args.data, undefined);
      return {};
    },
  };
  assert.equal(await f.store.getState().signUpWithEmail('guest@example.com', '', 'Director'), true);
  assert.equal(updates, 1);
  assert.equal(f.store.getState().session.user.id, 'user-a');
});
