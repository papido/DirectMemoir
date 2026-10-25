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
  assert.match(worker, /setsar=1,setdar=16\/9/);
  assert.match(worker, /"-r", "25"/);
  assert.match(worker, /"-metadata:s:v:0", "rotate=0"/);
});

test("final stitching preserves every source scene clip duration", () => {
  assert.match(worker, /stitched_duration = clip_duration/);
  assert.doesNotMatch(worker, /FINAL_STITCH_SCENE_HEAD_TRIM_SECONDS/);
  assert.doesNotMatch(worker, /trim=start=/);
  assert.doesNotMatch(worker, /concat_cmd\.extend\(\[\"-t\"/);
});

test("Friend-Scene stitches one to four complete scene clips between two 2s cards without branding", () => {
  const result = spawnSync('python3', ['tests/media-worker-flow.py'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
