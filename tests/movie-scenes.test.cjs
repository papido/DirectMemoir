const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const exportsObject = {};
vm.runInNewContext(
  ts.transpileModule(fs.readFileSync('src/utils/movieScenes.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  { exports: exportsObject },
);

test('movie deletion and new movie creation unlock after Scene 1 renders, without a final cut', () => {
  const roomId = '30000000-0000-4000-8000-000000000003';
  const id = 'movie_current';
  const scene1 = `https://media.example/rooms/${roomId}/movies/${id}/scene_1_100.mp4`;
  const scene4 = `https://media.example/rooms/${roomId}/movies/${id}/scene_4_100.mp4`;
  const ready = exportsObject.hasRenderedMovieScene;
  assert.equal(ready({ id }, roomId), false);
  assert.equal(ready({ id, turns: [{ turn_index: 1, clip_video_url: null }] }, roomId), false);
  assert.equal(ready({ id, turns: [{ turn_index: 4, clip_video_url: scene4 }] }, roomId), false);
  assert.equal(ready({ id, turns: [{ turn_index: 1, clip_video_url: scene1 }] }, roomId), true);
  assert.equal(ready({ id, story: { scene_clips: { '1': { turn_index: 1, clip_video_url: scene1 } } } }, roomId), true);
  assert.equal(ready({ id, block_video_urls: [scene1, '', '', ''] }, roomId), true);
  assert.equal(ready({ id, block_video_urls: [scene4] }, roomId), false);
  assert.equal(ready({ id: 'movie_other', turns: [{ turn_index: 1, clip_video_url: scene1 }] }, roomId), false);
});

test('a new movie scene cannot replace an older movie scene with the same number', () => {
  const roomId = '30000000-0000-4000-8000-000000000003';
  const pastMovie = 'movie_past';
  const currentMovie = 'movie_current';
  const pastClip = `https://media.example/rooms/${roomId}/movies/${pastMovie}/scene_1_100.mp4`;
  const pastScene2 = `https://media.example/rooms/${roomId}/movies/${pastMovie}/scene_2_101.mp4`;
  const currentClip = `https://media.example/rooms/${roomId}/movies/${currentMovie}/scene_1_200.mp4`;

  assert.equal(exportsObject.movieClipUrl(pastClip, roomId, pastMovie), pastClip);
  assert.equal(exportsObject.movieClipUrl(currentClip, roomId, pastMovie), null);
  assert.equal(exportsObject.movieClipUrl(currentClip, roomId, currentMovie), currentClip);
  assert.deepEqual(
    Array.from(exportsObject.mergeMovieSceneBlocks([pastClip, pastScene2], [, pastScene2])),
    [pastClip, pastScene2],
  );
  assert.equal(
    exportsObject.recoverMovieSceneClip(
      { clip_video_url: null, shot_1_video_url: pastClip },
      roomId,
      pastMovie,
      1,
    ),
    pastClip,
  );
  assert.equal(
    exportsObject.recoverMovieSceneClip(
      { shot_1_video_url: currentClip },
      roomId,
      pastMovie,
      1,
    ),
    null,
  );
  assert.equal(
    exportsObject.recoverMovieSceneClip(
      { shot_1_video_url: pastClip },
      roomId,
      pastMovie,
      2,
    ),
    null,
  );
});
