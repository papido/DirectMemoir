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

for (const mode of ['private', 'forged', 'unapproved-public', 'local', 'local-forged', 'invalid-local']) test({
  private: 'rendering signs only the owner’s composite and saves no private URLs in shared scene data',
  forged: 'rendering rejects another account’s private reference',
  'unapproved-public': 'private references do not bypass moderation for unapproved public images',
  local: 'a local original renders through its moderated private composite without a saved cloud original',
  'local-forged': 'a local original cannot authorize another account’s uploaded composite',
  'invalid-local': 'local reference metadata cannot contain a device file path',
}[mode], async () => {
  const forged = mode === 'forged' || mode === 'local-forged';
  const local = ['local', 'local-forged', 'invalid-local'].includes(mode);
  const unapprovedPublic = mode === 'unapproved-public';
  const publicationChecks = [];
  const roomId = '30000000-0000-4000-8000-000000000003';
  const actorId = '10000000-0000-4000-8000-000000000001';
  const intro = 'https://media.example/intro.png';
  const original = 'The friend on the left says "Jom, kita pergi!"';
  const story = { project_type: 'friend_scene', scene_clips: {}, intro_image_url: intro };
  const sourcePath = `${actorId}/${roomId}/40000000-0000-4000-8000-000000000004.jpg`;
  const privatePath = `${forged ? '20000000-0000-4000-8000-000000000002' : actorId}/${roomId}/50000000-0000-4000-8000-000000000005.jpg`;
  const signedComposite = 'https://storage.example/private.jpg?token=owner-only';
  let falRequest;
  let handler;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: actorId } } }) },
    storage: { from: () => ({ createSignedUrl: async (path) => { assert.equal(path, privatePath); return {data: {signedUrl: signedComposite}}; } }) },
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
          assert.equal(local, false, 'local-source renders must not require a cloud original');
          return {data: {storage_path: sourcePath}};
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
        ? { camera: 'Gentle push in', lighting: 'Match the photo', ambience: 'Soft breeze' }
        : { safe: true };
      return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }
    if (url.startsWith('https://queue.fal.run/')) {
      falRequest = JSON.parse(init.body);
      return Response.json({ status_url: 'https://render.example/status', response_url: 'https://render.example/result' });
    }
    if (url.endsWith('/status')) return Response.json({ status: 'COMPLETED', response_url: 'https://render.example/result' });
    if (url.endsWith('/result')) return Response.json({ video: { url: 'https://render.example/video.mp4' } });
    if (url.endsWith('/video.mp4')) return new Response(new Uint8Array([1, 2, 3]));
    throw new Error(`Unexpected provider call ${url}`);
  };
  const expansion = evaluate('supabase/functions/_shared/friendScenePrompt.ts', { fetch: fakeFetch });
  evaluate('supabase/functions/orchestrate-media/index.ts', {
    Request, Response, fetch: fakeFetch, setTimeout: (callback) => { callback(); },
    console: { log() {}, warn() {}, error() {} },
    Deno: { env: { get: () => 'test-config' }, serve: (fn) => { handler = fn; } },
    require: (path) => {
      if (path.includes('friendScenePrompt')) return { expandFriendScenePrompt: async () => original };
      if (path.includes('movieAnalysis')) return { MOVIE_SCENE_KEYS: ['scene_1_act1', 'scene_2_act2', 'scene_3_act2', 'scene_4_act3'] };
      if (path.includes('generationGuard')) return { handleMeteredGeneration: (req, _, generate) => generate(req) };
      if (path.includes('r2Storage')) return { uploadToR2: async ({ key }) => `https://media.example/${key}` };
      if (path.includes('obscenity')) return {
        RegExpMatcher: class { hasMatch() { return false; } }, englishDataset: { build: () => ({}) }, englishRecommendedTransformers: {},
      };
      return { createClient: () => db };
    },
  });
  const response = await handler(new Request('https://edge.example/render', {
    method: 'POST', headers: { Authorization: 'Bearer test-session' },
    body: JSON.stringify({ roomId, movieId: roomId, turnIndex: 4,
      room: { project_type: 'micro_scene', scene_count: 3, movie_id: roomId, character_a_url: 'https://media.example/old_frame.png',
        character_b_url: unapprovedPublic ? 'https://unapproved.example/photo.jpg' : null },
      turns: [{ id: 'turn_four', turn_index: 4, user_id: actorId, scene_text: original,
        reference_image_urls: [intro], reference_composition: {kind: 'person_composite', intro_image_url: intro,
          person_image_url: local ? (mode === 'invalid-local' ? 'file:///documents/private-photo.heic'
            : 'local_picture:40000000-0000-4000-8000-000000000004') : sourcePath,
          reference_path: privatePath, pipeline_version: local ? 2 : 1, instance_id: 1} }],
    }),
  }));
  const body = await response.json();
  if (mode === 'invalid-local') {
    assert.equal(response.status, 500);
    assert.match(body.error, /combined reference is outdated/);
    assert.equal(falRequest, undefined);
    return;
  }
  if (forged) { assert.equal(response.status, 500); assert.match(body.error, /own private picture/); assert.equal(falRequest, undefined); return; }
  if (unapprovedPublic) {
    assert.equal(response.status, 500);
    assert.match(body.error, /Photo safety check required/);
    assert.equal(falRequest, undefined);
    assert.deepEqual(publicationChecks, ['https://unapproved.example/photo.jpg']);
    return;
  }
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(!publicationChecks.includes(signedComposite), 'private signed URLs must not be looked up as public uploads');
  assert.equal(body.totalScenes, 4);
  assert.equal(falRequest.duration, 5);
  assert.equal(falRequest.image_url, signedComposite);
  assert.equal(falRequest.prompt_expansion_mode, 'disabled');
  assert.ok(falRequest.prompt.includes(original));
  assert.equal(story.scene_clips['4'].reference_composition, undefined);
  assert.ok(!JSON.stringify(story).includes('owner-only'));
  assert.ok(!JSON.stringify(story).includes(sourcePath));
  assert.equal(story.scene_clips['4'].scene_text, original);
  assert.equal(story.scene_clips['4'].reference_image_urls[0], intro);
  assert.equal(story.scene_clips['4'].user_id, actorId);
  assert.match(story.scene_clips['4'].clip_video_url, /scene_4/);
  assert.equal(story.scene_clips['1'], undefined);
});
