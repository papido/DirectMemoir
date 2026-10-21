const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(people) {
  const events = [];
  const downloads = [];
  let finishCompose;
  const composeResult = new Promise(resolve => { finishCompose = resolve; });
  const exports = {};
  const dependencies = {
    'react-native': { Platform: { OS: 'ios' } },
    'expo-file-system/legacy': {
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync: async () => {},
      deleteAsync: async () => {},
      getInfoAsync: async () => ({ exists: true }),
      createDownloadResumable: (url, uri) => { downloads.push(url); return {
        downloadAsync: async () => ({ status: 200, uri }),
        cancelAsync: async () => {},
      }; },
    },
    '../../modules/scene-reference-composer': { __esModule: true, default: {
      getCapabilities: async () => ({ supported: true }),
      extractPeople: async () => people,
      compose: async () => { events.push('compose'); return composeResult; },
    } },
    './supabase': { supabase: {} },
    './r2Upload': { uploadPrivateSceneReference: async () => {
      events.push('upload');
      return { imageUrl: 'https://private.example/composite', referenceId: 'private-reference' };
    } },
  };
  vm.runInNewContext(ts.transpileModule(
    fs.readFileSync('src/services/sceneReferenceComposer.ts', 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText, { exports, console, setTimeout, clearTimeout,
    require(name) { assert.ok(name in dependencies, name); return dependencies[name]; },
  });
  const options = {
    roomId: 'room', scope: 'actor:room:movie:1',
    introImageUrl: 'https://media.example/intro', personImageUrl: 'https://private.example/person',
    personReferenceId: 'person-reference', signal: new AbortController().signal,
    selectPerson: async () => people[1]?.id ?? people[0]?.id,
    onPersonSelected: () => events.push('redirect'), onStage() {}, onPreview() {},
  };
  return { ...exports, events, options, downloads,
    finishCompose: () => finishCompose({ uri: 'file:///composite', width: 1024, height: 576 }) };
}

test('character selection redirects before blending or upload finishes and preparation continues', async () => {
  const f = fixture([{ id: 1, uri: 'file:///one' }, { id: 2, uri: 'file:///two' }]);
  const pending = f.prepareSceneReference(f.options);
  await new Promise(setImmediate);
  assert.deepEqual(f.events, ['redirect', 'compose']);
  f.finishCompose();
  const result = await pending;
  assert.equal(result.composition.instance_id, 2);
  assert.deepEqual(f.events, ['redirect', 'compose', 'upload']);
});

test('a single detected character and a cached reference also trigger the redirect', async () => {
  const f = fixture([{ id: 1, uri: 'file:///one' }]);
  f.options.selectPerson = () => assert.fail('one detected character needs no selection modal');
  f.finishCompose();
  await f.prepareSceneReference(f.options);
  await f.prepareSceneReference(f.options);
  assert.deepEqual(f.events, ['redirect', 'compose', 'upload', 'redirect']);
});

test('cancelling character selection keeps the user on Direct Scene', async () => {
  const f = fixture([{ id: 1, uri: 'file:///one' }, { id: 2, uri: 'file:///two' }]);
  f.options.selectPerson = async () => null;
  await assert.rejects(f.prepareSceneReference(f.options), error => error.code === 'CANCELLED');
  assert.deepEqual(f.events, []);
});

test('a local original is extracted directly and only the generated background is downloaded', async () => {
  const f = fixture([{ id: 1, uri: 'file:///one' }]);
  f.options.personImageUrl = 'file:///documents/original.heic';
  f.options.personReferenceId = 'local_picture:40000000-0000-4000-8000-000000000004';
  f.finishCompose();
  const result = await f.prepareSceneReference(f.options);
  assert.deepEqual(f.downloads, ['https://media.example/intro']);
  assert.equal(result.composition.pipeline_version, 2);
  assert.equal(result.composition.person_image_url, f.options.personReferenceId);
  assert.equal(JSON.stringify(result.composition).includes('file:///'), false);
  assert.deepEqual(f.events, ['redirect', 'compose', 'upload']);
});
