const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { spawnSync } = require('node:child_process');

const narration = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/_shared/sceneNarration.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: narration, fetch });

test('narration uses the submitted scene and rejects scripts that cannot fit five seconds', async () => {
  const prompt = 'Sam opens a letter and smiles.';
  const line = 'A simple letter brings an unexpected moment of joy.';
  let request;
  assert.equal(await narration.generateSceneNarration('test-key', prompt, async (_url, init) => {
    request = JSON.parse(init.body);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ narration: line }) } }] });
  }), line);
  assert.ok(request.messages.at(-1).content.includes(prompt));
  assert.match(request.messages[0].content, /five-second/);
  assert.equal(narration.validateSceneNarration(' A simple  letter brings joy. '), 'A simple letter brings joy.');
  for (const invalid of [null, '', ' ', 'a'.repeat(101), 'one two three four five six seven eight nine ten eleven']) {
    assert.throws(() => narration.validateSceneNarration(invalid));
  }
  await assert.rejects(narration.generateSceneNarration('key', prompt, async () => new Response('', { status: 503 })), /narration writing failed/);
});

test('stitches preserve narration only for the exact saved scene clip in the requested order', () => {
  const saved = {
    1: { clip_video_url: 'scene1', narration_text: 'An ordinary day becomes a memorable adventure.', narration_model: 'gpt-realtime-2.1-mini' },
    2: { clip_video_url: 'scene2', narration_text: 'Client metadata alone cannot authorize model audio.' },
    4: { clip_video_url: 'scene4', narration_text: 'A shared smile marks the beginning of friendship.', narration_model: 'gpt-realtime-2.1-mini' },
  };
  assert.deepEqual(Array.from(narration.sceneAudioFlags(['scene4', 'old-scene1', 'scene2', 'scene1'], saved)), [true, false, false, true]);
  assert.deepEqual(Array.from(narration.sceneAudioFlags(['scene1'], null)), [false]);
});

test('Realtime narration completes, validates the transcript, closes the socket, and survives media preparation', () => {
  const result = spawnSync('python3', ['tests/scene_narration_worker_test.py'], { encoding: 'utf8', env: process.env });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
