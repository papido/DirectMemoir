const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const now = Date.parse('2026-10-11T00:00:00Z');
const key = (name) => `rooms/room/movies/movie/${name}`;
const url = (name) => `https://media.example/${key(name)}`;
const oldDate = new Date(now - 7 * 86400000);
const freshDate = new Date(now - 86400000);

function fixture(rows, listed, extra = [], failDelete = false) {
  const objects = new Map([...listed, ...extra].map(item => [item.Key, item]));
  const deleted = [];
  const updates = [];
  const commands = {};
  for (const name of ['ListObjectsV2Command', 'DeleteObjectsCommand', 'HeadObjectCommand']) {
    commands[name] = class { constructor(input) { this.input = input; this.kind = name; } };
  }
  const r2 = { async send(command) {
    if (command.kind === 'ListObjectsV2Command') return { Contents: listed };
    if (command.kind === 'HeadObjectCommand') {
      if (objects.has(command.input.Key)) return objects.get(command.input.Key);
      throw Object.assign(new Error('Missing'), { name: 'NotFound' });
    }
    if (failDelete) return { Errors: [{ Code: 'AccessDenied' }] };
    for (const item of command.input.Delete.Objects) { deleted.push(item.Key); objects.delete(item.Key); }
    return {};
  } };
  const supabase = { from() {
    const filters = {};
    let payload;
    return {
      select() { return this; }, order() { return this; },
      async range() { return { data: rows, error: null }; },
      update(value) { payload = value; return this; },
      eq(field, value) { filters[field] = value; return this; },
      then(resolve) { updates.push({ payload, filters }); resolve({ error: null }); },
    };
  } };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/_shared/storyImageRetention.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Date, URL, require(name) {
    if (name.includes('client-s3')) return commands;
    return { getR2Client: () => r2, getR2BucketName: () => 'media' };
  } });
  return { ...exports, supabase, deleted, updates };
}

test('seven-day image cleanup removes expired stills and retakes, keeps fresh images and movies', async () => {
  const rows = [{ room_id: 'room', movie_id: 'movie', intro_image_url: url('intro_old.png'), outro_image_url: url('outro_new.png') }];
  const f = fixture(rows, [
    { Key: key('intro_old.png'), LastModified: oldDate },
    { Key: key('intro_unused.png'), LastModified: oldDate },
    { Key: key('outro_new.png'), LastModified: freshDate },
    { Key: key('master_film_1.mp4'), LastModified: oldDate },
    { Key: key('scene_1_1.mp4'), LastModified: oldDate },
  ]);
  assert.equal(await f.cleanupStoryImages(f.supabase, now), 2);
  assert.deepEqual(f.deleted, [key('intro_old.png'), key('intro_unused.png')]);
  assert.equal(f.updates.length, 1);
  assert.equal(f.updates[0].payload.intro_image_url, null);
  assert.equal(f.updates[0].filters.intro_image_url, rows[0].intro_image_url);
});

test('a retake uploaded after the listing snapshot keeps its new URL', async () => {
  const rows = [{ room_id: 'room', movie_id: 'movie', intro_image_url: url('intro_new.png') }];
  const f = fixture(rows, [], [{ Key: key('intro_new.png'), LastModified: freshDate }]);
  assert.equal(await f.cleanupStoryImages(f.supabase, now), 0);
  assert.equal(f.updates.length, 0);
});

test('a missing file is cleared on retry and deletion failures keep metadata intact', async () => {
  const rows = [{ room_id: 'room', movie_id: 'movie', outro_image_url: url('outro_old.png') }];
  const missing = fixture(rows, []);
  await missing.cleanupStoryImages(missing.supabase, now);
  assert.equal(missing.updates.length, 1);
  const failed = fixture(rows, [{ Key: key('outro_old.png'), LastModified: oldDate }], [], true);
  await assert.rejects(failed.cleanupStoryImages(failed.supabase, now), /Could not delete/);
  assert.equal(failed.updates.length, 0);
});
