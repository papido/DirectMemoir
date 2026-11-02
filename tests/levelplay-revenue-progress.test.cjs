const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { createHash } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const report = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/_shared/levelplay-report.ts','utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}
}).outputText, {exports: report, require: () => ({hash:(alg,v)=>createHash(alg).update(v).digest('hex')}), Date, Number, Map, JSON});
const owner='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
const header='event timestamp,user id,ad unit,ad network,mediation ad unit id,placement,revenue\n';
const csv=(time='2026-10-26 12:01:00', amount='0.010000001')=>header+`${time},${owner},rewarded video,AdMob,unit,EarnCredit,${amount}\n`;
const attempt=(overrides={})=>({id:'a',user_id:owner,app_key:'app',ad_unit_id:'unit',placement:'EarnCredit',ad_network:'AdMob',created_at:'2026-10-26T12:00:00.100Z',rewarded_at:'2026-10-26T12:02:00Z',cancelled_at:null,reward_mode:'revenue',...overrides});
test('reconciles provider rows only to one confirmed, matching attempt and rejects ambiguous views',()=>{
  const rows=report.parseReport(csv(),'app','2026-10-26');
  assert.equal(rows[0].nanos,10000001);
  assert.equal(report.matchReports(rows,[attempt()]).length,1);
  assert.equal(report.matchReports(rows,[attempt({rewarded_at:null})]).length,0);
  assert.equal(report.matchReports(rows,[attempt({ad_network:'UnityAds'})]).length,0);
  assert.equal(report.matchReports([...rows,...rows],[attempt()]).length,0);
  assert.equal(report.matchReports(rows,[attempt(),attempt({id:'b',created_at:'2026-10-26T12:00:00.900Z'})]).length,0);
  assert.equal(report.matchReports(rows,[attempt({user_id:other})]).length,0);
  assert.equal(report.matchReports(rows,[attempt({cancelled_at:'2026-10-26T12:01:00Z'})]).length,0);
  assert.throws(()=>report.parseReport(csv('2026-10-27 12:01:00'),'app','2026-10-26'),/timestamp/);
  assert.throws(()=>report.parseReport('unknown,columns\n1,2\n','app','2026-10-26'),/columns/);
});
test('events around midnight and multiple impressions remain distinct; a second impression blocks settlement',()=>{
  const first=report.parseReport(csv('2026-10-26 23:59:50'),'app','2026-10-26');
  const next=report.parseReport(csv('2026-10-27 00:00:10'),'app','2026-10-27');
  const a=attempt({created_at:'2026-10-26T23:59:00Z',rewarded_at:'2026-10-27T00:01:00Z'});
  assert.equal(report.matchReports(first,[a]).length,1);
  assert.equal(report.matchReports([...first,...next],[a]).length,0);
});
async function setup() {
  const db=new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table profiles(id uuid primary key,credits_balance int not null default 0);
    grant select,update on profiles to service_role;`);
  for(const suffix of ['_levelplay_rewards_and_remove_credit_transfers.sql','_levelplay_revenue_progress.sql']) {
    const migration=fs.readdirSync('supabase/migrations').find(x=>x.endsWith(suffix));
    await db.exec(fs.readFileSync(`supabase/migrations/${migration}`,'utf8'));
  }
  await db.query('insert into profiles(id) values ($1),($2)',[owner,other]); return db;
}
const action=async(db,name,id=null,event=null,user=owner,mode=null)=>(await db.query(
  `select public.levelplay_reward_action($1,$2,$3,'app','unit','EarnCredit',$4,$5) as result`,[user,name,id,event,mode])).rows[0].result;
const settle=async(db,id,hash,amount)=>(await db.query('select public.settle_levelplay_revenue($1,$2,$3) as result',[id,hash,amount])).rows[0].result;
test('only reconciled completed ads add progress; threshold and replay remain atomic across accounts',async()=>{
  const db=await setup();
  try {
    const old=(await action(db,'start')).adAttemptId;
    assert.equal((await action(db,'verify',old,'old-event')).balance,1);
    const a=(await action(db,'start',null,null,owner,'revenue-v2')).adAttemptId;
    await assert.rejects(settle(db,a,'1'.repeat(64),120000000),/not eligible/);
    const verified=await action(db,'verify',a,'event-a');
    assert.equal(verified.balance,1); assert.equal(verified.granted,false); assert.equal(verified.adRevenuePending,1);
    assert.equal((await settle(db,a,'1'.repeat(64),120000000)).progressNanos,120000000);
    assert.equal((await settle(db,a,'1'.repeat(64),120000000)).duplicate,true);
    await assert.rejects(settle(db,a,'1'.repeat(64),120000001),/already settled/);
    const b=(await action(db,'start',null,null,owner,'revenue-v2')).adAttemptId;
    await action(db,'verify',b,'event-b');
    const result=await settle(db,b,'2'.repeat(64),15000000);
    assert.equal(result.credits,1);assert.equal(result.balance,2);assert.equal(result.progressNanos,5000000);
    assert.equal((await action(db,'status')).adRevenueNanos,5000000);
    const c=(await action(db,'start',null,null,other,'revenue-v2')).adAttemptId;
    await action(db,'verify',c,'event-c',other);
    await assert.rejects(settle(db,c,'2'.repeat(64),15000000),/unique constraint/);
    assert.equal((await action(db,'status',null,null,other)).balance,0);
    const permissions=(await db.query(`select has_function_privilege('authenticated','public.settle_levelplay_revenue(uuid,text,bigint)','execute') as client,
      has_function_privilege('service_role','public.settle_levelplay_revenue(uuid,text,bigint)','execute') as server`)).rows[0];
    assert.deepEqual(permissions,{client:false,server:true});
  } finally { await db.close(); }
});
test('report job authenticates its caller and settles only a matched provider report',async()=>{
  const { gzipSync } = require('node:zlib');
  let handler; const calls=[];
  const now=new Date(), day=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()-4));
  const dayText=day.toISOString().slice(0,10);
  const nextText=new Date(day.getTime()+86400000).toISOString().slice(0,10);
  const attemptRow=attempt({created_at:`${dayText}T12:00:00Z`,rewarded_at:`${dayText}T12:02:00Z`});
  const env={LEVELPLAY_REVENUE_JOB_SECRET:'job-token', LEVELPLAY_APP_KEY_IOS:'app',LEVELPLAY_REPORT_SECRET_KEY:'report-secret',LEVELPLAY_REPORT_REFRESH_TOKEN:'refresh',SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'service'};
  const query={};
  for(const name of ['select','eq','gte','lt','order']) query[name]=()=>query;
  query.range=async()=>({data:[attemptRow],error:null});
  const db={from:()=>query,rpc:async(name,args)=>{calls.push({name,args});return {error:null}}};
  const fakeFetch=async url=>{
    const u=new URL(url);
    if(u.pathname.endsWith('/publisher/auth')) return new Response('"provider-token"');
    if(u.pathname.endsWith('/adRevenueMeasurements/v4')) return new Response(JSON.stringify({urls:[`https://user-ad-revenue.s3.amazonaws.com/${u.searchParams.get('date')}.csv.gz?signature=private`]}));
    if(u.hostname==='user-ad-revenue.s3.amazonaws.com') {
      const isFirst=u.pathname.includes(dayText);
      const body=isFirst ? csv(`${dayText} 12:01:00`) : header;
      assert.ok(isFirst || u.pathname.includes(nextText));
      return new Response(gzipSync(body));
    }
    throw new Error('unexpected request');
  };
  const mocks={'https://esm.sh/@supabase/supabase-js@2.39.0':{createClient:()=>db},'../_shared/levelplay-report.ts':report,
    '../_shared/free-rewards.ts':{secretMatches:(a,b)=>a===b&&!!a}};
  const js=ts.transpileModule(fs.readFileSync('supabase/functions/levelplay-revenue-sync/index.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(js,{exports:{},require:name=>{assert.ok(mocks[name],name);return mocks[name];},Deno:{env:{get:k=>env[k]},serve:f=>handler=f},Response,Request,URL,AbortSignal,DecompressionStream,Date,console,fetch:fakeFetch});
  const req=token=>new Request('https://app.test',{method:'POST',headers:{'x-revenue-job-token':token,'content-type':'application/json'},body:JSON.stringify({ageDays:4,platform:'IOS'})});
  assert.equal((await handler(req('wrong'))).status,401); assert.equal(calls.length,0);
  assert.equal((await handler(req('job-token'))).status,200);
  assert.equal(calls.length,1);assert.equal(calls[0].name,'settle_levelplay_revenue');assert.equal(calls[0].args.p_revenue_nanos,10000001);
});
