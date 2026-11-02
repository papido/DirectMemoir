const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const migration = fs.readdirSync('supabase/migrations').find(x => x.endsWith('_levelplay_rewards_and_remove_credit_transfers.sql'));
const user='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
async function setup() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table profiles(id uuid primary key,credits_balance int not null default 0 check(credits_balance>=0));
    grant select,update on profiles to service_role;`);
  await db.exec(fs.readFileSync(`supabase/migrations/${migration}`,'utf8'));
  await db.query('insert into profiles(id) values ($1),($2)',[user,other]);
  return db;
}
const action=async(db,name,id=null,event=null,owner=user,app='ios-app',placement='EarnCredit') =>
  (await db.query('select levelplay_reward_action($1,$2,$3,$4,$5,$6,$7) as result',
    [owner,name,id,app,'rewarded-unit',placement,event])).rows[0].result;

test('one signed completion grants exactly one credit and three starts exhaust the UTC daily budget',async()=>{
  const db=await setup();
  try {
    for(let i=0;i<3;i++) {
      const start=await action(db,'start');
      assert.equal(start.adRemaining,2-i);
      assert.equal(start.balance,i);
      assert.equal((await action(db,'status')).adPendingId,start.adAttemptId);
      await assert.rejects(action(db,'start'),/awaiting confirmation/);
      const result=await action(db,'verify',start.adAttemptId,`event${i}`);
      assert.equal(result.granted,true); assert.equal(result.balance,i+1);
      const duplicate=await action(db,'verify',start.adAttemptId,`event${i}`);
      assert.equal(duplicate.duplicate,true); assert.equal(duplicate.balance,i+1);
      // A late/forged client cancellation cannot retract a verified reward.
      await action(db,'cancel',start.adAttemptId);
      assert.equal((await action(db,'status')).adRemaining,2-i);
    }
    await assert.rejects(action(db,'start'),/Daily ad limit/);
    assert.equal((await action(db,'status')).balance,3);
  } finally { await db.close(); }
});
test('failed displays release their slot; abandoned starts retain budget and late completions remain payable',async()=>{
  const db=await setup();
  try {
    const failed=(await action(db,'start')).adAttemptId;
    assert.equal((await action(db,'cancel',failed)).adRemaining,3);
    await assert.rejects(action(db,'verify',failed,'cancelled'),/cancelled/);
    const pending=(await action(db,'start')).adAttemptId;
    await db.query("update levelplay_reward_attempts set created_at=created_at-interval '11 minutes' where id=$1",[pending]);
    assert.equal((await action(db,'status')).adPendingId,null);
    assert.equal((await action(db,'status')).adRemaining,2);
    const next=(await action(db,'start')).adAttemptId;
    assert.equal((await action(db,'verify',pending,'late')).balance,1);
    assert.equal((await action(db,'verify',next,'next')).balance,2);
    await db.query("update levelplay_reward_attempts set reward_day=reward_day-1 where user_id=$1",[user]);
    assert.equal((await action(db,'status')).adRemaining,3);
  } finally { await db.close(); }
});
test('ownership, app/placement binding, event replay, and concurrent starts cannot mint extra credits',async()=>{
  const db=await setup();
  try {
    const concurrent=await Promise.allSettled([action(db,'start'),action(db,'start'),action(db,'start')]);
    assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
    const attempt=concurrent.find(x=>x.status==='fulfilled').value.adAttemptId;
    await assert.rejects(action(db,'verify',attempt,'first',other),/no rows/);
    await assert.rejects(action(db,'verify',attempt,'first',user,'android-app'),/mismatch/);
    await assert.rejects(action(db,'verify',attempt,'first',user,'ios-app','Wrong'),/mismatch/);
    await action(db,'verify',attempt,'first');
    const next=(await action(db,'start',null,null,other)).adAttemptId;
    await assert.rejects(action(db,'verify',next,'first',other),/unique constraint/);
    assert.equal((await action(db,'status',null,null,other)).balance,0);
    assert.equal((await action(db,'verify',next,'second',other)).balance,1);
    await assert.rejects(action(db,'verify',attempt,'new-event'),/already rewarded/);
    await db.query('delete from profiles where id=$1',[user]);
    assert.equal((await db.query("select user_id from levelplay_reward_attempts where event_id='first'")).rows[0].user_id,null);
  } finally { await db.close(); }
});
test('clients cannot transfer credits, mutate reservations, or call the reward grant RPC',async()=>{
  const db=await setup();
  try {
    const sig='public.levelplay_reward_action(uuid,text,uuid,text,text,text,text,text,text)';
    const permissions=(await db.query(`select
      has_function_privilege('authenticated',$1,'EXECUTE') as client,
      has_function_privilege('anon',$1,'EXECUTE') as anon,
      has_function_privilege('service_role',$1,'EXECUTE') as server,
      has_table_privilege('authenticated','levelplay_reward_attempts','SELECT') as reads,
      has_function_privilege('authenticated','public.share_crew_credit(uuid,uuid)','EXECUTE') as transfers`,[sig])).rows[0];
    assert.deepEqual(permissions,{client:false,anon:false,server:true,reads:false,transfers:false});
    await db.exec('set role authenticated');
    await assert.rejects(action(db,'start'),/permission denied/);
    await assert.rejects(db.query('select share_crew_credit($1,$2)',[user,other]),/permission denied/);
    await db.exec('reset role; set role service_role');
    const id=(await action(db,'start')).adAttemptId;
    assert.equal((await action(db,'verify',id,'real')).balance,1);
    await db.exec('reset role');
  } finally { await db.close(); }
});
