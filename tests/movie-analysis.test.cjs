const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

function loadTs(path, context = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, ...context });
  return exports;
}
const shared = loadTs('supabase/functions/_shared/movieAnalysis.ts');
const client = loadTs('src/utils/movieAnalysis.ts');
const narrator = loadTs('supabase/functions/_shared/sceneNarration.ts', { fetch });
const promptTools = loadTs('supabase/functions/_shared/friendScenePrompt.ts', { fetch, require: () => narrator });
const movie = {
  movie_title: 'Interstellar', intro_hook: 'Humanity searches for a home beyond the stars.',
  scene_1_act1: { title: 'Wormhole', visual_description: 'A spacecraft approaches Saturn.', video_prompt: 'Track the spacecraft towards a glowing wormhole.' },
  scene_2_act2: { title: 'Water Planet', visual_description: 'A wave towers over the lander.', video_prompt: 'Low angle tracking shot towards a colossal tidal wave.' },
  scene_3_act2: { title: 'The Tesseract', visual_description: 'Glowing geometric timelines fill the tesseract.', video_prompt: 'Reveal branching timelines inside the glowing structure.' },
  scene_4_act3: { title: 'Return to the Station', visual_description: 'A peaceful orbital station welcomes the surviving explorers.', video_prompt: 'Track through the station as the explorers reunite.' },
  outro_moral: 'Love transcends time and space.',
};
const room = '30000000-0000-4000-8000-000000000003';
const owner = '10000000-0000-4000-8000-000000000001';
const member = '20000000-0000-4000-8000-000000000002';
const outsider = '40000000-0000-4000-8000-000000000004';

test('strict movie analysis validates all acts and the ten-word lesson', () => {
  assert.equal(shared.validateMovieAnalysis(movie), movie);
  for (const invalid of [
    null, [], { ...movie, scene_2_act2: null },
    { ...movie, scene_1_act1: { ...movie.scene_1_act1, video_prompt: ' ' } },
    { ...movie, extra: {} },
    { ...movie, outro_moral: 'one two three four five six seven eight nine ten eleven' },
  ]) assert.throws(() => shared.validateMovieAnalysis(invalid));
  assert.equal(client.movieAnalysisTitle({ movie_analysis: movie }), 'Interstellar');
  for (let scene = 1; scene <= 3; scene++) {
    assert.equal(client.movieAnalysisScene({ movie_analysis: movie }, scene), movie[shared.MOVIE_SCENE_KEYS[scene - 1]]);
  }
  assert.equal(client.movieAnalysisScene({ movie_analysis: movie }, 4), movie.scene_4_act3);
  assert.equal(client.movieAnalysisScene({ movie_analysis: { ...movie, scene_3_act3: movie.scene_3_act2, scene_3_act2: undefined, scene_4_act3: undefined } }, 3), movie.scene_3_act2);
  assert.equal(client.movieAnalysisTitle({ blueprint: { title: 'Legacy' } }), 'Legacy');
  assert.equal(client.movieAnalysisScene({ blueprint: {} }, 1), null);
});

