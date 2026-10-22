const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function sharingService({ permission = 'granted', downloadStatus = 200 } = {}) {
  const calls = { alerts: [], downloads: [], assets: [], started: 0, finished: 0, succeeded: 0 };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/sharing.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, console: { log() {}, warn() {}, error() {} },
    require: (name) => {
      if (name === 'react-native') return { Alert: { alert: (...args) => calls.alerts.push(args) } };
      if (name === 'expo-file-system/legacy') return {
        cacheDirectory: 'cache/',
        downloadAsync: async (url, uri) => { calls.downloads.push(url); return { status: downloadStatus, uri }; },
      };
      if (name === 'expo-media-library/legacy') return {
        requestPermissionsAsync: async () => ({ status: permission }),
        createAssetAsync: async (uri) => { calls.assets.push(uri); return { id: 'saved' }; },
        getAlbumAsync: async () => null,
        createAlbumAsync: async () => {},
      };
      if (name === '../stores/authStore') return { useAuthStore: {
        getState: () => { throw new Error('Export must not inspect or spend credits'); },
      } };
      if (name === './supabase') return { supabase: {
        functions: { invoke: () => { throw new Error('Export must not start another render'); } },
      } };
      return {};
    },
  });
  return { calls, save: (params) => new Promise((resolve) => {
    exports.promptAndSaveVideo({
      ...params,
      onStartSaving: () => { calls.started++; },
      onFinishSaving: () => { calls.finished++; resolve(); },
      onSuccess: () => { calls.succeeded++; },
    });
  }) };
}

test('each scene and the final cut export their exact rendered video without a watermark choice or credit charge', async () => {
  for (const cut of ['scene_1', 'scene_2', 'scene_3', 'scene_4', 'master_film']) {
    const service = sharingService();
    const videoUrl = `https://media.example/${cut}.mp4`;
    await service.save({ videoUrl, title: cut, isFinalStitch: cut === 'master_film' });
    assert.deepEqual(service.calls.downloads, [videoUrl]);
    assert.equal(service.calls.assets.length, 1);
    assert.deepEqual(service.calls.alerts, []);
    assert.equal(service.calls.started, 1);
    assert.equal(service.calls.finished, 1);
    assert.equal(service.calls.succeeded, 1);
  }
});

test('failed exports reset progress and report the error without showing a watermark purchase', async () => {
  for (const settings of [{ permission: 'denied' }, { downloadStatus: 404 }]) {
    const service = sharingService(settings);
    await service.save({ videoUrl: 'https://media.example/scene_1.mp4', title: 'Scene 1' });
    assert.equal(service.calls.finished, 1);
    assert.equal(service.calls.succeeded, 0);
    assert.equal(service.calls.alerts.length, 1);
    assert.equal(service.calls.alerts[0][0], 'Save Error');
  }
});
