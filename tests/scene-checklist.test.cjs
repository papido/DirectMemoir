const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(path, require = () => ({})) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require });
  return exports;
}
const movieScenes = load('src/utils/movieScenes.ts');
const { buildSceneChecklist } = load('src/utils/sceneChecklist.ts', () => movieScenes);
const roomId = '30000000-0000-4000-8000-000000000003';
const movieId = 'movie_1';
const clip = (scene, movie = movieId) => `https://media.example/rooms/${roomId}/movies/${movie}/scene_${scene}_100.mp4`;
const options = (sceneClips = {}) => ({
  roomId, movieId, sceneCount: 4, room: { id: roomId },
  story: { room_id: roomId, movie_id: movieId, scene_clips: sceneClips },
});
const finished = (input) => Array.from(buildSceneChecklist(input), (item) => item.isFinished);

test('only generated videos complete scenes, including when Scene 4 is generated first', () => {
  const input = options({ 4: { turn_index: 4, clip_video_url: clip(4) } });
  input.turns = Array.from({ length: 4 }, (_, i) => ({ turn_index: i + 1, scene_text: 'A saved prompt' }));
  input.story.scene_inputs = { 1: 'Prompt 1', 2: 'Prompt 2', 3: 'Prompt 3' };
  assert.deepEqual(finished(input), [false, false, false, true]);
});

test('another movie and a mismatched scene video cannot complete this checklist', () => {
  const input = options({ 1: { clip_video_url: clip(1, 'other_movie') }, 2: { clip_video_url: clip(4) } });
  input.turns = [{ turn_index: 3, clip_video_url: 'https://provider.example/previous-movie.mp4' }];
  input.room.block_video_urls = [clip(1, roomId)];
  assert.deepEqual(finished(input), [false, false, false, false]);
  input.story = { ...input.story, movie_id: 'other_movie', scene_clips: { 1: { clip_video_url: clip(1) } } };
  assert.deepEqual(finished(input), [false, false, false, false]);
});

test('clearing a saved video removes the checkmark despite stale primary turn and block URLs', () => {
  const input = { ...options(), movieId: roomId };
  input.story.movie_id = roomId;
  input.story.scene_clips = { 1: { clip_video_url: clip(1, roomId) } };
  input.turns = [{ turn_index: 1, clip_video_url: clip(1, roomId) }];
  input.room.block_video_urls = [clip(1, roomId)];
  assert.equal(finished(input)[0], true);
  input.story.scene_clips[1] = { clip_video_url: null };
  assert.equal(finished(input)[0], false);
});

test('reserved usernames come from this movie claim, rather than scene authors or other movie claims', () => {
  const input = options({ 1: { user_id: 'old-author', clip_video_url: clip(1) } });
  input.room.scene_claims = {
    [`${movieId}:1`]: { user_id: 'reserved-user', username: 'Saved name' },
    'other_movie:2': { user_id: 'other-user', username: 'Wrong movie' },
    [`${movieId}:3`]: { user_id: 'me', username: 'Old name' },
    [`${movieId}:4`]: { user_id: 'departed-user', username: 'Saved director' },
  };
  input.members = [{ user_id: 'reserved-user', profile: { username: 'Current reserved name' } }];
  input.currentUser = { id: 'me', username: 'My current name' };
  const result = buildSceneChecklist(input);
  assert.equal(result[0].reservedUserId, 'reserved-user');
  assert.equal(result[0].reservedUsername, 'Current reserved name');
  assert.equal(result[1].reservedUsername, 'Unreserved');
  assert.equal(result[2].reservedUsername, 'My current name');
  assert.equal(result[3].reservedUsername, 'Saved director');
});

test('legacy primary videos and unexpired primary claims remain supported', () => {
  const input = { ...options(), movieId: roomId, story: null, now: 1000 };
  input.turns = [{ turn_index: 1, clip_video_url: 'https://provider.example/video.mp4' }, { turn_index: 2, scene_text: 'Prompt only' }];
  input.room.active_claim_scene_index = 2;
  input.room.active_claim_user_id = 'director';
  input.room.active_claim_username = 'Legacy director';
  input.room.active_claim_expires_at = new Date(2000).toISOString();
  assert.deepEqual(finished(input), [true, false, false, false]);
  assert.equal(buildSceneChecklist(input)[1].reservedUsername, 'Legacy director');
  input.now = 3000;
  assert.equal(buildSceneChecklist(input)[1].reservedUsername, 'Unreserved');
  input.room.video_expired = true;
  assert.equal(finished(input)[0], false);
});
