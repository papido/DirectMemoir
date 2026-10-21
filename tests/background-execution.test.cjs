const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture({ platform = 'ios', oldBuild = false, denied = false } = {}) {
  const calls = [];
  const listeners = new Set();
  const native = oldBuild ? {} : {
    beginBackgroundExecution: async () => {
      calls.push('begin');
      if (denied) throw new Error('Unavailable');
    },
    endBackgroundExecution: async () => { calls.push('end'); },
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/backgroundExecution.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, console: { warn() {} }, require: (name) => name === 'react-native'
    ? { Platform: { OS: platform }, AppState: { addEventListener: (_event, listener) => {
      listeners.add(listener); return { remove: () => listeners.delete(listener) };
    } } }
    : { __esModule: true, default: native },
  });
  return { ...exports, calls, listeners, foreground: () => [...listeners].forEach(listener => listener('active')) };
}

test('preparation transfers background time to admission without ending it between tasks', async () => {
  const f = fixture();
  const releasePreparation = await f.acquireBackgroundExecution();
  const admission = f.acquireBackgroundExecution();
  releasePreparation();
  assert.deepEqual(f.calls, ['begin']);
  const releaseAdmission = await admission;
  releaseAdmission();
  releaseAdmission();
  assert.deepEqual(f.calls, ['begin', 'end']);
  assert.equal(f.listeners.size, 0);
});

test('resumed preparation renews its native allowance and removes lifecycle listeners on completion', async () => {
  const f = fixture();
  const release = await f.acquireBackgroundExecution();
  f.foreground();
  assert.deepEqual(f.calls, ['begin', 'begin']);
  release();
  f.foreground();
  assert.deepEqual(f.calls, ['begin', 'begin', 'end']);
});

test('older builds, other platforms and denied background time do not block submission', async () => {
  for (const options of [{ oldBuild: true }, { platform: 'android' }, { denied: true }]) {
    const f = fixture(options);
    const release = await f.acquireBackgroundExecution();
    release();
    assert.equal(f.listeners.size, 0);
  }
});