function storyService() {
  let saved = null;
  let actor = owner;
  let successfulStitches = 0;
  let moderationPassed = true;
  const calls = { openai: [], fal: [], uploads: [], moderation: [] };
  let failOutro = false;
  const admin = {
    auth: { getUser: async () => ({ data: { user: { id: actor } } }) },
    rpc: async (name) => ({ data: ['get_moderation_access_for_user', 'get_image_publication_access'].includes(name) ? true : null, error: null }),
    from(table) {
      let operation = 'select';
      let payload;
      const run = async () => {
        if (table === 'story_rooms') return { data: { id: room, created_by: owner, project_type: 'micro_scene' } };
        if (table === 'room_members') return { data: actor === member ? { room_id: room } : null };
        if (table === 'user_blocks') return { data: null };
        if (table === 'profiles') return { data: { username: actor === owner ? 'Creator' : 'Editor' } };
        if (table === 'movie_stitch_usage') return { data: { successful_stitches: successfulStitches } };
        if (operation === 'insert') saved = { scene_inputs: {}, ...payload };
        if (operation === 'update') saved = { ...saved, ...payload };
        return { data: saved };
      };
      const query = {
        select: () => query, eq: () => query, is: () => query,
        insert: (value) => { operation = 'insert'; payload = value; return query; },
        update: (value) => { operation = 'update'; payload = value; return query; },
        single: run, maybeSingle: run,
      };
      return query;
    },
  };
  let handler;
  loadTs('supabase/functions/micro-scene-story/index.ts', {
    require: (path) => path.includes('friendScenePrompt') ? promptTools : path.includes('movieAnalysis') ? shared
      : path.includes('textModeration') ? { moderateText: async (text) => {
        calls.moderation.push(text);
        return { passed: moderationPassed, reason: 'Text rejected' };
      } }
      : path.includes('r2Storage') ? { uploadToR2: async (input) => {
        calls.uploads.push(input); return `https://media.example/${input.key}`;
      } } : { createClient: () => admin },
    Deno: { env: { get: () => 'configured-test-value' }, serve: (fn) => { handler = fn; } },
    Response, crypto: webcrypto, console,
    fetch: async (url, init) => {
      if (url.includes('api.openai.com')) {
        calls.openai.push(JSON.parse(init.body));
        const request = JSON.parse(init.body);
        return Response.json({ choices: [{ message: { content: JSON.stringify(movie) } }] });
      }
      if (url.includes('fal.run')) {
        calls.fal.push(JSON.parse(init.body));
        if (failOutro && JSON.parse(init.body).prompt.includes('epilogue')) return new Response('', { status: 503 });
        return Response.json({ images: [{ url: 'https://images.example/card.png' }] });
      }
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } });
    },
  });
  return {
    calls, failOutro: (value) => { failOutro = value; }, saved: () => saved, actor: (value) => { actor = value; },
    stitched: (value) => { successfulStitches = value; },
    moderation: (value) => { moderationPassed = value; },
    send: async (body, auth = true) => {
      const response = await handler(new Request('https://service.example', {
        method: 'POST', headers: auth ? { Authorization: 'Bearer test-session' } : {},
        body: JSON.stringify({ roomId: room, movieId: room, ...body }),
      }));
      return { status: response.status, body: await response.json() };
    },
  };
}

