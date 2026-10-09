// Runs against an isolated in-memory PostgreSQL database; never connects to Supabase.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

test('new email, guest, and OAuth accounts receive no free credits', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users (
        id uuid primary key,
        raw_user_meta_data jsonb not null default '{}',
        is_anonymous boolean not null default false,
        created_at timestamptz not null default now()
      );
      create function auth.uid() returns uuid language sql as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (
        id uuid primary key references auth.users(id),
        username text,
        avatar_url text,
        credits_balance int not null default 4 check (credits_balance >= 0),
        device_id text,
        created_at timestamptz not null default now()
      );
      create table public.device_welcome_claims (
        device_id text primary key,
        user_id uuid references auth.users(id) on delete set null,
        credits_remaining int not null default 4,
        claimed_at timestamptz not null default now()
      );
    `);

    await db.exec(fs.readFileSync(
      'supabase/migrations/20261009130000_disable_signup_and_invite_credit_grants.sql', 'utf8'));
    // The trigger is installed by the project’s initial schema; create it after
    // the function exists in this isolated fixture.
    await db.exec(`
      create trigger on_auth_user_created after insert on auth.users
        for each row execute function public.handle_new_user();
    `);

    const first = '00000000-0000-4000-8000-000000000001';
    const second = '00000000-0000-4000-8000-000000000002';
    const oauthFirst = '00000000-0000-4000-8000-000000000003';
    const oauthSecond = '00000000-0000-4000-8000-000000000004';
    const guest = '00000000-0000-4000-8000-000000000005';

    await db.query(`insert into auth.users(id, raw_user_meta_data) values
      ($1, '{"device_id":"device-a"}'),
      ($2, '{"device_id":"device-a"}')`, [first, second]);
    await db.query(
      `insert into auth.users(id, is_anonymous, raw_user_meta_data)
       values ($1, true, '{"device_id":"device-c"}')`, [guest]);
    assert.deepEqual((await db.query(
      'select credits_balance from profiles order by id')).rows.map((row) => row.credits_balance), [0, 0, 0]);
    assert.deepEqual((await db.query(
      'select credits_remaining from device_welcome_claims order by device_id')).rows.map((row) => row.credits_remaining), [0, 0]);

    // OAuth has no device ID at auth.users insert time; the first authenticated
    // device sync records the device but does not create a welcome grant.
    await db.query('insert into auth.users(id) values ($1), ($2)', [oauthFirst, oauthSecond]);
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [oauthFirst]);
    assert.equal((await db.query(
      'select public.claim_or_sync_device_credits($1, $2, 4) as balance', ['device-b', oauthFirst])).rows[0].balance, 0);
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [oauthSecond]);
    assert.equal((await db.query(
      'select public.claim_or_sync_device_credits($1, $2, 4) as balance', ['device-b', oauthSecond])).rows[0].balance, 0);
    assert.equal((await db.query(
      'select credits_balance from profiles where id = $1', [oauthSecond])).rows[0].credits_balance, 0);

    // Joining a crew or syncing a device must not erase credits already owned
    // by an existing account, and client-provided balances are ignored.
    await db.query('update public.profiles set credits_balance = 7 where id = $1', [first]);
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [first]);
    assert.equal((await db.query(
      'select public.claim_or_sync_device_credits($1, $2, 400) as balance', ['another-device', first])).rows[0].balance, 7);
  } finally {
    await db.close();
  }
});
