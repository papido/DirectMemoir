const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(path, mocks, globals = {}) {
  mocks = { './backgroundExecution': { acquireBackgroundExecution: async () => () => {} }, ...mocks };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, console, setTimeout, clearTimeout, ...globals,
    require: (name) => {
      assert.ok(name in mocks, `Unexpected dependency: ${name}`);
      return mocks[name];
    },
  });
  return exports;
}
const never = () => new Promise(() => {});
const roomId = '30000000-0000-4000-8000-000000000003';
const clip = 'https://media.example/scene_1.mp4';
const jobResults = load('src/services/backgroundJobResults.ts', {}, { Response });

test('a finished video returns even when credit refresh remains suspended', { timeout: 1000 }, async () => {
  let profileRequested = false;
  const storage = new Map();
  const service = load('src/services/supabase.ts', {
    'react-native-url-polyfill/auto': {}, 'expo-blob': {},
    '@react-native-async-storage/async-storage': {
      getItem: async (key) => storage.get(key) || null,
      setItem: async (key, value) => { storage.set(key, value); },
      removeItem: async (key) => { storage.delete(key); },
    },
    '@supabase/supabase-js': { createClient: () => ({
      auth: { getSession: async () => ({ data: { session: { user: { id: 'actor' }, access_token: 'token' } } }) },
      functions: { invoke: async () => ({ data: { success: true, blockVideoUrl: clip } }) },
    }) },
    'react-native': { Platform: { OS: 'web' }, AppState: { currentState: 'active' } },
    './r2Upload': {}, './backgroundTransfer': { createBackgroundTransferFetch: () => () => {} },
    './backgroundJobResults': jobResults,
    '../stores/authStore': { useAuthStore: { getState: () => ({ refreshProfile: () => {
      profileRequested = true;
      return never();
    } }) } },
  }, { process: { env: {} } });
  const result = await service.invokeOrchestrateMedia(roomId, 1, false, 1, { movie_id: roomId }, []);
  assert.equal(result.blockVideoUrl, clip);
  assert.equal(profileRequested, true);
  assert.equal(storage.size, 0, 'the completed request is removed from the pending cache');
});

test('a confirmed server result finishes a render whose original session request never settles', { timeout: 1000 }, async () => {
  const storage = new Map();
  let sessionReads = 0;
  let networkRequests = 0;
  const service = load('src/services/supabase.ts', {
    'react-native-url-polyfill/auto': {}, 'expo-blob': {},
    '@react-native-async-storage/async-storage': {
      getItem: async (key) => storage.get(key) || null,
      setItem: async (key, value) => { storage.set(key, value); },
      removeItem: async (key) => { storage.delete(key); },
    },
    '@supabase/supabase-js': { createClient: () => ({
      auth: { getSession: () => ++sessionReads === 1
        ? Promise.resolve({ data: { session: { user: { id: 'actor' }, access_token: 'token' } } })
        : never() },
      functions: { invoke: () => { networkRequests++; return never(); } },
    }) },
    'react-native': { Platform: { OS: 'web' }, AppState: { currentState: 'active' } },
    './r2Upload': {}, './backgroundTransfer': { createBackgroundTransferFetch: () => () => {} },
    './backgroundJobResults': jobResults,
    '../stores/authStore': { useAuthStore: { getState: () => ({ refreshProfile: async () => {} }) } },
  }, { process: { env: {} } });
  let finished = false;
  const pending = service.invokeOrchestrateMedia(roomId, 1, false, 1, { movie_id: roomId }, [])
    .then((value) => { finished = true; return value; });
  await new Promise(setImmediate);
  const requestId = JSON.parse([...storage.values()][0]).body.requestId;
  jobResults.publishBackgroundJobResult({ id: 'previous-retake', status: 'succeeded', result: { blockVideoUrl: 'old.mp4' } });
  await new Promise(setImmediate);
  assert.equal(finished, false, 'another job must never finish the current retake');
  jobResults.publishBackgroundJobResult({ id: requestId, status: 'running' });
  await new Promise(setImmediate);
  assert.equal(finished, false, 'an active server job must keep the spinner');
  jobResults.publishBackgroundJobResult({ id: requestId, status: 'succeeded', result: { success: true, blockVideoUrl: clip } });
  assert.equal((await pending).blockVideoUrl, clip);
  assert.equal(networkRequests, 0, 'recover without resubmitting or charging another render');
  assert.equal(storage.size, 0);
});

