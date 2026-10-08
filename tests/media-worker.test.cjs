const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const worker = fs.readFileSync(
  "serverless-gpu/ffmpeg_pipeline_worker.py",
  "utf8",
);

test("stitch worker normalizes 480p widescreen geometry and strips rotation metadata", () => {
  assert.match(worker, /pad=854:480/);
  assert.match(worker, /scale=854:480/);
  assert.match(worker, /setsar=1,setdar=16\/9,fps=25/);
  assert.match(worker, /"-metadata:s:v:0", "rotate=0"/);
});

test("final stitches always receive a visible DirectMemoir watermark", () => {
  assert.match(worker, /fonts-dejavu-core/);
  assert.match(worker, /text='Made by DirectMemoir'/);
  assert.match(worker, /if export_only\s+else True/);
});

test("final stitching preserves every source scene clip duration", () => {
  assert.match(worker, /Normalize geometry and encoding while preserving each complete/);
  assert.doesNotMatch(worker, /scene_duration =/);
  assert.doesNotMatch(worker, /concat_cmd\.extend\(\[\"-t\"/);
});

test("Friend-Scene stitches complete scene clips between two 2s cards in order", () => {
  const result = spawnSync('python3', ['tests/media-worker-flow.py'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
