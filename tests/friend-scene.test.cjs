const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const migration = fs.readFileSync('supabase/migrations/20261008045759_friend_scene_and_four_member_crews.sql', 'utf8');
const room = '30000000-0000-4000-8000-000000000003';
const people = Array.from({ length: 5 }, (_, index) => `${index + 1}0000000-0000-4000-8000-000000000001`);

async function database() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table profiles(id uuid primary key, username text, avatar_url text);
    create table story_rooms(
      id uuid primary key, created_by uuid, legacy_code text, created_at timestamptz default now(),
      status text default 'lobby', turn_order uuid[] default '{}', project_type text default 'micro_scene',
      active_claim_user_id uuid, active_claim_username text, active_claim_scene_index int,
      active_claim_expires_at timestamptz, video_expires_at timestamptz, block_video_urls text[] default '{}', final_video_url text,
      constraint story_rooms_project_type_check check(project_type in ('micro_scene', 'friends_highlights'))
    );
    create table room_members(room_id uuid not null, user_id uuid not null, unique(room_id, user_id));
    create table micro_scene_stories(room_id uuid, movie_id text, primary key(room_id, movie_id));
    create table story_turns(room_id uuid, clip_video_url text, watermarked_clip_url text, shot_1_video_url text, shot_2_video_url text);
  `);
  await db.exec(fs.readFileSync('supabase/migrations/20260930102547_retire_friends_highlights_creation.sql', 'utf8'));
  await db.exec(migration);
  return db;
}

test('four crew members can join; the fifth is rejected by RPC and direct writes', async () => {
  const db = await database();
  try {
    await db.query('insert into story_rooms(id,created_by) values($1,$2)', [room, people[0]]);
    for (const person of people.slice(0, 4)) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [person]);
      const result = await db.query('select join_room_v2($1,$2) as result', [room, person]);
      assert.equal(result.rows[0].result.success, true);
    }
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [people[4]]);
    assert.equal((await db.query('select join_room_v2($1,$2) as result', [room, people[4]])).rows[0].result.error, 'crew_limit_reached');
    await assert.rejects(db.query('insert into room_members values($1,$2)', [room, people[4]]), /maximum limit of 4/);
    await db.query('insert into room_members values($1,$2) on conflict do nothing', [room, people[0]]);
    assert.equal((await db.query('select count(*)::int as count from room_members')).rows[0].count, 4);
  } finally { await db.close(); }
});

test('Friend-Scene persists its format and clips; any card requires an authenticated crew claim', async () => {
  const db = await database();
  try {
    await db.query("insert into story_rooms(id,created_by,project_type) values($1,$2,'friend_scene')", [room, people[0]]);
    await db.query('insert into room_members values($1,$2)', [room, people[1]]);
    await db.query("insert into micro_scene_stories(room_id,movie_id,project_type,scene_clips) values($1,'friend','friend_scene',$2)", [room, JSON.stringify({ 4: { clip_video_url: 'scene4.mp4' } })]);
    await db.query("insert into micro_scene_stories(room_id,movie_id) values($1,'legacy')", [room]);
    assert.equal((await db.query("select project_type from micro_scene_stories where movie_id='legacy'")).rows[0].project_type, 'micro_scene');
    await assert.rejects(db.query("update micro_scene_stories set project_type='invalid'"), /check constraint/);
    await assert.rejects(db.query("update story_rooms set project_type='friends_highlights'"), /Choose Micro-Scene or Friend-Scene/);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [people[1]]);
    assert.equal((await db.query("select claim_scene($1,4,$2,'Friend') as result", [room, people[1]])).rows[0].result.success, true);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [people[0]]);
    assert.equal((await db.query("select claim_scene($1,1,$2,'Host') as result", [room, people[0]])).rows[0].result.error, 'scene_already_claimed');
    await assert.rejects(db.query('select claim_scene($1,1,$2)', [room, people[1]]), /Unauthorized/);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [people[4]]);
    await assert.rejects(db.query('select claim_scene($1,2,$2)', [room, people[4]]), /Crew membership required/);
    await db.query("update story_rooms set active_claim_expires_at=now()-interval '1 minute'");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [people[0]]);
    assert.equal((await db.query("select claim_scene($1,2,$2,'Host') as result", [room, people[0]])).rows[0].result.success, true);
    await db.query("update story_rooms set video_expires_at=now()-interval '1 day', block_video_urls=array['scene.mp4'], final_video_url='https://media.example/master_film_1.mp4'");
    await db.query('select * from cleanup_expired_videos()');
    assert.deepEqual((await db.query("select scene_clips from micro_scene_stories where movie_id='friend'")).rows[0].scene_clips, {});
    assert.match((await db.query('select final_video_url from story_rooms')).rows[0].final_video_url, /master_film/);
  } finally { await db.close(); }
});
