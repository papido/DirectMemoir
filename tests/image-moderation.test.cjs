const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load() {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync('supabase/functions/_shared/imageModeration.ts','utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { exports, fetch, AbortSignal });
  return exports.moderateImage;
}
const safe = { flagged: false, categories: { sexual: false, violence: false }, category_scores: { sexual: 0.01 } };
const response = (result) => new Response(JSON.stringify({results:[result]}));
test('photo moderation checks image bytes and only accepts a valid safe result', async () => {
  const moderate = load();
  let body;
  await moderate('/9j/','server-key',async (url,options) => {
    assert.equal(url,'https://api.openai.com/v1/moderations');
    body=JSON.parse(options.body); return response(safe);
  });
  assert.equal(body.model,'omni-moderation-latest');
  assert.equal(body.input[0].image_url.url,'data:image/jpeg;base64,/9j/');
});
test('flagged photos, sexual scores, outages, malformed responses and missing keys fail closed', async () => {
  const moderate=load();
  await assert.rejects(moderate('image',''),/unavailable/);
  await assert.rejects(moderate('image','key',async()=>new Response('',{status:503})),/unavailable/);
  await assert.rejects(moderate('image','key',async()=>response({})),/unavailable/);
  await assert.rejects(moderate('image','key',async()=>response({...safe,flagged:true})),/inappropriate/);
  await assert.rejects(moderate('image','key',async()=>response({...safe,categories:{...safe.categories,violence:true}})),/inappropriate/);
  await assert.rejects(moderate('image','key',async()=>response({...safe,category_scores:{sexual:0.2}})),/inappropriate/);
  await assert.rejects(moderate('image','key',async()=>{throw new Error('timeout')}),/timeout/);
});
