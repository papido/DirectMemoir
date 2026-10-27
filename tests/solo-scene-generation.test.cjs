const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');
const owner = '10000000-0000-4000-8000-000000000001';
const other = '20000000-0000-4000-8000-000000000002';
const sceneId = '30000000-0000-4000-8000-000000000003';
const requestId = '40000000-0000-4000-8000-000000000004';
const picturePath = `${owner}/${sceneId}/50000000-0000-4000-8000-000000000005.jpg`;
const prompt = 'A painter raises a brush beside a bright window as the camera slowly moves closer.';
const scene = { id: sceneId, user_id: owner, title: 'First light', prompt, style: 'Dreamy', picture_path: picturePath, generation_request_id: requestId, created_at: new Date().toISOString() };
function evaluate(path, context = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, ...context });
  return exports;
}
const solo = evaluate('supabase/functions/_shared/soloScene.ts');

test('Solo database creates one private scene atomically, freezes an owner picture, and rejects client writes', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth; CREATE SCHEMA moderation_private; CREATE SCHEMA storage;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      CREATE TABLE profiles(id uuid PRIMARY KEY, username text);
      CREATE TABLE story_rooms(id uuid PRIMARY KEY, title text, genre text, bpm int, musical_key text, created_by uuid,
        current_turn_user_id uuid, turn_order uuid[], status text, project_type text,
        scene_count int NOT NULL DEFAULT 3 CHECK(scene_count BETWEEN 1 AND 6), story_seed text, scene_claims jsonb);
      CREATE TABLE room_members(room_id uuid REFERENCES story_rooms(id), user_id uuid, PRIMARY KEY(room_id,user_id));
      CREATE TABLE micro_scene_stories(room_id uuid REFERENCES story_rooms(id), movie_id text, seed_text text, blueprint jsonb,
        initial_state jsonb, story_state jsonb, created_by uuid, scene_inputs jsonb, include_story_cards boolean, PRIMARY KEY(room_id,movie_id));
      CREATE TABLE story_turns(room_id uuid REFERENCES story_rooms(id), user_id uuid, turn_index int, scene_text text);
      CREATE TABLE storage.objects(bucket_id text, name text);
      CREATE TABLE moderation_private.suspended_users(user_id uuid);
      CREATE TABLE moderation_private.media_removals(room_id uuid);
      CREATE TABLE user_blocks(blocker_id uuid, blocked_id uuid, is_active boolean);
      CREATE FUNCTION moderation_private.room_available(uuid,uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT true $$;
      ALTER TABLE story_rooms ENABLE ROW LEVEL SECURITY;
      CREATE POLICY available ON story_rooms FOR SELECT TO authenticated USING(moderation_private.room_available(id,auth.uid()));
      CREATE POLICY owner_writes ON story_rooms FOR UPDATE TO authenticated USING(created_by=auth.uid()) WITH CHECK(created_by=auth.uid());
      GRANT USAGE ON SCHEMA public, auth, moderation_private, storage TO authenticated, service_role;
      GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
      GRANT SELECT ON storage.objects TO service_role;
      GRANT SELECT, UPDATE ON story_rooms TO authenticated;
      GRANT EXECUTE ON FUNCTION moderation_private.room_available(uuid,uuid) TO authenticated, service_role;
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261027032015_solo_scene_generation.sql', 'utf8'));
    await db.query('INSERT INTO profiles VALUES($1,$2),($3,$4)', [owner, 'Director', other, 'Other']);
    await db.query('INSERT INTO storage.objects VALUES($1,$2)', ['personal-scene-pictures', picturePath]);
    await db.exec('SET ROLE service_role');
    const create = (id = sceneId, title = scene.title) => db.query('SELECT (public.create_solo_scene($1,$2,$3,$4,$5)).*', [id, owner, title, prompt, scene.style]);
    await create();
    await create();
    assert.equal((await db.query('SELECT count(*)::int AS n FROM solo_scenes')).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM story_turns')).rows[0].n, 1);
    const room = (await db.query('SELECT * FROM story_rooms WHERE id=$1', [sceneId])).rows[0];
    assert.equal(room.is_solo, true);
    assert.equal(room.scene_count, 1);
    assert.equal((await db.query('SELECT include_story_cards FROM micro_scene_stories')).rows[0].include_story_cards, false);
    await assert.rejects(create(sceneId, 'Changed title'), /does not match/);
    await assert.rejects(create('60000000-0000-4000-8000-000000000006', '  '), /check constraint/);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM story_rooms')).rows[0].n, 1, 'invalid input rolls back the backing project');
    await assert.rejects(db.query('SELECT prepare_solo_scene_render($1,$2,$3)', [sceneId, owner, picturePath.replace(owner, other)]), /own picture/);
    await assert.rejects(db.query('SELECT prepare_solo_scene_render($1,$2,$3)', [sceneId, other, null]), /unavailable/);
    const prepared = (await db.query('SELECT (prepare_solo_scene_render($1,$2,$3)).*', [sceneId, owner, picturePath])).rows[0];
    const repeated = (await db.query('SELECT (prepare_solo_scene_render($1,$2,$3)).*', [sceneId, owner, null])).rows[0];
    assert.equal(prepared.generation_request_id, repeated.generation_request_id);
    assert.equal(repeated.picture_path, picturePath, 'ambiguous retries cannot replace the submitted picture');
    const claims = (await db.query('SELECT scene_claims FROM story_rooms')).rows[0].scene_claims;
    assert.deepEqual(Object.keys(claims), [`${sceneId}:1`]);
    await assert.rejects(db.query('INSERT INTO room_members VALUES($1,$2)', [sceneId, other]), /cannot be joined/);
    await db.exec('RESET ROLE; SET ROLE authenticated');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [owner]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM solo_scenes')).rows[0].n, 1);
    await assert.rejects(db.query('UPDATE story_rooms SET is_solo=false WHERE id=$1', [sceneId]), /managed by the scene service/);
    await assert.rejects(create(), /permission denied/);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [other]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM solo_scenes')).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM story_rooms')).rows[0].n, 0);
  } finally { await db.close(); }
});

