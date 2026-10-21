const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(initialState) {
  const listeners = new Set();
  const AppState = {
    currentState: initialState,
    addEventListener(_event, callback) {
      listeners.add(callback);
      return { remove: () => listeners.delete(callback) };
    },
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(
    fs.readFileSync('src/utils/runWhenForeground.ts', 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText, { exports, require: () => ({ AppState }) });
  return { ...exports, listeners,
    change(state) {
      AppState.currentState = state;
      [...listeners].forEach(callback => callback(state));
    },
  };
}

test('a successful foreground submission redirects immediately', () => {
  const f = fixture('active');
  let redirects = 0;
  f.runWhenForeground(() => redirects++);
  assert.equal(redirects, 1);
  assert.equal(f.listeners.size, 0);
});

test('submission finishing in background redirects once on return', () => {
  const f = fixture('background');
  let redirects = 0;
  f.runWhenForeground(() => redirects++);
  f.change('inactive');
  assert.equal(redirects, 0);
  f.change('active');
  assert.equal(redirects, 1);
  assert.equal(f.listeners.size, 0);
  f.change('background');
  f.change('active');
  assert.equal(redirects, 1);
});

test('leaving Direct Scene cancels its queued redirect', () => {
  const f = fixture('background');
  const cancel = f.runWhenForeground(() => assert.fail('the screen was already left'));
  cancel();
  f.change('active');
  assert.equal(f.listeners.size, 0);
});