test('one Crew-Scene analysis saves the plan and defers pictures until a rendered scene', async () => {
  const service = storyService();
  const create = { action: 'create', projectType: 'friend_scene', storyPlot: 'Four friends explore Saturn together.' };
  assert.equal((await service.send(create)).status, 200);
  assert.equal(service.calls.openai.length, 1);
  assert.equal(service.calls.moderation.length, 2);
  assert.equal(service.calls.moderation[0], create.storyPlot);
  assert.match(service.calls.moderation[1], /Love transcends time and space/);
  const request = service.calls.openai[0];
  assert.equal(request.model, 'gpt-5.6-luna');
  assert.equal(request.response_format.json_schema.strict, true);
  assert.ok(request.response_format.json_schema.schema.required.includes('outro_moral'));
  assert.match(request.messages[1].content, /Four friends explore Saturn/);
  assert.deepEqual(JSON.parse(JSON.stringify(service.saved().movie_analysis)), movie);
  assert.equal(service.saved().created_by, owner);
  assert.equal(service.saved().intro_image_url, null);
  assert.equal(service.saved().outro_image_url, null);
  assert.equal(service.calls.fal.length, 0);
  assert.equal((await service.send({ action: 'retry_intro' })).status, 409);
  service.saved().scene_clips = { 2: { clip_video_url: 'scene2.mp4' } };
  assert.equal((await service.send({ action: 'retry_intro' })).status, 200);
  assert.equal((await service.send({ action: 'retry_outro' })).status, 200);
  assert.ok(service.saved().intro_image_url);
  assert.ok(service.saved().outro_image_url);
  assert.equal(service.saved().epilogue, movie.outro_moral);
  assert.equal(service.calls.fal.length, 2);
  await service.send({ action: 'retry_outro' });
  assert.equal(service.calls.fal.length, 2);
  for (const key of ['blueprint', 'initial_state', 'story_state', 'scene_deltas']) {
    assert.equal(service.saved()[key], undefined);
  }
  assert.equal(service.calls.fal[0].image_size, 'landscape_16_9');
  assert.match(service.calls.fal[0].prompt, /environment-only/);
  assert.match(service.calls.fal[0].prompt, /Four friends explore Saturn/);
  assert.doesNotMatch(service.calls.fal[0].prompt, /Intro hook/);
  assert.equal(client.outroImageGenerationPrompt(service.saved()), service.calls.fal[1].prompt);
  assert.equal((await service.send(create)).status, 200);
  assert.equal(service.calls.openai.length, 1);
  assert.equal((await service.send({ action: 'scene', scene: 2, prompt: 'Wave' })).status, 200);
  for (let scene = 1; scene <= 3; scene++) {
    assert.equal((await service.send({ action: 'scene', scene, prompt: movie[shared.MOVIE_SCENE_KEYS[scene - 1]].video_prompt })).status, 200);
  }
  assert.equal(service.calls.openai.length, 1);
  assert.equal(service.calls.fal.length, 2);
  assert.equal((await service.send({ action: 'scene', scene: 4, prompt: movie.scene_4_act3.video_prompt })).status, 200);
  assert.equal(service.calls.fal.length, 2);
  assert.equal(service.calls.fal[1].image_size, 'landscape_16_9');
  assert.doesNotMatch(service.calls.fal[1].prompt, /reunite|explorers|station/i);
  assert.match(service.calls.fal[1].prompt, /Four friends explore Saturn together/);
  assert.doesNotMatch(service.calls.fal[1].prompt, /Love transcends time and space/);
  assert.ok(service.saved().outro_image_url);
  await service.send({ action: 'scene', scene: 4, prompt: movie.scene_4_act3.video_prompt });
  assert.equal(service.calls.fal.length, 2);
  await service.send({ action: 'scene', scene: 4, prompt: 'New ending direction' });
  assert.equal(service.calls.fal.length, 2);
  assert.equal(service.calls.openai.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(service.saved().movie_analysis)), movie);
});

test('background movie setup persists the complete story before requesting artwork', async () => {
  const service = storyService();
  const response = await service.send({ action: 'create', projectType: 'friend_scene', storyPlot: 'Four friends explore Saturn.', deferImages: true });
  assert.equal(response.status, 200);
  assert.ok(service.saved().movie_analysis);
  assert.equal(service.saved().movie_analysis.outro_moral, movie.outro_moral);
  assert.ok(service.saved().epilogue);
  assert.equal(service.saved().intro_image_url, null);
  assert.equal(service.saved().outro_image_url, null);
  assert.equal(service.calls.fal.length, 0);
  assert.equal((await service.send({ action: 'retry_outro' })).status, 409);
  service.saved().scene_clips = { 4: { clip_video_url: 'scene4.mp4' } };
  await service.send({ action: 'retry_outro' });
  assert.ok(service.saved().outro_image_url);
  assert.equal(service.saved().intro_image_url, null);
  assert.equal(service.calls.moderation[2], 'Four friends explore Saturn.');
  assert.match(service.calls.fal[0].prompt, /Four friends explore Saturn\./);
  assert.doesNotMatch(service.calls.fal[0].prompt, /Love transcends time and space/);
});

test('a failed outro after a rendered scene preserves the intro and can be retried', async () => {
  const service = storyService();
  service.failOutro(true);
  const created = await service.send({ action: 'create', projectType: 'friend_scene', storyPlot: 'Four friends explore Saturn.' });
  assert.equal(created.status, 200);
  service.saved().scene_clips = { 1: { clip_video_url: 'scene1.mp4' } };
  assert.equal((await service.send({ action: 'retry_intro' })).status, 200);
  assert.equal((await service.send({ action: 'retry_outro' })).status, 502);
  assert.ok(service.saved().intro_image_url);
  assert.equal(service.saved().outro_image_url, null);
  assert.equal(service.saved().epilogue, movie.outro_moral);
  assert.deepEqual(Object.keys(service.saved().scene_inputs), []);
  service.failOutro(false);
  assert.equal((await service.send({ action: 'retry_outro' })).status, 200);
  assert.ok(service.saved().outro_image_url);
  assert.equal(service.calls.openai.length, 1);
  assert.equal(service.calls.fal.length, 3);
});