for (const hasPicture of [true, false]) test(`Solo renderer uses the saved prompt and ${hasPicture ? 'private picture' : 'text only'} for exactly one five-second clip`, async () => {
  const saved = { ...scene, picture_path: hasPicture ? picturePath : null };
  const story = { project_type: 'micro_scene', scene_clips: {}, seed_text: prompt, blueprint: {}, created_by: owner, include_story_cards: false };
  let handler;
  let falRequest;
  let falUrl;
  let providerRequests = 0;
  let savedScene;
  const roomUpdates = [];
  const originalUrl = 'https://private.example/original.jpg?owner-signed-token';
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: owner } } }) },
    storage: { from: () => ({ createSignedUrl: async (path) => { assert.equal(path, picturePath); return { data: { signedUrl: originalUrl } }; } }) },
    rpc: async (name, args) => {
      if (name === 'get_hidden_crew_members') return { data: [] };
      if (name === 'save_generated_movie_scene') {
        assert.equal(args.p_scene_index, 1);
        assert.equal(args.p_movie_id, sceneId);
        savedScene = args.p_scene;
        story.scene_clips['1'] = savedScene;
      }
      return { data: true, error: null };
    },
    from(table) {
      const result = () => ({ data: table === 'story_rooms' ? { id: sceneId, created_by: owner, is_solo: true, project_type: 'micro_scene', scene_count: 1, title: scene.title, genre: scene.style } : table === 'solo_scenes' ? saved : table === 'micro_scene_stories' ? story : [] });
      const query = { select: () => query, eq: () => query, order: () => query,
        update: value => { if (table === 'story_rooms') roomUpdates.push(value); return query; },
        maybeSingle: async () => result(), then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject) };
      return query;
    },
  };
  const fakeFetch = async (url, init) => {
    if (url.endsWith('/moderations')) return Response.json({ results: [{ flagged: false, categories: {}, category_scores: {} }] });
    if (url.endsWith('/chat/completions')) {
      const input = JSON.parse(init.body);
      return Response.json({ choices: [{ message: { content: JSON.stringify(input.response_format.type === 'json_schema' ? { narration: 'A quiet moment becomes an unexpected new beginning.' } : { safe: true }) } }] });
    }
    if (url.startsWith('https://queue.fal.run/')) { providerRequests++; falUrl = url; falRequest = JSON.parse(init.body); return Response.json({ status_url: 'https://render.example/status', response_url: 'https://render.example/result' }); }
    if (url.endsWith('/status')) return Response.json({ status: 'COMPLETED', response_url: 'https://render.example/result' });
    if (url.endsWith('/result')) return Response.json({ video: { url: 'https://render.example/video.mp4' } });
    if (url.endsWith('/video.mp4')) return new Response(new Uint8Array([1, 2, 3]));
    if (url === 'test-config') return Response.json({ success: true, video_url: 'https://media.example/scene_1.mp4', narration_model: 'gpt-realtime-2.1-mini', narration_voice: 'cedar' });
    throw new Error(`Unexpected provider request: ${url}`);
  };
  const narration = evaluate('supabase/functions/_shared/sceneNarration.ts', { fetch: fakeFetch });
  evaluate('supabase/functions/orchestrate-media/index.ts', {
    Request, Response, fetch: fakeFetch, setTimeout: callback => callback(), console: { log() {}, warn() {}, error() {} },
    Deno: { env: { get: () => 'test-config' }, serve: value => { handler = value; } },
    require: path => {
      if (path.includes('soloScene')) return solo;
      if (path.includes('sceneNarration')) return narration;
      if (path.includes('movieAnalysis')) return { MOVIE_SCENE_KEYS: ['scene_1_act1'] };
      if (path.includes('generationGuard')) return { handleMeteredGeneration: (req, _, generate) => generate(req) };
      if (path.includes('r2Storage')) return { isR2PublicUrl: value => value.startsWith('https://media.example/'), uploadToR2: async ({ key }) => `https://media.example/${key}` };
      if (path.includes('obscenity')) return { RegExpMatcher: class { hasMatch() { return false; } }, englishDataset: { build: () => ({}) }, englishRecommendedTransformers: {} };
      return { createClient: () => db };
    },
  });
  const response = await handler(new Request('https://edge.example/render', {
    method: 'POST', headers: { Authorization: 'Bearer owner' },
    body: JSON.stringify({ requestId, roomId: sceneId, movieId: sceneId, turnIndex: 1,
      room: { is_solo: false, scene_count: 6, project_type: 'friend_scene' },
      turns: [{ turn_index: 4, scene_text: 'Forged client direction' }] }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.success, true);
  assert.equal(body.totalScenes, 1);
  assert.equal(providerRequests, 1);
  assert.equal(falRequest.duration, 5);
  assert.match(falUrl, hasPicture ? /image-to-video$/ : /text-to-video$/);
  assert.equal(falRequest.image_url, hasPicture ? originalUrl : undefined);
  assert.ok(falRequest.prompt.includes(prompt));
  assert.match(falRequest.prompt, /Dreamlike atmosphere/);
  assert.ok(!falRequest.prompt.includes('Forged client direction'));
  assert.equal(savedScene.turn_index, 1);
  assert.equal(savedScene.scene_text, prompt);
  assert.equal(savedScene.reference_picture_path, undefined);
  assert.ok(!JSON.stringify(story).includes('owner-signed-token'));
  assert.ok(roomUpdates.some(update => update.status === 'completed'));
});

test('Solo metering enforces the owner, canonical request, and scene 1 before reserving a credit', async () => {
  const { handleMeteredGeneration } = evaluate('supabase/functions/_shared/generationGuard.ts', { Request, Response, console: { error() {} } });
  let reservations = 0;
  let generated = 0;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: owner } } }) },
    from(table) {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data:
        table === 'story_rooms' ? { id: sceneId, is_solo: true, created_by: owner, scene_claims: { [`${sceneId}:1`]: { user_id: owner } } } :
          table === 'solo_scenes' ? scene : null }) };
      return query;
    },
    rpc: async (name, args) => {
      if (name === 'get_moderation_access_for_user') return { data: true };
      if (name === 'reserve_generation') { reservations++; assert.equal(args.p_cost, 1); return { data: { accepted: true } }; }
      return { data: null };
    },
  };
  const send = overrides => handleMeteredGeneration(new Request('https://edge.example/render', {
    method: 'POST', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ ...solo.soloSceneRenderInput(scene), requestId, ...overrides }),
  }), db, async () => { generated++; return Response.json({ success: true }); });
  for (const overrides of [{ turnIndex: 2 }, { isFinal: true }, { exportClean: true }, { requestId: sceneId }, { movieId: 'movie_123' }]) {
    assert.equal((await send(overrides)).status, 400);
  }
  assert.equal(reservations, 0);
  assert.equal((await send({})).status, 200);
  assert.equal(reservations, 1);
  assert.equal(generated, 1);
});

