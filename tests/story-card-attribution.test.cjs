const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const vm = require('node:vm');
const ts = require('typescript');
const narrationHelpers = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/_shared/sceneNarration.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: narrationHelpers });

test('story card reports derive the current editor on the server and preserve earlier evidence', async () => {
  const db = new PGlite();
  const creator = '10000000-0000-4000-8000-000000000001';
  const reporter = '20000000-0000-4000-8000-000000000002';
  const editor = '30000000-0000-4000-8000-000000000003';
  const formerEditor = '40000000-0000-4000-8000-000000000004';
  const room = '50000000-0000-4000-8000-000000000005';
  try {
    await db.exec(`
      CREATE ROLE authenticated; CREATE ROLE anon;
      CREATE SCHEMA auth; CREATE SCHEMA moderation_private;
      GRANT USAGE ON SCHEMA auth, moderation_private TO authenticated;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      CREATE TABLE story_rooms(id uuid PRIMARY KEY, created_by uuid, title text, reference_images text[], final_video_url text);
      CREATE TABLE room_members(room_id uuid, user_id uuid);
      CREATE TABLE profiles(id uuid PRIMARY KEY, username text, avatar_url text);
      CREATE TABLE story_turns(room_id uuid, turn_index int, created_at timestamptz);
      CREATE TABLE generation_jobs(room_id uuid, status text, response jsonb, created_at timestamptz);
      CREATE TABLE micro_scene_stories(
        room_id uuid, movie_id text, created_by uuid, intro_image_url text, outro_image_url text,
        scene_clips jsonb, PRIMARY KEY(room_id, movie_id)
      );
      ALTER TABLE micro_scene_stories ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON micro_scene_stories TO authenticated;
      CREATE POLICY crew_read ON micro_scene_stories FOR SELECT TO authenticated USING (
        EXISTS(SELECT 1 FROM room_members m WHERE m.room_id = micro_scene_stories.room_id AND m.user_id = auth.uid())
      );
      CREATE TABLE content_reports(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reporter_id uuid, room_id uuid, movie_id text,
        scene_index int, target_type text, target_user_id uuid, photo_slot text, reason text, details text,
        evidence jsonb, status text DEFAULT 'new', created_at timestamptz DEFAULT now()
      );
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261017034252_attribute_story_card_text_editors.sql', 'utf8'));
    await db.query('INSERT INTO story_rooms(id,created_by,title) VALUES($1,$2,$3)', [room, creator, 'Crew']);
    await db.query('INSERT INTO room_members VALUES($1,$2)', [room, reporter]);
    await db.query(`INSERT INTO micro_scene_stories(room_id,movie_id,created_by,intro_image_url,outro_image_url)
      VALUES($1,'movie_1',$2,'https://media.example/intro.png','https://media.example/outro.png')`, [room, creator]);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [reporter]);
    await db.exec('SET ROLE authenticated');
    const report = async (slot, forgedId) => (await db.query(
      `SELECT moderation_private.submit_report($1,'photo','harassment','Please review','movie_1',NULL,$2,$3) AS id`,
      [room, forgedId, slot],
    )).rows[0].id;
    const originalIntro = await report('intro', formerEditor);
    const originalOutro = await report('outro', editor);
    await assert.rejects(db.query('UPDATE micro_scene_stories SET intro_title_edited_by=$1', [editor]), /permission denied/);
    await assert.rejects(db.query('UPDATE micro_scene_stories SET epilogue_edited_by=$1', [editor]), /permission denied/);
    await db.exec('RESET ROLE');
    await db.query(`UPDATE micro_scene_stories SET intro_title_edited_by=$1, epilogue_edited_by=$2,
      intro_title_editor_username='Title editor', epilogue_editor_username='Lesson editor'`, [editor, formerEditor]);
    await db.exec('SET ROLE authenticated');
    const editedIntro = await report('intro', creator);
    const editedOutro = await report('outro', creator);
    assert.notEqual(editedIntro, originalIntro, 'new editor must not reuse a report against the previous author');
    assert.notEqual(editedOutro, originalOutro);
    assert.equal(await report('intro', formerEditor), editedIntro, 'client cannot redirect even a repeated report');
    await db.exec('RESET ROLE');
    const reports = (await db.query('SELECT * FROM content_reports')).rows;
    const saved = (id) => reports.find((item) => item.id === id);
    assert.equal(saved(originalIntro).target_user_id, creator);
    assert.equal(saved(originalOutro).target_user_id, creator);
    assert.equal(saved(editedIntro).target_user_id, editor);
    assert.equal(saved(editedOutro).target_user_id, formerEditor);
    assert.equal(saved(editedIntro).evidence.movie.intro_title_edited_by, editor);
    assert.equal(saved(originalIntro).evidence.movie.intro_title_edited_by, null, 'historical evidence remains unchanged');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [formerEditor]);
    await db.exec('SET ROLE authenticated');
    await assert.rejects(report('intro', editor), /only report content from your crews/);
    await db.exec('RESET ROLE; SET ROLE anon');
    await assert.rejects(report('intro', editor), /permission denied/);
  } finally {
    await db.close();
  }
});

test('reported-user cleanup finds a departed text editor and removes their card and saved exports', async () => {
  const room = '50000000-0000-4000-8000-000000000005';
  const creator = '10000000-0000-4000-8000-000000000001';
  const editor = '30000000-0000-4000-8000-000000000003';
  const base = 'https://media.example';
  const introKey = `rooms/${room}/movies/movie_1/intro.png`;
  const outroKey = `rooms/${room}/movies/movie_1/outro.png`;
  const masterKey = `rooms/${room}/movies/movie_1/master_film.mp4`;
  const story = { room_id: room, movie_id: 'movie_1', created_by: creator,
    intro_title_edited_by: editor, epilogue_edited_by: creator,
    intro_image_url: `${base}/${introKey}`, outro_image_url: `${base}/${outroKey}`, scene_clips: {} };
  const savedRoom = { id: room, created_by: creator, master_video_url: `${base}/${masterKey}` };
  const updates = [];
  let handler, deleted;
  const admin = {
    auth: { getUser: async () => ({ data: { user: { id: creator } } }) },
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
    from(table) {
      const filters = [];
      let payload;
      const result = () => {
        if (payload) { updates.push({ table, payload }); return { data: null, error: null }; }
        let rows = table === 'micro_scene_stories' ? [story] : table === 'story_rooms' ? [savedRoom] : [];
        for (const [column, value] of filters) rows = rows.filter((row) => row[column] === value);
        return { data: rows, error: null };
      };
      const query = {
        select: () => query, order: () => query, in: () => query,
        or: (filter) => { assert.match(filter, new RegExp(`intro_title_edited_by.eq.${editor}`)); return query; },
        eq: (column, value) => { filters.push([column, value]); return query; },
        update: (value) => { payload = value; return query; },
        maybeSingle: async () => ({ data: null, error: null }),
        range: async () => result(),
        then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
      };
      return query;
    },
  };
  const caller = { rpc: async (name) => ({ data: name === 'get_report_admin_access' ? true : editor, error: null }) };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/remove-reported-media/index.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports: {}, Response, console,
    Deno: { serve: (fn) => { handler = fn; }, env: { get: (name) => name === 'R2_PUBLIC_URL' ? base : name === 'SUPABASE_SERVICE_ROLE_KEY' ? 'service' : 'configured' } },
    URL,
    require: (path) => path.includes('r2Storage') ? { deleteReportedUserMedia: async (input) => { deleted = input; return { r2Deleted: 2 }; } }
      : path.includes('mediaCachePurge') ? { cachePurgeConfig: () => ({}), purgeReportedUserMediaCache: async () => {} }
      : { createClient: (_url, key) => key === 'service' ? admin : caller },
  });
  const response = await handler(new Request('https://service.example', {
    method: 'POST', headers: { Authorization: 'Bearer admin' },
    body: JSON.stringify({ reportId: room, notes: 'Remove reported content' }),
  }));
  assert.equal(response.status, 200, JSON.stringify(await response.json()));
  assert.ok(deleted.objectKeys.includes(introKey));
  assert.ok(deleted.objectKeys.includes(masterKey));
  assert.ok(!deleted.objectKeys.includes(outroKey));
  assert.deepEqual(JSON.parse(JSON.stringify(updates.find((item) => item.table === 'micro_scene_stories').payload)), { intro_image_url: null, final_cut: {} });
  assert.equal(updates.find((item) => item.table === 'story_rooms').payload.master_video_url, null);
});

test('final stitches exclude story cards attributed to a hidden text editor', async () => {
  const room = '50000000-0000-4000-8000-000000000005';
  const creator = '10000000-0000-4000-8000-000000000001';
  const editor = '30000000-0000-4000-8000-000000000003';
  let hidden = [editor];
  const story = { created_by: creator, intro_title_edited_by: editor, project_type: 'friend_scene',
    intro_image_url: 'https://media.example/intro.png', outro_image_url: 'https://media.example/outro.png',
    movie_analysis: { intro_title: 'Edited title', outro_moral: 'Shared lesson.' }, scene_clips: {} };
  let handler, workerPayload, savedFinalCut, savedRoom;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: creator } } }) },
    rpc: async (name) => ({ data: name === 'get_hidden_crew_members' ? hidden
      : name === 'reserve_movie_stitch' ? { accepted: true } : 1, error: null }),
    from(table) {
      let update;
      const query = { select: () => query, eq: () => query,
        update: (values) => { update = values; return query; },
        then: (resolve) => {
          if (table === 'micro_scene_stories' && update) savedFinalCut = update.final_cut;
          if (table === 'story_rooms' && update) savedRoom = update;
          return Promise.resolve({ error: null }).then(resolve);
        },
        maybeSingle: async () => ({ data: table === 'story_rooms'
          ? { id: room, created_by: creator, project_type: 'friend_scene' } : story, error: null }) };
      return query;
    },
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/orchestrate-media/index.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports: {}, Request, Response, console: { log() {}, warn() {}, error() {} },
    Deno: { env: { get: () => 'configured' }, serve: (fn) => { handler = fn; } },
    fetch: async (_url, init) => {
      workerPayload = JSON.parse(init.body);
      return Response.json({ success: true, master_video_url: 'https://media.example/master_film.mp4' });
    },
    require: (path) => path.includes('generationGuard') ? { handleMeteredGeneration: (req, _db, generate) => generate(req) }
      : path.includes('r2Storage') ? { getStitchDownloadUrl: async (url) => url, isR2PublicUrl: () => true }
      : path.includes('obscenity') ? { RegExpMatcher: class {}, englishDataset: { build: () => ({}) }, englishRecommendedTransformers: {} }
      : path.includes('sceneNarration') ? narrationHelpers
      : path.includes('movieAnalysis') || path.includes('friendScenePrompt') ? {}
      : { createClient: () => db },
  });
  const send = async (sceneIndices = [1, 2, 3, 4], movieId = 'movie_1') => {
    const response = await handler(new Request('https://service.example', {
      method: 'POST', headers: { Authorization: 'Bearer session' },
      body: JSON.stringify({ roomId: room, movieId, isFinal: true,
        requestId: '60000000-0000-4000-8000-000000000006',
        turns: sceneIndices.map((index) => ({ turn_index: index, user_id: creator,
          clip_video_url: `https://media.example/scene_${index}.mp4` })) }),
    }));
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  assert.equal((await send()).finalStitchIncludesStoryCards, false);
  assert.equal(savedFinalCut.master_video_url, 'https://media.example/master_film.mp4');
  assert.equal(savedFinalCut.final_stitch_includes_story_cards, false);
  assert.equal(workerPayload.intro_image_url, null);
  assert.equal(workerPayload.outro_image_url, null);
  hidden = [];
  for (const indices of [[1], [2, 1], [3, 1, 2], [4, 2, 1, 3], [4]]) {
    const response = await send(indices);
    const sorted = [...indices].sort((a, b) => a - b);
    assert.deepEqual(JSON.parse(JSON.stringify(workerPayload.video_clip_urls)),
      sorted.map((index) => `https://media.example/scene_${index}.mp4`));
    assert.deepEqual(response.includedSceneIndices, sorted);
    assert.deepEqual(JSON.parse(JSON.stringify(savedFinalCut.final_stitch_scene_indices)), sorted);
    assert.equal(workerPayload.is_watermarked, false);
    assert.equal(savedFinalCut.is_watermarked, false);
    assert.equal(savedFinalCut.master_watermarked_url, null);
  }
  await send([4], room);
  assert.deepEqual(JSON.parse(JSON.stringify(savedRoom.block_video_urls)),
    ['', '', '', 'https://media.example/scene_4.mp4']);
  assert.deepEqual(JSON.parse(JSON.stringify(savedRoom.final_stitch_scene_indices)), [4]);
  assert.equal(savedRoom.master_watermarked_url, null);
  assert.equal((await send()).finalStitchIncludesStoryCards, true);
  assert.equal(workerPayload.intro_image_url, story.intro_image_url);
  assert.equal(workerPayload.outro_image_url, story.outro_image_url);
  hidden = [editor];
  delete story.intro_title_edited_by;
  assert.equal((await send()).finalStitchIncludesStoryCards, true, 'unedited cards still belong to the creator');
  story.epilogue_edited_by = editor;
  assert.equal((await send()).finalStitchIncludesStoryCards, false);
});
