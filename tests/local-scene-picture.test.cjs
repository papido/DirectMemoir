const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
  const metadata = new Map();
  const files = new Set(['file:///picker/photo.heic']);
  const copies = [];
  let failSave = false;
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/localScenePicture.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require(name) {
    if (name.includes('async-storage')) return {
      getItem: async key => metadata.get(key) || null,
      setItem: async (key, value) => { if (failSave) throw new Error('Storage full'); metadata.set(key, value); },
      removeItem: async key => { metadata.delete(key); },
    };
    assert.equal(name, 'expo-file-system/legacy', 'picture selection must not depend on a network service');
    return {
      documentDirectory: 'file:///documents/', makeDirectoryAsync: async () => {},
      getInfoAsync: async uri => ({ exists: files.has(uri) }),
      copyAsync: async ({ from, to }) => { assert.ok(files.has(from)); copies.push([from, to]); files.add(to); },
      deleteAsync: async uri => { files.delete(uri); },
    };
  } });
  return { ...exports, metadata, files, copies, failNextSave: () => { failSave = true; } };
}

test('a picked picture stays on-device and survives the picker cache being removed', async () => {
  const f = fixture();
  const picture = await f.saveLocalScenePicture('alice', 'room', 'movie', 'file:///picker/photo.heic');
  assert.match(picture.imageUrl, /^file:\/\/\/documents\/visual-references\/alice\/room\/movie\//);
  assert.match(picture.referenceId, /^local_picture:/);
  f.files.delete('file:///picker/photo.heic');
  assert.equal((await f.loadLocalScenePicture('alice', 'room', 'movie')).imageUrl, picture.imageUrl);
  assert.equal(f.copies.length, 1);
});

test('local pictures remain separate for each account, room and movie', async () => {
  const f = fixture();
  await f.saveLocalScenePicture('alice', 'room', 'movie', 'file:///picker/photo.heic');
  for (const scope of [['bob', 'room', 'movie'], ['alice', 'other', 'movie'], ['alice', 'room', 'other']]) {
    assert.equal(await f.loadLocalScenePicture(...scope), null);
  }
  await assert.rejects(f.saveLocalScenePicture('../alice', 'room', 'movie', 'file:///picker/photo.heic'));
});

test('replacement and removal clean up only the saved local copy', async () => {
  const f = fixture();
  const first = await f.saveLocalScenePicture('alice', 'room', 'movie', 'file:///picker/photo.heic');
  const second = await f.saveLocalScenePicture('alice', 'room', 'movie', 'file:///picker/photo.heic');
  assert.equal(f.files.has(first.imageUrl), false);
  await f.removeLocalScenePicture('alice', 'room', 'movie');
  assert.equal(f.files.has(second.imageUrl), false);
  assert.equal(f.files.has('file:///picker/photo.heic'), true);
  assert.equal(await f.loadLocalScenePicture('alice', 'room', 'movie'), null);
});

test('a failed replacement preserves the previous picture and removes the uncommitted copy', async () => {
  const f = fixture();
  const first = await f.saveLocalScenePicture('alice', 'room', 'movie', 'file:///picker/photo.heic');
  f.failNextSave();
  await assert.rejects(f.saveLocalScenePicture('alice', 'room', 'movie', 'file:///picker/photo.heic'), /Storage full/);
  assert.equal((await f.loadLocalScenePicture('alice', 'room', 'movie')).imageUrl, first.imageUrl);
  assert.equal(f.files.size, 2);
});