test('unchecked movies skip picture providers even after a scene render', async () => {
  const service = storyService();
  await service.send({ action: 'create', projectType: 'friend_scene', storyPlot: 'A journey.', includeStoryCards: false });
  service.saved().scene_clips = { 1: { clip_video_url: 'scene1.mp4' } };
  assert.equal((await service.send({ action: 'retry_intro' })).status, 200);
  assert.equal((await service.send({ action: 'retry_outro' })).status, 200);
  assert.equal(service.calls.fal.length, 0);
});

test('card edits record the authenticated editor independently and cannot forge or reclaim attribution', async () => {
  const service = storyService();
  assert.equal((await service.send({ action: 'create', projectType: 'friend_scene', storyPlot: 'Four friends explore Saturn.' })).status, 200);
  assert.equal(service.saved().intro_title_edited_by, undefined);
  assert.equal(service.saved().epilogue_edited_by, undefined);
  service.actor(member);
  assert.equal((await service.send({ action: 'update_title', title: 'Journey Together', intro_title_edited_by: outsider })).status, 200);
  assert.equal(service.saved().intro_title_edited_by, member);
  assert.equal(service.saved().intro_title_editor_username, 'Editor');
  assert.equal(service.saved().created_by, owner);
  assert.equal((await service.send({ action: 'update_epilogue', epilogue: 'Friendship lights the way home.', epilogue_edited_by: outsider })).status, 200);
  assert.equal(service.saved().epilogue_edited_by, member);
  assert.equal(service.saved().epilogue_editor_username, 'Editor');
  service.actor(owner);
  assert.equal((await service.send({ action: 'update_title', title: 'Journey Together' })).status, 200);
  assert.equal(service.saved().intro_title_edited_by, member, 'saving unchanged text does not claim authorship');
  assert.equal((await service.send({ action: 'update_epilogue', epilogue: 'Kindness brings us home.' })).status, 200);
  assert.equal(service.saved().epilogue_edited_by, owner);
  assert.equal(service.saved().intro_title_edited_by, member);
  assert.equal(service.saved().movie_analysis.outro_moral, service.saved().epilogue);
  service.moderation(false);
  assert.equal((await service.send({ action: 'update_title', title: 'Rejected title' })).status, 400);
  assert.equal(service.saved().intro_title_edited_by, member);
  service.moderation(true);
  service.actor(outsider);
  assert.equal((await service.send({ action: 'update_epilogue', epilogue: 'Unauthorized edit' })).status, 403);
  service.actor(member);
  service.stitched(1);
  assert.equal((await service.send({ action: 'update_epilogue', epilogue: 'Too late' })).status, 409);
  assert.equal(service.saved().epilogue_edited_by, owner);
});

test('micro-scene count preserves legacy movies and enables four scenes for new movies', () => {
  const { movieSceneCount } = loadTs('src/utils/movieScenes.ts');
  assert.equal(movieSceneCount('micro_scene'), 3);
  assert.equal(movieSceneCount('micro_scene', 3), 3);
  assert.equal(movieSceneCount('micro_scene', 4), 4);
  assert.equal(movieSceneCount('friends_highlights', 6), 6);
});

test('new movies require a crew session and a Crew-Scene plot', async () => {
  const service = storyService();
  const create = { action: 'create', projectType: 'friend_scene', storyPlot: 'Four friends go on a trip.' };
  assert.equal((await service.send(create, false)).status, 401);
  service.actor(outsider);
  assert.equal((await service.send(create)).status, 403);
  service.actor(member);
  assert.equal((await service.send({ action: 'create', projectType: 'micro_scene', movieTitle: 'Interstellar' })).status, 400);
  assert.equal((await service.send({ action: 'create', projectType: 'friend_scene', storyPlot: ' ' })).status, 400);
  assert.equal(service.calls.openai.length, 0);
  assert.equal((await service.send(create)).status, 200);
  assert.equal(service.saved().created_by, member);
});

