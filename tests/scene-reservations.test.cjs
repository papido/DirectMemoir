const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

const firstUser = '10000000-0000-4000-8000-000000000001';
const secondUser = '20000000-0000-4000-8000-000000000002';
const roomId = '30000000-0000-4000-8000-000000000003';
const movieId = 'short-movie-1';

test('crew members can reserve different scenes early and only each owner can release theirs', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.story_rooms (
        id uuid primary key,
        created_by uuid not null,
        active_claim_scene_index int,
        active_claim_user_id uuid,
        active_claim_username text,
        active_claim_expires_at timestamptz
      );
      create table public.room_members (room_id uuid, user_id uuid);
      create table public.micro_scene_stories (room_id uuid, movie_id text);
      insert into public.story_rooms(id, created_by) values ('${roomId}', '${firstUser}');
      insert into public.room_members values ('${roomId}', '${secondUser}');
      insert into public.micro_scene_stories values ('${roomId}', '${movieId}');
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261008131500_scene_scoped_reservations.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261008141500_preserve_legacy_scene_one_reservations.sql', 'utf8'));

    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [firstUser]);
    const first = (await db.query(
      'select public.claim_scene_for_movie($1,$2,1,$3,$4) as result',
      [roomId, movieId, firstUser, 'First'],
    )).rows[0].result;
    assert.equal(first.success, true);

    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [secondUser]);
    const second = (await db.query(
      'select public.claim_scene_for_movie($1,$2,2,$3,$4) as result',
      [roomId, movieId, secondUser, 'Second'],
    )).rows[0].result;
    assert.equal(second.success, true);
    assert.equal(Object.keys(second.scene_claims).length, 2);

    const conflict = (await db.query(
      'select public.claim_scene_for_movie($1,$2,1,$3,$4) as result',
      [roomId, movieId, secondUser, 'Second'],
    )).rows[0].result;
    assert.equal(conflict.success, false);
    assert.equal(conflict.error, 'scene_already_claimed');

    const cannotRelease = (await db.query(
      'select public.release_scene_reservation($1,$2,1,$3) as result',
      [roomId, movieId, secondUser],
    )).rows[0].result;
    assert.equal(cannotRelease.success, false);
    assert.equal(cannotRelease.error, 'claim_not_owned');

    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [firstUser]);
    const released = (await db.query(
      'select public.release_scene_reservation($1,$2,1,$3) as result',
      [roomId, movieId, firstUser],
    )).rows[0].result;
    assert.equal(released.success, true);
    assert.deepEqual(Object.keys(released.scene_claims), [`${movieId}:2`]);

    await db.query(`update public.story_rooms
      set scene_claims = '{}', active_claim_scene_index = 1,
          active_claim_user_id = $1, active_claim_username = 'Legacy Director'
      where id = $2`, [firstUser, roomId]);
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [secondUser]);
    const migratedLegacyClaim = (await db.query(
      'select public.claim_scene_for_movie($1,$2,2,$3,$4) as result',
      [roomId, movieId, secondUser, 'Second'],
    )).rows[0].result;
    assert.equal(migratedLegacyClaim.success, true);
    assert.equal(migratedLegacyClaim.scene_claims[`${movieId}:1`].user_id, firstUser);
    assert.equal(migratedLegacyClaim.scene_claims[`${movieId}:1`].username, 'Legacy Director');

    await db.exec('set role service_role');
    await db.query(
      'select public.release_scene_reservation_after_generation($1,$2,2)',
      [roomId, movieId],
    );
    await db.query(
      'select public.release_scene_reservation_after_generation($1,$2,1)',
      [roomId, movieId],
    );
    await db.exec('reset role');
    const remaining = (await db.query('select scene_claims from public.story_rooms where id=$1', [roomId])).rows[0].scene_claims;
    assert.deepEqual(remaining, {});
  } finally {
    await db.close();
  }
});