test('persisted failure retains refund metadata and subscribers are removed on cleanup', async () => {
  let calls = 0;
  let response;
  const unsubscribe = jobResults.subscribeToBackgroundJobResult('failed-job', (result) => {
    calls++;
    assert.equal(result.error.context.status, 409);
    response = result.error.context;
  });
  jobResults.publishBackgroundJobResult({ id: 'failed-job', status: 'failed', message: 'Refunded',
    result: { error: 'Render timed out', code: 'generation_timeout_refunded' } });
  assert.equal(calls, 1);
  assert.equal((await response.json()).code, 'generation_timeout_refunded');
  unsubscribe();
  jobResults.publishBackgroundJobResult({ id: 'failed-job', status: 'failed', message: 'Refunded' });
  assert.equal(calls, 1);
});

test('native submission time is released as soon as the server accepts the job', { timeout: 1000 }, async () => {
  let holdingBackgroundTime = false;
  let admittedId;
  let invocations = 0;
  const service = load('src/services/supabase.ts', {
    'react-native-url-polyfill/auto': {}, 'expo-blob': {},
    '@react-native-async-storage/async-storage': {
      getItem: async () => null, setItem: async () => {}, removeItem: async () => {},
    },
    '@supabase/supabase-js': { createClient: () => ({
      auth: { getSession: async () => ({ data: { session: { user: { id: 'actor' }, access_token: 'token' } } }) },
      functions: { invoke: async (_name, { body }) => {
        if (++invocations > 1) return never();
        admittedId = body.requestId;
        return { data: { status: 'in_progress', jobId: admittedId } };
      } },
    }) },
    'react-native': { Platform: { OS: 'web' }, AppState: { currentState: 'active' } },
    './r2Upload': {}, './backgroundTransfer': { createBackgroundTransferFetch: () => () => {} },
    './backgroundJobResults': jobResults,
    './backgroundExecution': { acquireBackgroundExecution: async () => {
      holdingBackgroundTime = true;
      return () => { holdingBackgroundTime = false; };
    } },
    '../stores/authStore': { useAuthStore: { getState: () => ({ refreshProfile: async () => {} }) } },
  }, { process: { env: {} }, setTimeout: (callback, ms) => setTimeout(callback, ms === 1000 ? 0 : ms) });
  const result = service.invokeOrchestrateMedia(roomId, 1, false, 1, { movie_id: roomId }, []);
  await new Promise(setImmediate);
  assert.ok(admittedId);
  assert.equal(holdingBackgroundTime, false, 'server rendering no longer depends on the native execution allowance');
  jobResults.publishBackgroundJobResult({ id: admittedId, status: 'succeeded', result: { success: true, blockVideoUrl: clip } });
  assert.equal((await result).blockVideoUrl, clip);
});