test('analysis migration preserves legacy films and crew-only read access', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      create table story_rooms(id uuid primary key, created_by uuid);
      create table room_members(room_id uuid, user_id uuid);
      grant select on story_rooms, room_members to authenticated;
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261005082712_micro_scene_story_continuity.sql', 'utf8'));
    await db.query('insert into story_rooms values ($1,$2)', [room, owner]);
    await db.query('insert into room_members values ($1,$2)', [room, member]);
    await db.query(`insert into micro_scene_stories(room_id,movie_id,seed_text,blueprint,initial_state,story_state)
      values($1,'legacy','Legacy','{"title":"Legacy"}','{}','{}')`, [room]);
    await db.exec(fs.readFileSync('supabase/migrations/20261007063143_replace_micro_scene_state_with_movie_analysis.sql', 'utf8'));
    await db.query(`insert into micro_scene_stories(room_id,movie_id,seed_text,movie_analysis)
      values($1,'new','Interstellar',$2)`, [room, JSON.stringify(movie)]);
    const modern = (await db.query("select * from micro_scene_stories where movie_id='new'")).rows[0];
    assert.deepEqual(modern.movie_analysis, movie);
    assert.equal(modern.blueprint, null);
    assert.equal(modern.initial_state, null);
    assert.equal(modern.story_state, null);
    assert.equal((await db.query("select blueprint->>'title' as title from micro_scene_stories where movie_id='legacy'")).rows[0].title, 'Legacy');
    await assert.rejects(db.query(`insert into micro_scene_stories(room_id,movie_id,seed_text,movie_analysis) values($1,'bad','bad','[]')`, [room]), /check constraint/);
    await assert.rejects(db.query(`insert into micro_scene_stories(room_id,movie_id,seed_text) values($1,'missing','missing')`, [room]), /check constraint/);
    await db.exec('set role authenticated');
    for (const actor of [owner, member, outsider]) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
      assert.equal((await db.query('select * from micro_scene_stories')).rows.length, actor === outsider ? 0 : 2);
    }
    await assert.rejects(db.query("update micro_scene_stories set epilogue='forged'"), /permission denied/);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select * from micro_scene_stories'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('four-scene migration snapshots scene count and completes the primary turn on Scene 4', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema auth;
      create function auth.uid() returns uuid language sql as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.story_rooms (
        id uuid primary key, created_by uuid, current_turn_user_id uuid,
        turn_order uuid[] not null default '{}', status text not null default 'in_progress'
      );
      create table public.story_turns (
        id bigserial primary key, room_id uuid, user_id uuid, turn_index int,
        scene_text text, shot_1_subject text, shot_1_camera text, shot_1_action text,
        shot_1_dialogue text, shot_1_sound text, shot_1_audio_url text,
        shot_2_subject text, shot_2_camera text, shot_2_action text,
        shot_2_dialogue text, shot_2_sound text, shot_2_audio_url text
      );
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261008030334_micro_scene_fourth_scene.sql', 'utf8'));
    await db.query('insert into public.story_rooms(id, created_by, current_turn_user_id, turn_order, scene_count) values($1,$2,$2,$3,4)', [room, owner, [owner]]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
    for (let scene = 1; scene <= 3; scene++) {
      const result = (await db.query('select public.advance_room_turn($1,$2) as result', [room, `Scene ${scene}`])).rows[0].result;
      assert.equal(result.completed, false);
    }
    const final = (await db.query('select public.advance_room_turn($1,$2) as result', [room, 'Scene 4'])).rows[0].result;
    assert.equal(final.completed, true);
    assert.equal(final.turn_index, 4);
    assert.equal((await db.query('select scene_count, status from public.story_rooms where id=$1', [room])).rows[0].status, 'generating_media');
    assert.equal((await db.query('select count(*)::int as count from public.story_turns where room_id=$1', [room])).rows[0].count, 4);
  } finally {
    await db.close();
  }
});


