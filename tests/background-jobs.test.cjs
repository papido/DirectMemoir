const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');

const user = '10000000-0000-4000-8000-000000000001';
const other = '20000000-0000-4000-8000-000000000002';
const room = '30000000-0000-4000-8000-000000000003';
const id = '40000000-0000-4000-8000-000000000004';
const runner = '50000000-0000-4000-8000-000000000005';
const nextId = '60000000-0000-4000-8000-000000000006';
const migration = 'supabase/migrations/20261017092303_persistent_background_jobs.sql';

test('background jobs enforce owner reads, private input, atomic admission and a single runner', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth; CREATE SCHEMA moderation_private;
      GRANT USAGE ON SCHEMA auth, moderation_private TO authenticated, service_role;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      CREATE TABLE profiles(id uuid PRIMARY KEY);
      CREATE TABLE story_rooms(id uuid PRIMARY KEY, created_by uuid);
      CREATE TABLE room_members(room_id uuid, user_id uuid);
      CREATE TABLE micro_scene_stories(room_id uuid, movie_id text);
      CREATE FUNCTION moderation_private.room_available(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
      CREATE FUNCTION moderation_private.is_crew_member(uuid) RETURNS boolean LANGUAGE sql AS $$
        SELECT NOT coalesce(current_setting('test.membership_revoked',true),'false')::boolean $$;
      GRANT ALL ON profiles, story_rooms, room_members, micro_scene_stories TO service_role;
      GRANT INSERT, UPDATE ON micro_scene_stories TO authenticated;
    `);
    await db.exec(fs.readFileSync(migration, 'utf8'));
    await db.query('INSERT INTO profiles VALUES ($1),($2)', [user, other]);
    await db.query('INSERT INTO story_rooms VALUES ($1,$2)', [room, user]);
    await db.exec('SET ROLE service_role');
    const enqueue = async (jobId, actor = user, kind = 'scene', scene = 1) =>
      (await db.query(`SELECT (enqueue_background_job($1,$2,$3,'movie_1',$4,$5,'{"private":"input"}')).*`,
        [jobId, actor, room, kind, scene])).rows[0];
    assert.equal((await enqueue(id)).id, id);
    assert.equal((await enqueue(nextId)).id, id, 'reuse the active job instead of charging another render');
    await assert.rejects(enqueue(id, other), /original job/);
    await assert.rejects(enqueue(nextId, other), /crew member/);
    const claim = (jobId, worker) => db.query('SELECT * FROM claim_background_job($1,$2)', [jobId, worker]);
    assert.equal((await claim(id, runner)).rows.length, 1);
    assert.equal((await claim(id, other)).rows.length, 0, 'duplicate dispatch must not execute');
    assert.equal((await claim(id, runner)).rows.length, 1, 'infrastructure retry may resume the same runner');

    await db.exec('RESET ROLE; SET ROLE authenticated');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
    assert.equal((await db.query('SELECT id,status FROM background_jobs')).rows.length, 1);
    await assert.rejects(db.query('SELECT payload FROM background_jobs'), /permission denied/);
    await assert.rejects(db.query("UPDATE background_jobs SET status='succeeded'"), /permission denied/);
    await assert.rejects(claim(id, runner), /permission denied/);
    await assert.rejects(enqueue(nextId), /permission denied/);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [other]);
    assert.equal((await db.query('SELECT id FROM background_jobs')).rows.length, 0);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
    await db.exec("SELECT set_config('test.membership_revoked','true',false)");
    assert.equal((await db.query('SELECT id FROM background_jobs')).rows.length, 0);
    await db.exec("SELECT set_config('test.membership_revoked','false',false); RESET ROLE; SET ROLE service_role");

    await db.query("UPDATE background_jobs SET status='succeeded', result='{}' WHERE id=$1", [id]);
    assert.equal((await claim(id, runner)).rows.length, 0, 'a finished job is not executed again');
    await db.query("INSERT INTO micro_scene_stories(room_id,movie_id,final_cut) VALUES($1,'movie_1','{\"master_video_url\":\"saved.mp4\"}')", [room]);
    await db.exec('RESET ROLE; SET ROLE authenticated');
    await assert.rejects(db.query("UPDATE micro_scene_stories SET final_cut='{}'"), /only be saved by the media worker/);
    await assert.rejects(db.query("INSERT INTO micro_scene_stories(room_id,movie_id,final_cut) VALUES($1,'movie_2','{}')", [room]), /only be saved by the media worker/);
    await db.exec('RESET ROLE; SET ROLE service_role');
    await db.exec("UPDATE micro_scene_stories SET final_cut='{}'");
    const removed = (await db.query('SELECT status,result,payload FROM background_jobs WHERE id=$1', [id])).rows[0];
    assert.equal(removed.status, 'failed');
    assert.equal(removed.result, null, 'removed media cannot be restored through job replay');
    assert.deepEqual(removed.payload, {});

    const story = await enqueue(nextId, user, 'story', 0);
    assert.equal(story.id, nextId);
    assert.equal((await enqueue(runner, user, 'intro', 0)).id, nextId, 'image retry waits for the existing movie setup');
  } finally { await db.close(); }
});

function admissionFixture({ member = true, status = 'queued', generation = null, recoveryWins = true } = {}) {
  let handler;
  const dispatches = [];
  const jobs = [];
  const recoveries = [];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: user } }, error: null }) },
    from(table) {
      let updated;
      const query = { select: () => query, eq: () => query, in: () => query,
        update: (values) => { updated = values; recoveries.push(values); return query; },
        maybeSingle: async () => ({ data: updated ? (recoveryWins ? { id, ...updated } : null)
          : table === 'generation_jobs' ? generation
          : table === 'story_rooms' ? { id: room, created_by: other }
          : table === 'background_jobs' ? { id, room_id: room, movie_id: 'movie_1', kind: 'stitch', scene_index: 0,
            status, message: 'Working', result: { success: true } }
          : member ? { user_id: user } : null, error: null }) };
      return query;
    },
    async rpc(name, args) {
      if (name === 'get_moderation_access_for_user') return { data: true };
      jobs.push(args);
      return { data: { id, status, payload: { private: true }, result: { success: true } } };
    },
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/background-jobs/index.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports: {}, console, Response, Request, AbortSignal, crypto: require('node:crypto').webcrypto,
    require: () => ({ createClient: () => db }),
    fetch: async (url, options) => { dispatches.push(JSON.parse(options.body)); return Response.json({ success: true }); },
    Deno: { serve: (fn) => { handler = fn; }, env: { get: () => 'configured' } },
  });
  return { jobs, dispatches, recoveries, send: (poll = false) => handler(new Request('https://example.invalid', {
    method: 'POST', headers: { Authorization: 'Bearer actor-token' },
    body: JSON.stringify(poll ? { jobId: id } : { requestId: id, kind: 'stitch', payload: {
      roomId: room, movieId: 'movie_1', exportClean: true, isFinal: false,
    } }),
  })) };
}

test('job admission requires crew membership and only acknowledges a durable spawn', async () => {
  const rejected = admissionFixture({ member: false });
  assert.equal((await rejected.send()).status, 403);
  assert.equal(rejected.dispatches.length, 0);
  assert.equal(rejected.jobs.length, 0);
  const accepted = admissionFixture();
  const response = await accepted.send();
  assert.equal(response.status, 202);
  assert.equal((await response.json()).jobId, id);
  assert.equal(accepted.jobs[0].p_payload.exportClean, false);
  assert.equal(accepted.jobs[0].p_payload.isFinal, true);
  assert.equal('access_token' in accepted.jobs[0].p_payload, false);
  assert.equal(accepted.dispatches[0].access_token, 'actor-token');
  const completed = admissionFixture({ status: 'succeeded' });
  assert.equal((await completed.send()).status, 200);
  assert.equal(completed.dispatches.length, 0, 'completion is returned without spawning more work');
  const polling = admissionFixture({ status: 'running' });
  assert.equal((await polling.send(true)).status, 202);
  assert.equal(polling.jobs.length, 0, 'polling needs only the job ID, not the original screenshot payload');
  assert.equal(polling.dispatches.length, 0);
});

test('polling recovers a completed render after its background worker crashed without spawning work', async () => {
  const fixture = admissionFixture({ status: 'running', generation: {
    status: 'succeeded', response: { success: true, blockVideoUrl: 'saved-scene.mp4' },
  } });
  const response = await fixture.send(true);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).blockVideoUrl, 'saved-scene.mp4');
  assert.equal(fixture.dispatches.length, 0);
  assert.equal(fixture.jobs.length, 0);
  assert.equal(fixture.recoveries[0].status, 'succeeded');
});

test('recovery preserves a refund and cannot replay media after a concurrent removal', async () => {
  const refunded = admissionFixture({ status: 'running', generation: {
    status: 'refunded', response: { error: 'Timed out', code: 'generation_timeout_refunded' },
  } });
  const response = await refunded.send(true);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'generation_timeout_refunded');
  assert.equal(refunded.dispatches.length, 0);
  const removed = admissionFixture({ status: 'running', recoveryWins: false, generation: {
    status: 'succeeded', response: { success: true, blockVideoUrl: 'removed.mp4' },
  } });
  assert.equal((await (await removed.send(true)).json()).blockVideoUrl, undefined);
  assert.equal(removed.dispatches.length, 0);
});

function clientFixture(initialState, read, timers = { setTimeout, clearTimeout }) {
  const listeners = new Set();
  const appState = { currentState: initialState, addEventListener: (_event, callback) => {
    listeners.add(callback);
    return { remove: () => listeners.delete(callback) };
  } };
  let reads = 0;
  const invocations = [];
  const db = {
    auth: { getSession: async () => ({ data: { session: { expires_at: Math.floor(Date.now() / 1000) + 3600 } } }) },
    functions: { invoke: async (name, options) => { invocations.push([name, options.body]); return { data: { jobId: id } }; } },
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: () => read(++reads),
        order: () => query, limit: () => query, abortSignal: (signal) => read(++reads, signal) };
      return query;
    },
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/backgroundJobs.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, console, ...timers, AbortController,
    require: (path) => path === 'react-native' ? { AppState: appState, Platform: { OS: 'ios' } } : { supabase: db } });
  return { service: exports, invocations, reads: () => reads, emit: (state) => {
    appState.currentState = state;
    [...listeners].forEach((callback) => callback(state));
  } };
}

test('a stalled status refresh times out and the next refresh can read the confirmed result', async () => {
  let timeout;
  let signal;
  const fixture = clientFixture('active', (attempt, nextSignal) => {
    signal = nextSignal;
    return attempt === 1 ? new Promise(() => {})
      : Promise.resolve({ data: [{ id, status: 'succeeded', result: { blockVideoUrl: 'scene.mp4' } }] });
  }, { setTimeout: (callback) => { timeout = callback; return 1; }, clearTimeout: () => {} });
  const pending = fixture.service.listBackgroundJobs(room);
  timeout();
  await assert.rejects(pending, /status check timed out/);
  assert.equal(signal.aborted, true);
  const jobs = await fixture.service.listBackgroundJobs(room);
  assert.equal(jobs[0].result.blockVideoUrl, 'scene.mp4');
  assert.equal(fixture.reads(), 2);
});

test('a suspended client reads the saved result when returning to the app', async () => {
  const fixture = clientFixture('background', () => Promise.resolve({ data: { status: 'succeeded', result: { story: 'saved story' } } }));
  const pending = fixture.service.waitForBackgroundJob(id);
  assert.equal(fixture.reads(), 0, 'the phone does not need to poll while suspended');
  fixture.emit('active');
  assert.equal((await pending).story, 'saved story');
  assert.equal(fixture.reads(), 1);
});

test('returning to the app replaces a native request that never settled', async () => {
  const fixture = clientFixture('active', (attempt) => attempt === 1 ? new Promise(() => {})
    : Promise.resolve({ data: { status: 'succeeded', result: { story: 'completed while away' } } }));
  const pending = fixture.service.waitForBackgroundJob(id);
  assert.equal(fixture.reads(), 1);
  fixture.emit('background');
  fixture.emit('active');
  assert.equal((await pending).story, 'completed while away');
  assert.equal(fixture.reads(), 2);
});

test('story submission returns its durable job ID before story generation finishes', async () => {
  const fixture = clientFixture('active', () => { throw new Error('submission must not wait for a result'); });
  let changed = 0;
  const unsubscribe = fixture.service.subscribeToBackgroundJobUpdates(() => changed++);
  assert.equal(await fixture.service.enqueueBackgroundJob('story', { roomId: room, movieId: 'movie_1' }), id);
  assert.equal(fixture.reads(), 0);
  assert.equal(fixture.invocations[0][0], 'background-jobs');
  assert.equal(changed, 1);
  unsubscribe();
});
