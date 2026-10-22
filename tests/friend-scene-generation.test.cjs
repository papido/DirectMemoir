const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function evaluate(path, context) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, ...context });
  return exports;
}

for (const mode of ['ready', 'timeout', 'narration-error']) test(mode === 'ready'
  ? 'rendering Scene 4 detects a ready clip promptly with the saved friend format and photo'
  : mode === 'timeout' ? 'faster completion checks retain the full provider timeout without resubmitting'
  : 'a failed narration cannot publish or silently replace the scene with raw provider audio', async () => {
  const roomId = '30000000-0000-4000-8000-000000000003';
  const actorId = '10000000-0000-4000-8000-000000000001';
  const intro = 'https://media.example/intro.png';
  const original = 'The friend on the left says "Jom, kita pergi!"';
  const narration = 'One small invitation begins a lasting friendship.';
  const story = { project_type: 'friend_scene', scene_clips: {}, intro_image_url: intro, seed_text: 'Four friends in a cafe.' };
  const picture = 'https://private.example/person.jpg';
  const privatePath = `${actorId}/${roomId}/40000000-0000-4000-8000-000000000004.jpg`;
  let falRequest;
  let clock = 0;
  let submissions = 0;
  let handler;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: actorId } } }) },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: picture } }) }) },
    rpc: async (name, args) => {
      if (name === 'get_hidden_crew_members') return { data: [], error: null };
      if (name === 'save_generated_movie_scene') story.scene_clips[String(args.p_scene_index)] = args.p_scene;
      return { data: ['get_moderation_access_for_user', 'get_image_publication_access'].includes(name) ? true : null, error: null };
    },
    from(table) {
      let update;
      const result = () => {
        if (table === 'micro_scene_stories') {
          if (update) Object.assign(story, update);
          return { data: story };
        }
        if (table === 'story_rooms') return { data: { id: roomId, created_by: actorId, project_type: 'micro_scene' } };
        return { data: [] };
      };
      const query = {
        select: () => query, eq: () => query, order: () => query,
        update: (value) => { update = value; return query; },
        maybeSingle: async () => result(),
        then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
      };
      return query;
    },
  };
  const fakeFetch = async (url, init) => {
    if (url.endsWith('/moderations')) return Response.json({ results: [{ flagged: false }] });
    if (url.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body);
      const content = body.response_format.type === 'json_schema'
        ? { scene: original, camera: 'Gentle push in', narration }
        : { safe: true };
      return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }
    if (url.startsWith('https://queue.fal.run/')) {
      submissions++;
      falRequest = JSON.parse(init.body);
      return Response.json({ status_url: 'https://render.example/status', response_url: 'https://render.example/result' });
    }
    if (url.endsWith('/status')) return Response.json({
      status: mode === 'timeout' || clock < 1200 ? 'IN_PROGRESS' : 'COMPLETED',
      response_url: 'https://render.example/result',
    });
    if (url.endsWith('/result')) return Response.json({ video: { url: 'https://render.example/video.mp4' } });
    if (url.endsWith('/video.mp4')) return new Response(new Uint8Array([1, 2, 3]));
    if (url === 'test-config') {
      const body = JSON.parse(init.body);
      assert.equal(body.narration_text, narration);
      assert.equal(body.openai_api_key, 'test-config');
      if (mode === 'narration-error') return Response.json({ success: false, error: 'Narration unavailable' });
      return Response.json({ success: true, video_url: 'https://media.example/scene_4.mp4',
        narration_model: 'gpt-realtime-2.1-mini', narration_voice: 'cedar' });
    }
    throw new Error(`Unexpected provider call ${url}`);
  };
  const narrator = evaluate('supabase/functions/_shared/sceneNarration.ts', { fetch: fakeFetch });
  const expansion = evaluate('supabase/functions/_shared/friendScenePrompt.ts', { fetch: fakeFetch, require: () => narrator });
  evaluate('supabase/functions/orchestrate-media/index.ts', {
    Request, Response, fetch: fakeFetch,
    Date: class extends Date { static now() { return clock; } },
    setTimeout: (callback, delay) => { clock += delay; callback(); },
    console: { log() {}, warn() {}, error() {} },
    Deno: { env: { get: () => 'test-config' }, serve: (fn) => { handler = fn; } },
    require: (path) => {
      if (path.includes('friendScenePrompt')) return expansion;
      if (path.includes('sceneNarration')) return narrator;
      if (path.includes('movieAnalysis')) return { MOVIE_SCENE_KEYS: ['scene_1_act1', 'scene_2_act2', 'scene_3_act2', 'scene_4_act3'] };
      if (path.includes('generationGuard')) return { handleMeteredGeneration: (req, _, generate) => generate(req) };
      if (path.includes('r2Storage')) return { uploadToR2: async ({ key }) => `https://media.example/${key}`, isR2PublicUrl: (url) => url.startsWith('https://media.example/') };
      if (path.includes('obscenity')) return {
        RegExpMatcher: class { hasMatch() { return false; } }, englishDataset: { build: () => ({}) }, englishRecommendedTransformers: {},
      };
      return { createClient: () => db };
    },
  });
  const response = await handler(new Request('https://edge.example/render', {
    method: 'POST', headers: { Authorization: 'Bearer test-session' },
    body: JSON.stringify({ roomId, movieId: roomId, turnIndex: 4,
      room: { project_type: 'micro_scene', scene_count: 3, movie_id: roomId, character_a_url: 'https://media.example/old_frame.png' },
      turns: [{ id: 'turn_four', turn_index: 4, user_id: actorId, scene_text: original, reference_picture_path: privatePath }],
    }),
  }));
  const body = await response.json();
  assert.equal(submissions, 1, 'status checks must never submit another charged render');
  if (mode === 'timeout') {
    assert.equal(response.status, 500);
    assert.match(body.error, /produced no video URL/);
    assert.equal(clock, 125000, 'polling more often must not cut the provider processing window short');
    assert.equal(story.scene_clips['4'], undefined);
    return;
  }
  if (mode === 'narration-error') {
    assert.equal(response.status, 500);
    assert.match(body.error, /Narration unavailable/);
    assert.equal(story.scene_clips['4'], undefined);
    return;
  }
  assert.ok(clock <= 2000, 'a clip ready at 1.2 seconds should be detected by 2 seconds');
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.totalScenes, 4);
  assert.equal(falRequest.duration, 5);
  assert.equal(falRequest.image_url, picture);
  assert.equal(falRequest.prompt_expansion_mode, 'disabled');
  assert.ok(falRequest.prompt.includes(original));
  assert.ok(!falRequest.prompt.includes(narration), 'voiceover belongs to the voice model, not the video prompt');
  assert.doesNotMatch(falRequest.prompt, /no dialogue|no vocals|no narration/i);
  assert.match(falRequest.prompt, /LOCKED BACKGROUND/);
  assert.match(falRequest.prompt, /change only the camera directive/);
  assert.equal(story.scene_clips['4'].scene_text, original);
  assert.equal(story.scene_clips['4'].narration_text, narration);
  assert.equal(story.scene_clips['4'].narration_model, 'gpt-realtime-2.1-mini');
  assert.equal(story.scene_clips['4'].narration_voice, 'cedar');
  assert.ok(!JSON.stringify(story).includes('test-config'), 'provider keys must not be saved with scene data');
  assert.equal(story.scene_clips['4'].reference_image_urls.length, 0);
  assert.equal(story.scene_clips['4'].reference_picture_path, undefined);
  assert.equal(story.scene_clips['4'].user_id, actorId);
  assert.match(story.scene_clips['4'].clip_video_url, /scene_4/);
  assert.equal(story.scene_clips['1'], undefined);
});
