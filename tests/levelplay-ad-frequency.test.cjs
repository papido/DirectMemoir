const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const user = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
async function setup() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table profiles(id uuid primary key, credits_balance int not null default 0 check(credits_balance>=0));
    grant select,update on profiles to service_role;`);
  for (const suffix of ['_levelplay_rewards_and_remove_credit_transfers.sql', '_levelplay_revenue_progress.sql', '_levelplay_ad_frequency_limits.sql']) {
    const name = fs.readdirSync('supabase/migrations').find(file => file.endsWith(suffix));
    await db.exec(fs.readFileSync(`supabase/migrations/${name}`, 'utf8'));
  }
  await db.query('insert into profiles(id) values ($1),($2)', [user, other]);
  return db;
}
const action = async (db, name, id = null, event = null, owner = user) =>
  (await db.query(`select levelplay_reward_action($1,$2,$3,'app','unit','EarnCredit',$4,'revenue-v2') as value`,
    [owner, name, id, event])).rows[0].value;
// Advance only fixture deadlines; tests never sleep through real ad timers.
const expire = db => db.exec(`update levelplay_ad_pacing set
  next_ad_at=clock_timestamp()-interval '1 second', cooldown_until=clock_timestamp()-interval '1 second'`);
const remaining = state => Date.parse(state.adNextAllowedAt) - Date.parse(state.serverNow);

test('20 starts maximum per UTC day, with a ten-minute cooldown after every fifth completion', async () => {
  const db = await setup();
  try {
    for (let i = 1; i <= 20; i++) {
      const started = await action(db, 'start');
      assert.equal(started.adDailyLimit, 20);
      assert.equal(started.adRemaining, 20 - i);
      await assert.rejects(action(db, 'start'), i === 20 ? /Daily ad limit/ : /awaiting confirmation/);
      await action(db, 'close', started.adAttemptId);
      const done = await action(db, 'verify', started.adAttemptId, `event-${i}`);
      assert.equal(done.balance, 0, 'provider confirmation alone must not grant revenue credits');
      assert.equal(done.adBatchCompleted, i % 5);
      assert.equal(done.adPendingId, null);
      assert.equal(done.adRevenuePending, i);
      assert.ok(remaining(done) > (i % 5 === 0 ? 590000 : 10000));
      assert.ok(remaining(done) <= (i % 5 === 0 ? 600000 : 15000));
      assert.equal(!!done.adCooldownUntil, i % 5 === 0);
      if (i < 20) await assert.rejects(action(db, 'start'), i % 5 === 0 ? /cooldown/ : /15 seconds/);
      await expire(db);
    }
    await assert.rejects(action(db, 'start'), /Daily ad limit/);
    // Resetting the UTC budget does not reset an active pacing break.
    await db.exec(`update levelplay_reward_attempts set reward_day=reward_day-1;
      update levelplay_ad_pacing set next_ad_at=clock_timestamp()+interval '10 minutes',
      cooldown_until=clock_timestamp()+interval '10 minutes' where user_id='${user}'`);
    assert.equal((await action(db, 'status')).adRemaining, 20);
    await assert.rejects(action(db, 'start'), /cooldown/);
    await expire(db);
    assert.equal((await action(db, 'start')).adRemaining, 19);
  } finally { await db.close(); }
});

test('closure and signed completion in either order start the wait; duplicate events never restart it', async () => {
  const db = await setup();
  try {
    const id = (await action(db, 'start')).adAttemptId;
    const verified = await action(db, 'verify', id, 'event-1');
    assert.equal(verified.adPendingId, id, 'a still-open rewarded ad must block another start');
    await expire(db);
    await assert.rejects(action(db, 'start'), /awaiting confirmation or closure/);
    const closed = await action(db, 'close', id);
    assert.equal(closed.adPendingId, null);
    assert.ok(remaining(closed) > 10000);
    const duplicate = await action(db, 'verify', id, 'event-1');
    const repeatedClose = await action(db, 'close', id);
    assert.equal(duplicate.adNextAllowedAt, closed.adNextAllowedAt);
    assert.equal(repeatedClose.adNextAllowedAt, closed.adNextAllowedAt);
    assert.equal(repeatedClose.adBatchCompleted, 1);
    await expire(db);
    for (let i = 2; i <= 5; i++) {
      const next = (await action(db, 'start')).adAttemptId;
      const done = await action(db, 'verify', next, `event-${i}`);
      if (i === 5) {
        await expire(db);
        const ended = await action(db, 'close', next);
        assert.ok(remaining(ended) > 590000, 'the fifth close must impose 10 minutes, not 15 seconds');
        assert.ok(ended.adCooldownUntil);
        assert.equal((await action(db, 'verify', next, `event-${i}`)).adNextAllowedAt, ended.adNextAllowedAt);
        assert.equal((await action(db, 'close', next)).adNextAllowedAt, ended.adNextAllowedAt);
      } else {
        await action(db, 'close', next);
        await expire(db);
      }
      assert.equal(done.adBatchCompleted, i % 5);
    }
  } finally { await db.close(); }
});

test('display failures release a slot; skipped or abandoned starts keep their slot and do not count as completions', async () => {
  const db = await setup();
  try {
    const failed = (await action(db, 'start')).adAttemptId;
    assert.equal((await action(db, 'cancel', failed)).adRemaining, 20);
    assert.equal((await action(db, 'close', failed)).adNextAllowedAt, null);
    await assert.rejects(action(db, 'verify', failed, 'failed'), /cancelled/);
    const skipped = (await action(db, 'start')).adAttemptId;
    const closed = await action(db, 'close', skipped);
    assert.equal(closed.adRemaining, 19);
    assert.equal(closed.adBatchCompleted, 0);
    assert.equal((await action(db, 'cancel', skipped)).adRemaining, 19);
    await expire(db);
    await assert.rejects(action(db, 'start'), /awaiting confirmation/);
    await db.query("update levelplay_reward_attempts set created_at=created_at-interval '11 minutes' where id=$1", [skipped]);
    assert.equal((await action(db, 'status')).adPendingId, null);
    const next = (await action(db, 'start')).adAttemptId;
    assert.equal((await action(db, 'verify', skipped, 'late')).adBatchCompleted, 1);
    await action(db, 'close', next);
    assert.equal((await action(db, 'verify', next, 'next')).adBatchCompleted, 2);
    assert.equal((await action(db, 'status')).adRemaining, 18);
  } finally { await db.close(); }
});

test('pacing and quota persist per account, serialize starts, and remain inaccessible to clients', async () => {
  const db = await setup();
  try {
    const results = await Promise.allSettled([action(db, 'start'), action(db, 'start')]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const id = results.find(r => r.status === 'fulfilled').value.adAttemptId;
    await assert.rejects(action(db, 'close', id, null, other), /no rows/);
    await action(db, 'close', id);
    const state = await action(db, 'verify', id, 'event');
    const refreshed = await action(db, 'status');
    assert.equal(refreshed.adNextAllowedAt, state.adNextAllowedAt);
    assert.equal(refreshed.adBatchCompleted, 1);
    assert.equal((await action(db, 'status', null, null, other)).adNextAllowedAt, null);
    const permissions = (await db.query(`select
      has_table_privilege('authenticated','levelplay_ad_pacing','SELECT') as reads,
      has_table_privilege('authenticated','levelplay_ad_pacing','UPDATE') as writes,
      has_function_privilege('anon','public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text)','EXECUTE') as anon,
      has_function_privilege('authenticated','public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text)','EXECUTE') as client,
      has_function_privilege('service_role','public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text)','EXECUTE') as server,
      (select relrowsecurity from pg_class where oid='public.levelplay_ad_pacing'::regclass) as rls`)).rows[0];
    assert.deepEqual(permissions, { reads: false, writes: false, anon: false, client: false, server: true, rls: true });
    await db.exec('set role service_role');
    assert.equal((await action(db, 'status')).adBatchCompleted, 1);
    await db.exec('reset role');
    await db.query('delete from profiles where id=$1', [user]);
    assert.equal((await db.query('select * from levelplay_ad_pacing where user_id=$1', [user])).rows.length, 0);
    assert.equal((await db.query('select event_id from levelplay_reward_attempts where id=$1', [id])).rows[0].event_id, 'event');
  } finally { await db.close(); }
});

test('old fixed-reward reservations keep their promised credit while using the new pacing rules', async () => {
  const db = await setup();
  try {
    const started = (await db.query(`select levelplay_reward_action($1,'start',null,'app','unit','EarnCredit') as value`, [user])).rows[0].value;
    await action(db, 'close', started.adAttemptId);
    const done = await action(db, 'verify', started.adAttemptId, 'old-fixed');
    assert.equal(done.granted, true);
    assert.equal(done.balance, 1);
    assert.equal(done.adBatchCompleted, 1);
    assert.ok(remaining(done) > 10000);
    assert.equal((await action(db, 'verify', started.adAttemptId, 'old-fixed')).balance, 1);
  } finally { await db.close(); }
});
