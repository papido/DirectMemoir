// NODE_PATH=/tmp/directmemoir-credit-tests/node_modules node --test tests/revenuecat-migration.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
test('purchase ledger grants once and rolls back failures atomically', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
      create table public.profiles(id uuid primary key, rc_customer_id text unique, credits_balance int not null default 2);`);
    await db.exec(fs.readFileSync('supabase/migrations/20260923082352_revenuecat_verified_credit_grants.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20260923162923_revenuecat_product_id_aliases.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261027000000_add_two_credit_product.sql', 'utf8'));
    const user = '00000000-0000-4000-8000-000000000001';
    await db.query('insert into profiles(id) values ($1)', [user]);
    const grant = (id, tx, customer = user, product = 'directmemoir_4_credits') => db.query(
      `select public.grant_revenuecat_purchase($1,'app','APP_STORE','PRODUCTION',$2,$3,$4) as result`, [id,tx,customer,product]);
    assert.equal((await grant('event1','tx1',user,'4cred')).rows[0].result.granted, true);
    assert.equal((await grant('event1','tx1')).rows[0].result.duplicate, true);
    assert.equal((await grant('event2','tx1')).rows[0].result.duplicate, true);
    assert.equal((await db.query('select credits_balance from profiles')).rows[0].credits_balance, 6);
    assert.equal((await grant('event-alias-7','tx-alias-7',user,'7cred')).rows[0].result.credits, 7);
    assert.equal((await grant('event-alias-16','tx-alias-16',user,'16cred')).rows[0].result.credits, 16);
    assert.equal((await grant('event-two-ios','tx-two-ios',user,'directmemoir_2_credits')).rows[0].result.credits, 2);
    assert.equal((await grant('event-two-android','tx-two-android',user,'2cred')).rows[0].result.credits, 2);
    await assert.rejects(grant('event3','tx3','missing-user'));
    await assert.rejects(grant('event4','tx4',user,'unknown'));
    assert.equal((await db.query('select count(*)::int as count from revenuecat_credit_grants')).rows[0].count, 5);
    assert.equal((await grant('event3','tx3')).rows[0].result.granted, true);
    assert.equal((await db.query('select credits_balance from profiles')).rows[0].credits_balance, 37);
    const permissions = await db.query(`select
      has_function_privilege('authenticated', 'public.grant_revenuecat_purchase(text,text,text,text,text,text,text)', 'EXECUTE') as client,
      has_function_privilege('service_role', 'public.grant_revenuecat_purchase(text,text,text,text,text,text,text)', 'EXECUTE') as server,
      has_table_privilege('authenticated', 'public.revenuecat_credit_grants', 'INSERT') as client_insert`);
    assert.deepEqual(permissions.rows[0], { client: false, server: true, client_insert: false });
    await db.query('delete from profiles where id=$1', [user]);
    assert.equal((await grant('event5','tx1')).rows[0].result.duplicate, true);
  } finally { await db.close(); }
});
