const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadChallenge(handler, env = {}, pageHtml = '<meta name="directmemoir-turnstile" content="1">') {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync('src/services/turnstile.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(source, {
    exports, URL, Date, Math, process: { env },
    fetch: async () => ({ ok: true, text: async () => pageHtml }),
    require: (name) => {
      if (name === 'react-native') return { Platform: { OS: 'ios' } };
      if (name === 'expo-web-browser') return { openAuthSessionAsync: handler };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports.getTurnstileToken;
}

test('Turnstile returns only a token bound to the current browser challenge', async () => {
  const getToken = loadChallenge(async (url, callback) => {
    assert.equal(new URL(url).origin, 'https://recipeflow.top');
    assert.equal(callback, 'directmemoir://turnstile');
    const state = new URL(url).searchParams.get('state');
    return { type: 'success', url: `${callback}?state=${state}&token=one-use-token` };
  });
  assert.equal(await getToken(), 'one-use-token');
});

test('cancelled and mismatched Turnstile callbacks never produce an Auth token', async () => {
  assert.equal(await loadChallenge(async () => ({ type: 'cancel' }))(), null);
  await assert.rejects(
    loadChallenge(async () => ({ type: 'success', url: 'directmemoir://turnstile?state=other&token=forged' }))(),
    /did not return to this request/,
  );
  await assert.rejects(
    loadChallenge(async () => ({ type: 'success', url: 'directmemoir://elsewhere?token=forged' }))(),
    /did not return to this request/,
  );
});

test('Turnstile challenge URL must use HTTPS', async () => {
  await assert.rejects(
    loadChallenge(async () => ({ type: 'cancel' }), { EXPO_PUBLIC_TURNSTILE_PAGE_URL: 'http://example.com' })(),
    /must use HTTPS/,
  );
});

test('a fallback page cannot masquerade as the Turnstile challenge', async () => {
  await assert.rejects(
    loadChallenge(async () => assert.fail('Browser should not open'), {}, '<title>Privacy Policy</title>')(),
    /not published yet/,
  );
});
