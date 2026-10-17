const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

test('authenticated profile reads recover without exposing blocked profiles or block records', async () => {
  const db = new PGlite();
  const reader = '10000000-0000-4000-8000-000000000001';
  const blocked = '20000000-0000-4000-8000-000000000002';
  const other = '30000000-0000-4000-8000-000000000003';
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE SCHEMA auth;
      CREATE SCHEMA moderation_private;
      GRANT USAGE ON SCHEMA auth, moderation_private TO authenticated;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
        SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      CREATE TABLE public.profiles(id uuid PRIMARY KEY, username text);
      CREATE TABLE public.user_blocks(blocker_id uuid, blocked_id uuid,
        PRIMARY KEY(blocker_id, blocked_id));
      ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
      CREATE POLICY baseline_profiles ON public.profiles FOR SELECT USING (true);
      GRANT SELECT ON public.profiles TO authenticated;
      INSERT INTO public.profiles VALUES
        ('${reader}', 'Reader'), ('${blocked}', 'Blocked'), ('${other}', 'Other');
      -- Only exercise the profile policy here; unrelated crew RPC tables are
      -- deliberately absent, so defer validation of their function bodies.
      SET check_function_bodies = off;
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261016120000_block_users_with_crew_removal.sql', 'utf8'));
    await db.exec('SET check_function_bodies = on');
    await db.query('INSERT INTO public.user_blocks VALUES ($1, $2, true), ($1, $3, false)',
      [reader, blocked, other]);
    const asUser = async (id) => {
      await db.exec('RESET ROLE');
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]);
      await db.exec('SET ROLE authenticated');
    };
    await asUser(reader);
    await assert.rejects(
      db.query('SELECT * FROM public.profiles WHERE id = $1', [reader]),
      /permission denied for function users_blocked/,
    );
    await db.exec('RESET ROLE');
    await db.exec(fs.readFileSync('supabase/migrations/20261016163721_restore_profile_block_policy_execute.sql', 'utf8'));
    await asUser(reader);
    assert.deepEqual((await db.query('SELECT id FROM public.profiles ORDER BY id')).rows.map(row => row.id),
      [reader, other]);
    await assert.rejects(db.query('SELECT * FROM public.user_blocks'), /permission denied/);
    await asUser(blocked);
    assert.deepEqual((await db.query('SELECT id FROM public.profiles ORDER BY id')).rows.map(row => row.id),
      [blocked, other]);
    await db.exec('RESET ROLE');
    const privileges = await db.query(`SELECT
      has_function_privilege('authenticated', 'moderation_private.users_blocked(uuid,uuid)', 'EXECUTE') AS authenticated,
      has_function_privilege('anon', 'moderation_private.users_blocked(uuid,uuid)', 'EXECUTE') AS anon,
      has_function_privilege('authenticated', 'moderation_private.lock_block_user(uuid)', 'EXECUTE') AS lock_helper
    `);
    assert.deepEqual(privileges.rows[0], { authenticated: true, anon: false, lock_helper: false });
  } finally {
    await db.close();
  }
});