test('Crew-Scene saves any scene first and preserves simple input', async () => {
  const service = storyService();
  const create = await service.send({ action: 'create', storyPlot: 'A weekend together', projectType: 'friend_scene' });
  assert.equal(create.status, 200);
  assert.equal(service.saved().project_type, 'friend_scene');
  assert.equal(service.calls.fal.length, 0);
  const prompt = 'The friend on the left says, "Jom, kita pergi!"';
  const scene4 = await service.send({ action: 'scene', scene: 4, prompt });
  assert.equal(scene4.status, 200);
  assert.equal(service.saved().scene_inputs['4'], prompt);
  assert.equal(service.saved().outro_image_url, null);
  assert.equal(service.calls.fal.length, 0);
  assert.equal((await service.send({ action: 'scene', scene: 2, prompt: 'The friends laugh.' })).status, 200);
  assert.equal(service.saved().scene_inputs['1'], undefined);
  assert.equal(service.calls.openai.length, 1);
  assert.equal(loadTs('src/utils/movieScenes.ts').movieSceneCount('friend_scene'), 4);
});

test('Crew-Scene expansion writes a separate short voiceover while preserving the solo action and locked setting', async () => {
  const { expandFriendScenePrompt, sceneBackgroundLock } = promptTools;
  const original = 'C1, the friend on the left, says "Jom, kita pergi!" while C2 waves.';
  const soloScene = 'C1 faces the camera and says "Come on, let us go!"';
  const background = sceneBackgroundLock('Friends find a map in a cafe.');
  let request;
  const { videoPrompt: prompt, narrationText } = await expandFriendScenePrompt('test-key', original, background, async (_, init) => {
    request = JSON.parse(init.body);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ scene: soloScene, camera: 'Gentle push in', narration: 'An invitation turns an ordinary day into adventure.' }) } }] });
  });
  assert.ok(prompt.includes(soloScene));
  assert.ok(!prompt.includes(original));
  assert.doesNotMatch(prompt, /C2/);
  assert.match(prompt, /5-second/);
  assert.match(prompt, /Show exactly one person/);
  assert.equal(narrationText, 'An invitation turns an ordinary day into adventure.');
  assert.ok(!prompt.includes(narrationText));
  assert.ok(prompt.endsWith(background));
  assert.ok(request.messages.at(-1).content.includes(background));
  assert.ok(request.messages.at(-1).content.endsWith(original));
  assert.doesNotMatch(JSON.stringify(request), /image_url/);
  assert.deepEqual(request.response_format.json_schema.schema.required, ['scene', 'camera', 'narration']);
  await assert.rejects(expandFriendScenePrompt('key', '', background), /Write a scene prompt/);
  await assert.rejects(expandFriendScenePrompt('key', original, '', fetch), /intro setting is unavailable/);
  await assert.rejects(expandFriendScenePrompt('key', original, background, async () => new Response('', { status: 500 })), /expansion failed/);
  await assert.rejects(expandFriendScenePrompt('key', original, background, async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ camera: 'Front-facing' }) } }] })),
  /invalid filming direction/);
});

test('intro and scene prompts share plot-led indoor or outdoor settings, without the still image no-people constraint', () => {
  const plot = 'Friends open an old map beside a waterfall.';
  const background = promptTools.sceneBackgroundLock(plot);
  assert.match(background, /change only the camera directive/);
  assert.match(background, /location and environment defined by the intro picture prompt/);
  assert.match(background, /whether it is indoors, outdoors, natural, urban/);
  assert.match(background, /replace its background with this setting/);
  assert.doesNotMatch(background, /Always place the camera inside a physical establishment/);
  assert.doesNotMatch(background, /No humans or animals|environment-only|frame one|combined image/);
  assert.ok(promptTools.introImagePrompt(plot).includes(background.split('\n')[1]));
  assert.equal(client.introImageGenerationPrompt({ seed_text: plot }), promptTools.introImagePrompt(plot));
});
