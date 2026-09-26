const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const worker = fs.readFileSync(
  "serverless-gpu/ffmpeg_pipeline_worker.py",
  "utf8",
);

test("stitch worker normalizes display geometry and strips rotation metadata", () => {
  assert.match(worker, /pad=1280:720/);
  assert.match(worker, /setsar=1,setdar=16\/9,fps=25/);
  assert.match(worker, /"-metadata:s:v:0", "rotate=0"/);
});

test("final stitches always receive a visible DirectMemoir watermark", () => {
  assert.match(worker, /fonts-dejavu-core/);
  assert.match(worker, /text='Made by DirectMemoir'/);
  assert.match(worker, /if export_only\s+else True/);
});
