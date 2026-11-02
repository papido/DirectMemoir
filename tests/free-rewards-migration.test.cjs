const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const migration = fs.readdirSync('supabase/migrations').find(name => name.endsWith('_verified_free_rewards.sql'));
const user = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
test('all tiers can open offer rewards after cutover and new video attempts are disabled', async () => {
  const db = await setup();
  try {
    const cutover = fs.readdirSync('supabase/migrations').find(name => name.endsWith('_all_tiers_offer_rewards.sql'));
    await db.exec(fs.readFileSync(`supabase/migrations/${cutover}`, 'utf8'));
    for (const [country,tier] of [['US',1],['MY',2],['IN',3]]) {
      await ad(db,'geo',null,null,user,country,tier);
      await db.query('update free_reward_accounts set last_provider_open_at=null where user_id=$1',[user]);
      assert.equal((await ad(db,'provider_open')).tier,tier);
      await assert.rejects(ad(db,'start'), /retired/);
    }
    assert.equal((await offer(db,'cpx','tier-one-survey',130000)).credits,1);
  } finally { await db.close(); }
});
test('offer rewards no longer require country or tier classification', async () => {
  const db = await setup();
  try {
    const cutover = fs.readdirSync('supabase/migrations').find(name => name.endsWith('_all_tiers_offer_rewards.sql'));
    const noGeo = fs.readdirSync('supabase/migrations').find(name => name.endsWith('_remove_country_tier_gate_for_rewards.sql'));
    await db.exec(fs.readFileSync(`supabase/migrations/${cutover}`, 'utf8'));
    await db.exec(fs.readFileSync(`supabase/migrations/${noGeo}`, 'utf8'));
    const result = await ad(db,'provider_open');
    assert.equal(result.country,null);
    assert.equal(result.tier,null);
    await assert.rejects(ad(db,'provider_open'), /wait before opening/);
  } finally { await db.close(); }
});
async function setup() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table profiles (id uuid primary key, credits_balance int not null default 0 check (credits_balance>=0));
    grant select, update on profiles to service_role;`);
  await db.exec(fs.readFileSync(`supabase/migrations/${migration}`, 'utf8'));
  await db.query('insert into profiles(id) values ($1),($2)', [user,other]);
  return db;
}
const ad = async (db, action, attempt = null, event = null, owner = user, country = null, tier = null, unit = 'unit-ios') =>
  (await db.query('select free_reward_ad_action($1,$2,$3,$4,$5,$6,$7) as result', [owner,action,attempt,unit,event,country,tier])).rows[0].result;
const offer = async (db, provider, event, amount, reversal = false, owner = user) =>
  (await db.query('select free_reward_offer_callback($1,$2,$3,$4,$5) as result', [provider,event,owner,amount,reversal])).rows[0].result;

test('retiring survey callbacks preserves historical progress and credited balances', async () => {
  const db = await setup();
  try {
    await offer(db, 'cpx', 'past-completion', 190000);
    const removal = fs.readdirSync('supabase/migrations').find(name => name.endsWith('_remove_survey_reward_callback.sql'));
    const sql = fs.readFileSync(`supabase/migrations/${removal}`, 'utf8');
    await db.exec(sql);
    await db.exec(sql);
    const state = await db.query(`select p.credits_balance, a.offer_micros,
      (select count(*)::int from free_offer_events where user_id = p.id) as events,
      to_regprocedure('public.free_reward_offer_callback(text,text,uuid,bigint,boolean)') as callback
      from profiles p join free_reward_accounts a on a.user_id = p.id where p.id = $1`, [user]);
    assert.equal(state.rows[0].credits_balance, 1);
    assert.equal(Number(state.rows[0].offer_micros), 60000);
    assert.equal(state.rows[0].events, 1);
    assert.equal(state.rows[0].callback, null);
  } finally { await db.close(); }
});

test('five verified and closed ads grant exactly one credit; timers survive requests', async () => {
  const db = await setup();
  try {
    await assert.rejects(ad(db,'start'), /Location verification/);
    await ad(db,'geo',null,null,user,'MY',2);
    await assert.rejects(ad(db,'start'), /Location verification/);
    await ad(db,'geo',null,null,user,'US',1);
    for (let index=0;index<5;index++) {
      const attempt = (await ad(db,'start')).attemptId;
      await assert.rejects(ad(db,'start'), /awaiting verification/);
      await assert.rejects(ad(db,'verify',attempt,'wrong-unit',user,null,null,'other-unit'), /mismatch/);
      // Alternating callback order must be safe, including close-before-verify.
      const first = index % 2 === 0 ? 'close' : 'verify';
      const second = first === 'close' ? 'verify' : 'close';
      const pending = await ad(db,first,attempt,`event-${index}`);
      assert.equal(pending.balance,0);
      const completed = await ad(db,second,attempt,`event-${index}`);
      assert.equal(completed.adsCompleted,(index+1)%5);
      assert.equal(completed.balance,index===4 ? 1 : 0);
      assert.ok(completed.nextAdAt);
      assert.equal((await ad(db,'verify',attempt,`event-${index}`)).balance,completed.balance);
      assert.equal((await ad(db,'close',attempt)).balance,completed.balance);
      await assert.rejects(ad(db,'start'), /timer/);
      if (index < 4) await db.query("update free_reward_accounts set next_ad_at=clock_timestamp()-interval '1 second' where user_id=$1",[user]);
    }
    const state = await ad(db,'status');
    assert.ok(Date.parse(state.cooldownUntil)-Date.parse(state.serverNow) > 899000);
    await db.query("update free_reward_accounts set next_ad_at='-infinity' where user_id=$1",[user]);
    await assert.rejects(ad(db,'start'), /timer/);
    await db.query("update free_reward_accounts set cooldown_until=clock_timestamp()-interval '1 second' where user_id=$1",[user]);
    assert.ok((await ad(db,'start')).attemptId);
  } finally { await db.close(); }
});

test('ad ownership, replay, abandonment, and expiry cannot mint credit', async () => {
  const db = await setup();
  try {
    await ad(db,'geo',null,null,user,'US',1);
    let attempt = (await ad(db,'start')).attemptId;
    await assert.rejects(ad(db,'verify',attempt,'event',other), /no rows/);
    await ad(db,'close',attempt);
    await ad(db,'cancel',attempt);
    assert.equal((await ad(db,'verify',attempt,'cancelled-event')).adsCompleted,0);
    await db.query("update free_reward_accounts set next_ad_at='-infinity' where user_id=$1",[user]);
    attempt=(await ad(db,'start')).attemptId;
    await ad(db,'verify',attempt,'event'); await ad(db,'close',attempt);
    await db.query("update free_reward_accounts set next_ad_at='-infinity' where user_id=$1",[user]);
    attempt=(await ad(db,'start')).attemptId;
    await assert.rejects(ad(db,'verify',attempt,'event'), /Replayed/);
    await db.query("update free_ad_attempts set created_at=clock_timestamp()-interval '11 minutes' where id=$1",[attempt]);
    const replacement=(await ad(db,'start')).attemptId;
    assert.notEqual(replacement,attempt);
    assert.equal((await ad(db,'verify',attempt,'late-event')).adsCompleted,1);
    await db.query("update free_reward_accounts set geo_checked_at=clock_timestamp()-interval '6 minutes' where user_id=$1",[user]);
    await ad(db,'cancel',replacement);
    await assert.rejects(ad(db,'start'), /Location verification/);
  } finally { await db.close(); }
});

test('USD rewards accumulate across providers at exactly $0.13, with atomic replay protection', async () => {
  const db = await setup();
  try {
    assert.equal((await offer(db,'cpx','a',60000)).credits,0);
    assert.equal((await offer(db,'torox','b',69999)).credits,0);
    const boundary=await offer(db,'cpx','c',1);
    assert.equal(boundary.credits,1); assert.equal(boundary.offerMicros,0);
    const concurrent = await Promise.all(Array.from({length:8},()=>offer(db,'torox','same-event',260001)));
    assert.equal(concurrent.filter(x=>!x.duplicate).length,1);
    assert.equal((await ad(db,'status')).balance,3);
    assert.equal((await ad(db,'status')).offerMicros,1);
    await assert.rejects(offer(db,'torox','same-event',1000000,false,other),/owner mismatch/);
    await assert.rejects(offer(db,'cpx','negative',-100),/negative/);
    assert.equal((await ad(db,'status')).balance,3);
  } finally { await db.close(); }
});

test('reversals undo rewards once and retain debt after credits have been spent', async () => {
  const db = await setup();
  try {
    await offer(db,'cpx','survey',260000);
    await db.query('update profiles set credits_balance=0 where id=$1',[user]);
    const reversed=await offer(db,'cpx','survey',999999,true);
    assert.equal(reversed.offerMicros,-260000);
    assert.equal((await offer(db,'cpx','survey',999999,true)).duplicate,true);
    assert.equal((await offer(db,'torox','next',260000)).credits,0);
    assert.equal((await offer(db,'torox','more',130000)).credits,1);
    const toroxReversal=await offer(db,'torox','separate-reversal',-130000,true);
    assert.equal(toroxReversal.credits,-1);
    assert.equal((await offer(db,'torox','separate-reversal',-130000,true)).duplicate,true);
    await offer(db,'cpx','early-reversal',130000,true);
    assert.equal((await offer(db,'cpx','early-reversal',130000)).duplicate,true);
    assert.equal((await ad(db,'status')).balance,0);
  } finally { await db.close(); }
});

test('authenticated clients cannot call grant APIs or read/write reward state', async () => {
  const db = await setup();
  try {
    const sig='public.free_reward_ad_action(uuid,text,uuid,text,text,text,integer)';
    const permissions=(await db.query(`select
      has_function_privilege('authenticated',$1,'EXECUTE') as client,
      has_function_privilege('anon',$1,'EXECUTE') as anon,
      has_function_privilege('service_role',$1,'EXECUTE') as server,
      has_table_privilege('authenticated','free_reward_accounts','UPDATE') as writes,
      has_table_privilege('authenticated','free_offer_events','SELECT') as reads`,[sig])).rows[0];
    assert.deepEqual(permissions,{client:false,anon:false,server:true,writes:false,reads:false});
    await db.exec('set role authenticated');
    await assert.rejects(ad(db,'geo',null,null,user,'US',1),/permission denied/);
    await assert.rejects(offer(db,'cpx','forged',999999),/permission denied/);
    await db.exec('reset role; set role service_role');
    await ad(db,'geo',null,null,user,'US',1);
    assert.equal((await offer(db,'torox','valid',130000)).credits,1);
    await db.exec('reset role');
    await db.query('delete from profiles where id=$1',[user]);
    assert.equal((await db.query('select user_id from free_offer_events')).rows[0].user_id,null);
  } finally { await db.close(); }
});
