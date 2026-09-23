// Uses an isolated in-memory PostgreSQL database; never connects to Supabase.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

test('signup grants two once; devices and reinstalls preserve server balances', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
      create function auth.uid() returns uuid language sql as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (
        id uuid primary key references auth.users(id), username text unique,
        avatar_url text, credits_balance int not null default 2 check (credits_balance >= 0),
        rc_customer_id text unique, created_at timestamptz default now()
      );
    `);
    const initial = fs.readFileSync('supabase/migrations/20260826000000_cinerelay_init.sql', 'utf8');
    const trigger = initial.slice(initial.indexOf('create or replace function public.handle_new_user()'), initial.indexOf('-- 2. Join Room Helper RPC'));
    await db.exec(trigger);
    await db.exec(fs.readFileSync('supabase/migrations/20260902000000_device_welcome_claims.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20260923073046_fix_credits_persistence_on_reinstall.sql', 'utf8'));
    const id = '00000000-0000-4000-8000-000000000001';
    const other = '10000000-0000-4000-8000-000000000002';
    await db.query('insert into auth.users(id) values ($1), ($2)', [id, other]);
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    const claim = async (device, local = 20, user = id) =>
      (await db.query('select public.claim_or_sync_device_credits($1, $2, $3) as balance', [device, user, local])).rows[0].balance;
    assert.equal(await claim('first-install'), 2);
    for (const balance of [20, 2, 1, 0]) {
      await db.query('update public.profiles set credits_balance = $1 where id = $2', [balance, id]);
      for (const device of ['first-install', `reinstall-${balance}`, '', null]) {
        assert.equal(await claim(device, 1000), balance);
        assert.equal(await claim(device, 0), balance);
      }
    }
    await db.query('update public.profiles set credits_balance = 20 where id = $1', [id]);
    await db.query('select public.deduct_film_credit($1)', [id]);
    assert.equal(await claim('fresh-install-after-spend'), 19);
    assert.equal((await db.query('select credits_balance from profiles where id = $1', [id])).rows[0].credits_balance, 19);
    await assert.rejects(claim('forged-device', 2, other), /another user's credits/);
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await assert.rejects(claim('unauthenticated'), /another user's credits/);
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [other]);
    assert.equal(await claim('first-install', 1000, other), 2);
    await db.query('delete from public.profiles where id = $1', [other]);
    assert.equal(await claim('missing-profile', 0, other), 2);
    assert.equal((await db.query('select credits_balance from profiles where id = $1', [other])).rows[0].credits_balance, 2);
    const permissions = await db.query(`select
      has_function_privilege('anon', 'public.claim_or_sync_device_credits(text,uuid,integer)', 'EXECUTE') as anon,
      has_function_privilege('authenticated', 'public.claim_or_sync_device_credits(text,uuid,integer)', 'EXECUTE') as authenticated`);
    assert.deepEqual(permissions.rows[0], { anon: false, authenticated: true });
  } finally {
    await db.close();
  }
});
