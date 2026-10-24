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

for (const [mode, sceneIndex] of [1, 2, 3, 4].map(index => ['private', index]).concat(
  ['forged', 'missing', 'legacy-composite', 'cloud-original', 'invalid-path', 'ai-character', 'image-required'].map(mode => [mode, 4]),
  [['micro', 3], ['micro-ai', 2]],
)) test(({
  micro: 'legacy Micro-Scene uses the owner picture and locked intro setting without frame chaining',
  private: 'every scene uses the owner original picture and never a generated intro or prior frame',
  forged: 'rendering rejects another account’s private original picture',
  missing: 'rendering without a picture generates an AI character without shared references',
  'ai-character': 'explicit AI character mode ignores an older saved private picture',
  'micro-ai': 'Micro-Scene can render an AI character without a picture',
  'image-required': 'a missing selected image fails rather than silently switching to an AI character',
  'legacy-composite': 'rendering rejects old blended reference metadata',
  'cloud-original': 'legacy saved owner pictures are signed as originals without composition',
  'invalid-path': 'private picture metadata cannot contain a device file path',
}[mode]) + ` (Scene ${sceneIndex})`, async () => {
  const forged = mode === 'forged';
  const publicationChecks = [];
  const roomId = '30000000-0000-4000-8000-000000000003';
  const actorId = '10000000-0000-4000-8000-000000000001';
  const intro = 'https://media.example/intro.png';
  const original = 'The friend on the left says "Jom, kita pergi!"';
  const story = { project_type: ['micro', 'micro-ai'].includes(mode) ? 'micro_scene' : 'friend_scene', scene_clips: {}, intro_image_url: intro };
  const sourcePath = `${actorId}/${roomId}/40000000-0000-4000-8000-000000000004.jpg`;
  const privatePath = `${forged ? '20000000-0000-4000-8000-000000000002' : actorId}/${roomId}/50000000-0000-4000-8000-000000000005.jpg`;
  const signedOriginal = 'https://storage.example/private.jpg?token=owner-only';
  const targetPath = mode === 'cloud-original' ? sourcePath : privatePath;
  const textOnly = ['missing', 'ai-character', 'micro-ai'].includes(mode);
  let falEndpoint;
  let falRequest;
  let handler;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: actorId } } }) },
    storage: { from: () => ({ createSignedUrl: async (path) => { assert.equal(path, targetPath); return {data: {signedUrl: signedOriginal}}; } }) },
    rpc: async (name, args) => {
      if (name === 'get_hidden_crew_members') return { data: [], error: null };
      if (name === 'save_generated_movie_scene') story.scene_clips[String(args.p_scene_index)] = args.p_scene;
      if (name === 'get_image_publication_access') {
        publicationChecks.push(args.p_url);
        return {data: args.p_url === intro, error: null};
      }
      return { data: name === 'get_moderation_access_for_user' ? true : null, error: null };
    },
    from(table) {
      let update;
      const result = () => {
        if (table === 'personal_scene_pictures') {
          return {data: ['cloud-original', 'ai-character'].includes(mode) ? {storage_path: sourcePath} : null};
        }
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
        ? { scene: original, camera: 'Gentle push in', narration: 'One small invitation begins a lasting friendship.' }
        : { safe: true };
      return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }
    if (url.startsWith('https://queue.fal.run/')) {
      falEndpoint = url;
      falRequest = JSON.parse(init.body);
      return Response.json({ status_url: 'https://render.example/status', response_url: 'https://render.example/result' });
    }
    if (url.endsWith('/status')) return Response.json({ status: 'COMPLETED', response_url: 'https://render.example/result' });
    if (url.endsWith('/result')) return Response.json({ video: { url: 'https://render.example/video.mp4' } });
    if (url.endsWith('/video.mp4')) return new Response(new Uint8Array([1, 2, 3]));
    if (url === 'test-config') {
      assert.equal(JSON.parse(init.body).narration_text, 'One small invitation begins a lasting friendship.');
      return Response.json({ success: true, video_url: `https://media.example/scene_${sceneIndex}.mp4`,
        narration_model: 'gpt-realtime-2.1-mini', narration_voice: 'cedar' });
    }
    throw new Error(`Unexpected provider call ${url}`);
  };
  const narrator = evaluate('supabase/functions/_shared/sceneNarration.ts', { fetch: fakeFetch });
  const expansion = evaluate('supabase/functions/_shared/friendScenePrompt.ts', { fetch: fakeFetch, require: () => narrator });
  evaluate('supabase/functions/orchestrate-media/index.ts', {
    Request, Response, fetch: fakeFetch, setTimeout: (callback) => { callback(); },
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
    body: JSON.stringify({ roomId, movieId: roomId, turnIndex: sceneIndex,
      room: { project_type: 'micro_scene', scene_count: 3, movie_id: roomId, character_a_url: 'https://media.example/old_frame.png',
        character_b_url: 'https://unapproved.example/photo.jpg' },
      turns: [{ id: 'turn_four', turn_index: sceneIndex, user_id: actorId, scene_text: original,
        reference_image_urls: [intro], last_frame_url: 'https://media.example/prior-frame.jpg',
        generation_mode: mode === 'ai-character' ? 'text_to_video' : mode === 'image-required' ? 'image_to_video' : undefined,
        reference_picture_path: ['missing', 'cloud-original', 'legacy-composite', 'image-required', 'micro-ai', 'ai-character'].includes(mode) ? undefined
          : mode === 'invalid-path' ? 'file:///documents/person.jpg' : privatePath,
        reference_composition: mode === 'legacy-composite' ? { kind: 'person_composite' } : undefined }],
    }),
  }));
  const body = await response.json();
  if (['forged', 'image-required', 'invalid-path', 'legacy-composite'].includes(mode)) {
    assert.equal(response.status, 500);
    assert.match(body.error, mode === 'legacy-composite' ? /Combined intro references are no longer used/ : mode === 'image-required' ? /selected picture is unavailable/ : /own private picture/);
    assert.equal(falRequest, undefined);
    return;
  }
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(!publicationChecks.includes(signedOriginal), 'private signed URLs must not be looked up as public uploads');
  assert.equal(body.totalScenes, ['micro', 'micro-ai'].includes(mode) ? 3 : 4);
  assert.equal(falRequest.duration, 5);
  assert.equal(falRequest.image_url, textOnly ? undefined : signedOriginal);
  assert.ok(falEndpoint.endsWith(textOnly ? '/text-to-video' : '/image-to-video'));
  if (textOnly) {
    assert.equal(falRequest.aspect_ratio, '16:9');
    assert.match(falRequest.prompt, /AI-generated fictional character/);
    assert.ok(!falRequest.prompt.includes("supplied user's picture"));
  }
  assert.equal(story.scene_clips[String(sceneIndex)].generation_mode, textOnly ? 'text_to_video' : 'image_to_video');
  assert.equal(falRequest.prompt_expansion_mode, 'disabled');
  assert.ok(falRequest.prompt.includes(original));
  assert.equal(story.scene_clips[String(sceneIndex)].reference_composition, undefined);
  assert.ok(!JSON.stringify(story).includes('owner-only'));
  assert.ok(!JSON.stringify(story).includes(sourcePath));
  assert.equal(story.scene_clips[String(sceneIndex)].scene_text, original);
  assert.equal(story.scene_clips[String(sceneIndex)].narration_text, 'One small invitation begins a lasting friendship.');
  assert.equal(story.scene_clips[String(sceneIndex)].narration_model, 'gpt-realtime-2.1-mini');
  assert.equal(story.scene_clips[String(sceneIndex)].reference_image_urls.length, 0);
  assert.equal(story.scene_clips[String(sceneIndex)].reference_picture_path, undefined);
  assert.match(falRequest.prompt, /LOCKED BACKGROUND/);
  assert.match(falRequest.prompt, /change only the camera directive/);
  assert.equal(story.scene_clips[String(sceneIndex)].user_id, actorId);
  assert.ok(story.scene_clips[String(sceneIndex)].clip_video_url.includes(`scene_${sceneIndex}`));
  assert.equal(Object.keys(story.scene_clips).length, 1);
});