test('the Solo client retries an ambiguous submission using the same project and uploaded picture', async () => {
  const calls = [];
  let uploads = 0;
  let generateCalls = 0;
  const client = { functions: { invoke: async (name, { body }) => {
    assert.equal(name, 'solo-scenes');
    calls.push(body);
    if (body.action === 'generate' && ++generateCalls === 1) return { error: new Error('Connection interrupted') };
    return { data: body.action === 'create' ? { scene } : { sceneId, jobId: requestId } };
  } } };
  const { submitSoloScene } = evaluate('src/services/soloScenes.ts', {
    AbortController, setTimeout, clearTimeout,
    require: path => path.includes('r2Upload') ? { uploadPrivateSceneReference: async (_client, id, uri) => {
      assert.equal(id, sceneId); assert.equal(uri, 'file:///original.jpg'); uploads++;
      return { referenceId: picturePath, imageUrl: 'https://private.example/temporary-signed-url' };
    } } : { supabase: client },
  });
  const attempt = { sceneId };
  const draft = { title: scene.title, prompt, style: scene.style };
  await assert.rejects(submitSoloScene(draft, 'file:///original.jpg', attempt, () => {}, () => true), /Connection interrupted/);
  await submitSoloScene(draft, 'file:///original.jpg', attempt, () => {}, () => true);
  assert.equal(uploads, 1);
  const submissions = calls.filter(call => call.action === 'generate');
  assert.equal(submissions.length, 2);
  assert.equal(submissions[0].sceneId, submissions[1].sceneId);
  assert.equal(submissions[1].picturePath, picturePath);
  assert.ok(!JSON.stringify(calls).includes('temporary-signed-url'));
  await assert.rejects(submitSoloScene(draft, null, { sceneId }, () => {}, () => false), /Sign in again/);
});

