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

test("four Micro-Scene clips and both carousel cards fit the extended master cut", () => {
  assert.match(worker, /scene_duration = 14\.8 \+ max\(0, len\(video_clip_urls\) - 2\) \* 8\.2/);
  assert.match(worker, /card_duration = 4\.0 if intro_image_url and outro_image_url else 0\.0/);
  assert.match(worker, /scene_duration \+ card_duration/);
});

test("Friend-Scene stitches four complete 10s scenes between two 2s cards in order", () => {
  const result = spawnSync('python3', ['tests/media-worker-flow.py'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