test('new render admission does not wait for foreground when preparation finishes in the background', { timeout: 1000 }, async () => {
  const listeners = new Set();
  let submissions = 0;
  const service = load('src/services/supabase.ts', {
    'react-native-url-polyfill/auto': {}, 'expo-blob': {},
    '@react-native-async-storage/async-storage': {
      getItem: async () => null, setItem: async () => {}, removeItem: async () => {},
    },
    '@supabase/supabase-js': { createClient: () => ({
      auth: { getSession: async () => ({ data: { session: { user: { id: 'actor' }, access_token: 'token' } } }) },
      functions: { invoke: async (name, options) => {
        submissions++;
        assert.equal(name, 'background-jobs');
        assert.equal(options.body.kind, 'scene');
        return { data: { success: true, blockVideoUrl: clip } };
      } },
    }) },
    'react-native': { Platform: { OS: 'ios' }, AppState: { currentState: 'background',
      addEventListener: (_name, callback) => { listeners.add(callback); return { remove: () => listeners.delete(callback) }; } } },
    './r2Upload': {}, './backgroundTransfer': { createBackgroundTransferFetch: () => () => {} },
    './backgroundJobResults': jobResults,
    '../stores/authStore': { useAuthStore: { getState: () => ({ refreshProfile: async () => {} }) } },
  }, { process: { env: {} } });
  assert.equal((await service.invokeOrchestrateMedia(roomId, 1, false, 1, { movie_id: roomId }, [])).blockVideoUrl, clip);
  assert.equal(submissions, 1, 'initial admission happens without any foreground event');
  assert.equal(listeners.size, 1, 'only the singleton auth lifecycle listener remains');
});

test('secondary room metadata networking cannot delay dispatching the render', { timeout: 1000 }, async () => {
  let dispatched = false;
  let syncRequested = false;
  let roomUpdate;
  const story = { project_type: 'friend_scene', scene_inputs: {} };
  const room = { id: roomId, movie_id: roomId, project_type: 'friend_scene', story };
  const auth = { user: { id: 'actor' }, session: { user: { id: 'actor' } } };
  const query = { from: () => ({ update: (payload) => { roomUpdate = payload; return { eq: () => {
    syncRequested = true;
    return never();
  } }; } }) };
  const { useRoomStore } = load('src/stores/roomStore.ts', {
    zustand: require('zustand'), 'react-native': { Alert: { alert() {} } },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    '../services/supabase': { supabase: query }, '../services/videoFrame': {},
    '../services/microSceneStory': { recordMicroSceneInput: async () => ({ story }) },
    '../utils/movieScenes': { movieSceneCount: () => 4 }, '../constants/limits': {},
    './authStore': { useAuthStore: { getState: () => auth, subscribe: () => () => {} } },
  });
  useRoomStore.setState({ activeRoom: room, userRooms: [room], startMediaGeneration: async () => { dispatched = true; } });
  assert.equal(await useRoomStore.getState().submitTurn('A short scene', {}, room), true);
  assert.equal(syncRequested, true);
  assert.equal('current_block_index' in roomUpdate, false, 'local scene indices are not database columns');
  assert.equal(dispatched, true);
  assert.equal(useRoomStore.getState().isLoading, false);
});

test('a completed scene clears rendering while compatibility database writes remain suspended', { timeout: 1000 }, async () => {
  let syncRequested = false;
  const room = { id: roomId, movie_id: roomId, project_type: 'friend_scene', block_video_urls: [] };
  const turn = { turn_index: 1, scene_text: 'A short scene' };
  const auth = { user: { id: 'actor' }, session: { user: { id: 'actor' } } };
  const { useRoomStore } = load('src/stores/roomStore.ts', {
    zustand: require('zustand'),
    'react-native': { Alert: { alert: () => assert.fail('no error alert expected') } },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    '../services/supabase': {
      invokeOrchestrateMedia: async () => ({ success: true, blockVideoUrl: clip }),
      supabase: { from: () => ({ update: () => ({ eq: () => {
        syncRequested = true;
        return never();
      } }) }) },
    },
    '../services/videoFrame': {}, '../services/microSceneStory': {},
    '../utils/movieScenes': { movieSceneCount: () => 4 }, '../constants/limits': {},
    './authStore': { useAuthStore: { getState: () => auth, subscribe: () => () => {} } },
  });
  useRoomStore.setState({ activeRoom: room, userRooms: [room], turns: [turn] });
  await useRoomStore.getState().startMediaGeneration(roomId, 1, false, 1, room, [turn]);
  assert.equal(syncRequested, true);
  assert.equal(useRoomStore.getState().isGenerating, false);
  assert.equal(useRoomStore.getState().turns[0].clip_video_url, clip);
  assert.equal(useRoomStore.getState().activeRoom.block_video_urls[0], clip);
});
