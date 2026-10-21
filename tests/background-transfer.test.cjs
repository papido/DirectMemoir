const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(platform = 'ios') {
  const writes = [], uploads = [], deleted = [], ordinary = [];
  let cancelCount = 0;
  let upload = async () => ({ status: 202, headers: { 'Content-Type': 'application/json' }, body: '{"jobId":"saved"}' });
  const fileSystem = {
    cacheDirectory: 'file:///cache/',
    FileSystemUploadType: { BINARY_CONTENT: 0 },
    FileSystemSessionType: { BACKGROUND: 0 },
    writeAsStringAsync: async (...args) => { writes.push(args); },
    deleteAsync: async (uri) => { deleted.push(uri); },
    createUploadTask: (url, uri, options) => {
      uploads.push({ url, uri, options });
      return { uploadAsync: () => upload(), cancelAsync: async () => { cancelCount++; } };
    },
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/backgroundTransfer.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL, Headers, Response,
    fetch: async (...args) => { ordinary.push(args); return new Response('{}'); },
    require: (name) => name === 'react-native' ? { Platform: { OS: platform } } : fileSystem,
  });
  return { fetch: exports.createBackgroundTransferFetch('https://example.test/'),
    writes, uploads, deleted, ordinary, setUpload: (handler) => { upload = handler; }, cancels: () => cancelCount };
}
const endpoint = (name) => `https://example.test/functions/v1/${name}`;
const request = () => ({ method: 'POST', headers: { Authorization: 'Bearer actor', 'Content-Type': 'application/json' },
  body: '{"requestId":"same-request","imageBase64":"exact-bytes"}' });

test('photo and job requests use a file-backed native background session with unchanged auth and body', async () => {
  const f = fixture();
  for (const route of ['r2-upload-url', 'background-jobs']) {
    const options = request();
    const result = await f.fetch(endpoint(route), options);
    assert.equal(result.status, 202);
    assert.equal((await result.json()).jobId, 'saved');
    assert.equal(f.writes.at(-1)[1], options.body);
    assert.equal(f.uploads.at(-1).options.headers.authorization, 'Bearer actor');
    assert.equal(f.uploads.at(-1).options.headers['content-type'], 'application/json');
    assert.equal(f.uploads.at(-1).options.sessionType, 0);
    assert.equal(f.uploads.at(-1).options.uploadType, 0);
    assert.equal(f.deleted.at(-1), f.writes.at(-1)[0]);
  }
  assert.notEqual(f.writes[0][0], f.writes[1][0]);
  assert.equal(f.ordinary.length, 0);
});

test('HTTP failures retain their response body for SDK error handling', async () => {
  const f = fixture();
  f.setUpload(async () => ({ status: 403, headers: { 'Content-Type': 'application/json' }, body: '{"error":"Photo rejected"}' }));
  const response = await f.fetch(endpoint('r2-upload-url'), request());
  assert.equal(response.ok, false);
  assert.equal((await response.clone().json()).error, 'Photo rejected');
  assert.equal(f.deleted.length, 1);
});

test('foreground job status checks use ordinary fetch without scheduling a native background upload', async () => {
  const f = fixture();
  await f.fetch(endpoint('background-jobs'), { ...request(), body: JSON.stringify({ jobId: 'saved-job' }) });
  assert.equal(f.ordinary.length, 1);
  assert.equal(f.uploads.length, 0);
  assert.equal(f.writes.length, 0);
});

test('Fill Hint keeps its native request pending and returns the refreshed prompt without replaying it', async () => {
  const f = fixture();
  let finish;
  f.setUpload(() => new Promise((resolve) => { finish = resolve; }));
  const exports = {};
  const client = { functions: { invoke: async (name, options) => {
    const response = await f.fetch(endpoint(name), { ...request(), body: JSON.stringify(options.body) });
    return { data: await response.json(), error: null };
  } } };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/microSceneStory.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports,
    require: (name) => name === './supabase' ? { supabase: client } : {},
  });
  const pending = exports.refreshSoloFriendScene('crew-1', 'movie-1', 2);
  await new Promise(setImmediate);
  assert.equal(f.ordinary.length, 0, 'prompt refresh must bypass the suspendable JS fetch');
  assert.equal(f.uploads.length, 1);
  assert.equal(f.deleted.length, 0, 'keep the file until the native transfer completes');
  assert.deepEqual(JSON.parse(f.writes[0][1]), {
    action: 'refresh_solo_scene', roomId: 'crew-1', movieId: 'movie-1', scene: 2,
  });
  finish({ status: 200, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ story: { movie_analysis: { scene_2: { video_prompt: 'Refreshed hint' } } } }) });
  assert.equal((await pending).movie_analysis.scene_2.video_prompt, 'Refreshed hint');
  assert.equal(f.uploads.length, 1, 'do not rewrite the prompt twice');
  assert.equal(f.deleted.length, 1);
});

test('network errors clean up temporary photos without replaying a mutation', async () => {
  const f = fixture();
  f.setUpload(async () => { throw new Error('offline'); });
  await assert.rejects(f.fetch(endpoint('background-jobs'), request()), /offline/);
  assert.equal(f.uploads.length, 1);
  assert.equal(f.ordinary.length, 0);
  assert.equal(f.deleted.length, 1);
});

test('caller cancellation cancels a stalled native upload and releases its file', async () => {
  const f = fixture();
  f.setUpload(() => new Promise(() => {}));
  const controller = new AbortController();
  const pending = f.fetch(endpoint('background-jobs'), { ...request(), signal: controller.signal });
  await new Promise(setImmediate);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.cancels(), 1);
  assert.equal(f.deleted.length, 1);
});

test('an already cancelled request never starts an upload', async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(f.fetch(endpoint('r2-upload-url'), { ...request(), signal: controller.signal }), { name: 'AbortError' });
  assert.equal(f.writes.length, 0);
  assert.equal(f.uploads.length, 0);
});

test('other routes, request bodies, origins and platforms retain ordinary fetch', async () => {
  const f = fixture();
  await f.fetch(endpoint('delete-account'), request());
  await f.fetch('https://other.test/functions/v1/background-jobs', request());
  await f.fetch(endpoint('background-jobs'), { method: 'GET' });
  await f.fetch(endpoint('background-jobs'), { ...request(), body: new Uint8Array([1]) });
  assert.equal(f.ordinary.length, 4);
  assert.equal(f.uploads.length, 0);
  for (const platform of ['android', 'web']) {
    const other = fixture(platform);
    await other.fetch(endpoint('background-jobs'), request());
    assert.equal(other.ordinary.length, 1);
    assert.equal(other.uploads.length, 0);
  }
});
