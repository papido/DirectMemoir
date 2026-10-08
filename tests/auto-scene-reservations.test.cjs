const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

const host = '10000000-0000-4000-8000-000000000001';
const creator = '20000000-0000-4000-8000-000000000002';
const third = '30000000-0000-4000-8000-000000000003';
const outsider = '40000000-0000-4000-8000-000000000004';
const room = '50000000-0000-4000-8000-000000000005';

async function database() {
  const db = new PGlite();
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.profiles (id uuid primary key, username text);
      create table public.story_rooms (
        id uuid primary key,
        created_by uuid not null,
        active_claim_scene_index int,
        active_claim_user_id uuid,
        active_claim_username text,
        active_claim_expires_at timestamptz
      );
      create table public.room_members (room_id uuid, user_id uuid, joined_at timestamptz);
      create table public.micro_scene_stories (
        room_id uuid, movie_id text, scene_clips jsonb default '{}'::jsonb,
        created_at timestamptz not null default now(),
        primary key (room_id, movie_id)
      );
      create table public.generation_jobs (room_id uuid, status text);
      insert into public.profiles values
        ('${host}', 'Host'), ('${creator}', 'MovieMaker'),
        ('${third}', 'Third'), ('${outsider}', 'Outsider');
      insert into public.story_rooms(id, created_by) values ('${room}', '${host}');
      insert into public.room_members values
        ('${room}', '${host}', '2026-01-01'),
        ('${room}', '${creator}', '2026-01-02'),
        ('${room}', '${third}', '2026-01-03');
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261008131500_scene_scoped_reservations.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261008141500_preserve_legacy_scene_one_reservations.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261008150000_auto_reserve_movie_scenes.sql', 'utf8'));
    return db;
}

test('movie creation atomically rotates scene reservations from the movie creator and deletion clears them', async () => {
  const db = await database();
  try {
    await db.exec(fs.readFileSync('supabase/migrations/20261008150100_reset_reused_movie_reservations.sql', 'utf8'));

    await assert.rejects(
      db.query('insert into public.micro_scene_stories(room_id,movie_id,created_by) values ($1,$2,$3)',
        [room, 'unauthorized', outsider]),
      /Movie creator must be a crew member/,
    );
    await db.query('insert into public.micro_scene_stories(room_id,movie_id,created_by) values ($1,$2,$3)',
      [room, 'movie_one', creator]);
    const claims = (await db.query('select scene_claims from public.story_rooms where id=$1', [room]))
      .rows[0].scene_claims;
    assert.deepEqual([1, 2, 3, 4].map((scene) => claims[`movie_one:${scene}`].user_id),
      [creator, host, third, creator]);
    assert.equal(claims['movie_one:1'].username, 'MovieMaker');

    await db.query('delete from public.room_members where room_id=$1 and user_id=$2',
      [room, creator]);
    const reassigned = (await db.query('select scene_claims from public.story_rooms where id=$1', [room]))
      .rows[0].scene_claims;
    assert.equal(reassigned['movie_one:1'].user_id, host);
    assert.equal(reassigned['movie_one:4'].user_id, third);
    assert.equal(reassigned['movie_one:2'].user_id, host);

    await db.query('insert into public.micro_scene_stories(room_id,movie_id,created_by) values ($1,$2,$3)',
      [room, 'movie_two', host]);
    await db.query('delete from public.micro_scene_stories where room_id=$1 and movie_id=$2',
      [room, 'movie_one']);
    const remaining = (await db.query('select scene_claims from public.story_rooms where id=$1', [room]))
      .rows[0].scene_claims;
    assert.equal(Object.keys(remaining).length, 4);
    assert.equal(remaining['movie_two:1'].user_id, host);
  } finally {
    await db.close();
  }
});

test('reused movie IDs replace leftover claims, and repair preserves fresh claims, clips and live renders', async () => {
  const db = await database();
  try {
    const stale = (user_id) => ({ user_id, username: 'Old director', reserved_at: '2025-01-01T00:00:00Z' });
    await db.query('update public.story_rooms set scene_claims=$1 where id=$2', [JSON.stringify({
      'reused:1': stale(third), 'reused:3': stale(host), 'reused:4': stale(host),
      'another_movie:2': stale(host),
    }), room]);
    await db.query('insert into public.micro_scene_stories(room_id,movie_id,created_by,scene_clips) values ($1,$2,$3,$4)',
      [room, 'reused', creator, JSON.stringify({ '1': { clip_video_url: 'https://example.invalid/completed.mp4' } })]);
    // Reproduce the old trigger keeping these claims from the previous movie.
    let claims = (await db.query('select scene_claims from public.story_rooms where id=$1', [room])).rows[0].scene_claims;
    assert.equal(claims['reused:3'].user_id, host);
    claims['reused:2'] = { user_id: third, username: 'Fresh director', reserved_at: new Date().toISOString() };
    await db.query('update public.story_rooms set scene_claims=$1 where id=$2', [JSON.stringify(claims), room]);
    await db.query("insert into public.generation_jobs values ($1,'reserved')", [room]);
    const fix = fs.readFileSync('supabase/migrations/20261008150100_reset_reused_movie_reservations.sql', 'utf8');
    await db.exec(fix);
    assert.deepEqual((await db.query('select scene_claims from public.story_rooms where id=$1', [room])).rows[0].scene_claims, claims);
    await db.exec('delete from public.generation_jobs');
    await db.exec(fix);
    const repaired = (await db.query('select scene_claims from public.story_rooms where id=$1', [room])).rows[0].scene_claims;
    assert.deepEqual(repaired['reused:1'], claims['reused:1']); // Completed clip.
    assert.deepEqual(repaired['reused:2'], claims['reused:2']); // Fresh claim.
    assert.equal(repaired['reused:3'].user_id, third);
    assert.equal(repaired['reused:4'].user_id, creator);
    assert.deepEqual(repaired['another_movie:2'], claims['another_movie:2']);

    repaired['new_movie:3'] = stale(host);
    await db.query('update public.story_rooms set scene_claims=$1 where id=$2', [JSON.stringify(repaired), room]);
    await db.query('insert into public.micro_scene_stories(room_id,movie_id,created_by) values ($1,$2,$3)',
      [room, 'new_movie', creator]);
    const fresh = (await db.query('select scene_claims from public.story_rooms where id=$1', [room])).rows[0].scene_claims;
    assert.deepEqual([1,2,3,4].map(scene => fresh[`new_movie:${scene}`].user_id), [creator,host,third,creator]);
    assert.deepEqual(fresh['another_movie:2'], claims['another_movie:2']);
  } finally {
    await db.close();
  }
});