test('Solo admission binds identity to the session and dispatches only the saved picture/prompt to scene 1', async () => {
  let handler;
  let dispatches = 0;
  let creations = 0;
  const db = {
    auth: { getUser: async token => { assert.equal(token, 'actor-token'); return { data: { user: { id: owner } } }; } },
    rpc: async (name, args) => {
      if (name === 'get_moderation_access_for_user') return { data: true };
      assert.equal(args.p_user_id, owner, 'identity cannot come from the request body');
      if (name === 'create_solo_scene') { creations++; assert.equal(args.p_prompt, prompt); return { data: scene }; }
      assert.equal(name, 'prepare_solo_scene_render');
      assert.equal(args.p_picture_path, picturePath);
      return { data: [scene] };
    },
  };
  evaluate('supabase/functions/solo-scenes/index.ts', {
    Request, Response, AbortSignal, console: { error() {} },
    Deno: { env: { get: name => name === 'SUPABASE_URL' ? 'https://db.example' : 'test-key' }, serve: value => { handler = value; } },
    require: path => path.includes('soloScene') ? solo : path.includes('textModeration') ? { moderateText: async () => ({ passed: true }) } : { createClient: () => db },
    fetch: async (url, options) => {
      assert.equal(url, 'https://db.example/functions/v1/background-jobs');
      assert.equal(options.headers.Authorization, 'Bearer actor-token');
      const body = JSON.parse(options.body);
      assert.equal(body.requestId, requestId);
      assert.equal(body.kind, 'scene');
      assert.equal(body.payload.turnIndex, 1);
      assert.equal(body.payload.movieId, sceneId);
      assert.equal(body.payload.turns.length, 1);
      assert.equal(body.payload.turns[0].scene_text, prompt);
      assert.equal(body.payload.turns[0].reference_picture_path, picturePath);
      assert.equal(body.payload.turns[0].generation_mode, 'image_to_video');
      dispatches++;
      return Response.json({ status: 'in_progress', jobId: requestId });
    },
  });
  const send = (body, authenticated = true) => handler(new Request('https://edge.example/solo-scenes', {
    method: 'POST', headers: authenticated ? { Authorization: 'Bearer actor-token' } : {}, body: JSON.stringify(body),
  }));
  assert.equal((await send({ action: 'create', sceneId, title: scene.title, prompt, style: scene.style, userId: other })).status, 200);
  assert.equal(creations, 1);
  const response = await send({ action: 'generate', sceneId, picturePath, userId: other, turnIndex: 6, turns: [] });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).jobId, requestId);
  assert.equal(dispatches, 1);
  assert.equal((await send({ action: 'generate', sceneId, picturePath: {} })).status, 400);
  assert.equal((await send({ action: 'generate', sceneId }, false)).status, 401);
  assert.equal(dispatches, 1);
});
