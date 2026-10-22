const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');
const user = '10000000-0000-4000-8000-000000000001';
const other = '20000000-0000-4000-8000-000000000002';
const legacy = '50000000-0000-4000-8000-000000000005';
const room = '30000000-0000-4000-8000-000000000003';
const job = '40000000-0000-4000-8000-000000000004';

test('guest trial, reservations, refunds, limits and permissions are enforced in PostgreSQL', async () => {
 const db = new PGlite();
 try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
   create schema auth;
   create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   create table auth.users(id uuid primary key,is_anonymous boolean default true,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());
   create table public.profiles(id uuid primary key,username text unique,avatar_url text,credits_balance int default 2,device_id text);
   create table public.device_welcome_claims(device_id text primary key,user_id uuid,credits_remaining int);
   create table public.story_rooms(id uuid primary key,created_by uuid,status text default 'lobby');
   create table public.room_members(room_id uuid,user_id uuid);
   create table public.story_turns(id uuid primary key,room_id uuid,user_id uuid);
   create table public.referral_rewards(id uuid default gen_random_uuid(),host_id uuid,invitee_id uuid,room_id uuid,credits_awarded int,unique(invitee_id,room_id));
   create function public.grant_purchased_credits(text,int) returns int language sql as $$select 0$$;
   create function public.create_room_v2(text,text,int,text,uuid,text,text,text[],text,text,text,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
   create function public.join_room_v2(text,uuid,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
   grant all on profiles to authenticated;
   grant usage on schema auth to authenticated;
   grant execute on function auth.uid() to authenticated;
   alter table public.story_rooms enable row level security;
   alter table public.room_members enable row level security;
   create policy "legacy rooms visible" on public.story_rooms for select using(true);
   create policy "legacy room inserts" on public.story_rooms for insert with check(true);
   create policy "legacy room updates" on public.story_rooms for update using(true);
   create policy "legacy member inserts" on public.room_members for insert with check(true);
  `);
  await db.exec(fs.readFileSync('supabase/migrations/20260923085107_secure_guest_generation.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20260929104110_expire_stalled_generation_reservations.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261009130000_disable_signup_and_invite_credit_grants.sql','utf8'));
  await db.exec('create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user()');
  await db.query(`insert into auth.users(id,raw_user_meta_data) values($1,'{"device_id":"device-a"}'),($2,'{"device_id":"device-a"}')`, [user,other]);
  let balances = (await db.query('select credits_balance from profiles order by id')).rows.map(x=>x.credits_balance);
  assert.deepEqual(balances,[0,0]);
  await db.query(`insert into auth.users(id,raw_user_meta_data) values($1,'{"device_id":"old-device","legacy_guest":true}')`,[legacy]);
  assert.equal((await db.query('select credits_balance from profiles where id=$1',[legacy])).rows[0].credits_balance,0);
  await db.query('insert into story_rooms(id,created_by) values($1,$2)',[room,user]);
  await assert.rejects(
    db.query('update story_rooms set created_by=$1 where id=$2',[other,room]),
    /Room creator cannot be changed/
  );
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  await assert.rejects(db.query('insert into room_members(room_id,user_id) values($1,$2)',[room,other]));
  await db.query('insert into room_members(room_id,user_id) values($1,$2)',[room,user]);
  await assert.rejects(db.query('insert into story_rooms(id,created_by) values($1,$2)',[job,other]));
  await db.exec('reset role');
  // Simulate credits already purchased by an account; joining or syncing must
  // preserve that balance even though new accounts receive no signup grant.
  await db.query('update profiles set credits_balance=2 where id=$1',[user]);
  await db.query('update auth.users set is_anonymous=false where id=$1',[user]);
  assert.equal((await db.query('select credits_balance from profiles where id=$1',[user])).rows[0].credits_balance,2);
  const reserve = (id=job,cost=1) => db.query('select reserve_generation($1,$2,$3,$4) as result',[id,user,room,cost]);
  const settle = success => db.query(`select settle_generation($1,$2,'{"success":true}')`,[job,success]);
  assert.equal((await reserve()).rows[0].result.accepted,true);
  assert.equal((await reserve()).rows[0].result.status,'reserved');
  assert.equal((await reserve(other)).rows[0].result.status,'rate_limited');
  await settle(false); await settle(false);
  assert.equal((await db.query('select credits_balance from profiles where id=$1',[user])).rows[0].credits_balance,2);
  assert.equal((await reserve()).rows[0].result.status,'refunded');
  await db.query('update profiles set credits_balance=0 where id=$1',[user]);
  assert.equal((await reserve(other)).rows[0].result.status,'insufficient_credits');
  assert.equal((await reserve(other,0)).rows[0].result.accepted,true);
  await db.query(`select settle_generation($1,true,'{}')`,[other]);
  await db.query('update generation_limits set daily_requests=2');
  assert.equal((await reserve(room,0)).rows[0].result.status,'rate_limited');

  await db.query('update generation_limits set daily_requests=10');
  await db.query("update generation_jobs set status='reserved', cost=1, created_at=now()-interval '9 minutes' where id=$1",[other]);
  await db.query('update profiles set credits_balance=0 where id=$1',[user]);
  assert.equal((await reserve(other,1)).rows[0].result.status,'reserved');
  await db.query("update generation_jobs set created_at=now()-interval '11 minutes' where id=$1",[other]);
  assert.equal((await reserve(room,1)).rows[0].result.accepted,true);
  assert.equal((await db.query('select credits_balance from profiles where id=$1',[user])).rows[0].credits_balance,0);
  assert.equal((await reserve(other,1)).rows[0].result.response.code,'generation_timeout_refunded');
  assert.equal((await db.query('select credits_balance from profiles where id=$1',[user])).rows[0].credits_balance,0);
  const perms=(await db.query(`select
    has_function_privilege('authenticated','reserve_generation(uuid,uuid,uuid,int)','EXECUTE') as reserve,
    has_function_privilege('authenticated','settle_generation(uuid,boolean,jsonb)','EXECUTE') as refund,
    has_function_privilege('authenticated','grant_purchased_credits(text,int)','EXECUTE') as legacy_grant,
    has_column_privilege('authenticated','profiles','credits_balance','UPDATE') as edit_balance,
    has_column_privilege('authenticated','profiles','username','UPDATE') as edit_name,
    has_function_privilege('anon','create_room_v2(text,text,int,text,uuid,text,text,text[],text,text,text,text,text)','EXECUTE') as anon_create_room,
    has_function_privilege('anon','join_room_v2(text,uuid,text,text)','EXECUTE') as anon_join_room,
    has_table_privilege('anon','room_members','INSERT') as anon_join_directly,
    has_table_privilege('authenticated','room_members','INSERT') as guest_join_allowed`)).rows[0];
  assert.deepEqual(perms,{reserve:false,refund:false,legacy_grant:false,edit_balance:false,edit_name:true,anon_create_room:false,anon_join_room:false,anon_join_directly:false,guest_join_allowed:true});
 } finally { await db.close(); }
});

test('crew limit migration allows three members and blocks the fourth through both join paths', async () => {
 const db = new PGlite();
 try {
  await db.exec(`
   create role anon; create role authenticated;
   create schema auth;
   create function auth.uid() returns uuid language sql as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
   $$;
   create table public.profiles(id uuid primary key, username text, avatar_url text);
   create table public.story_rooms(
    id uuid primary key, legacy_code text, created_at timestamptz default now(),
    status text default 'lobby', turn_order uuid[] default '{}'
   );
   create table public.room_members(
    room_id uuid not null, user_id uuid not null, unique(room_id, user_id)
   );
  `);
  await db.exec(fs.readFileSync('supabase/migrations/20260928043005_limit_crews_to_three_members.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20260929112213_increase_crew_limit_to_five.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261004143937_restore_three_member_crew_limit.sql','utf8'));

  const roomId = '30000000-0000-4000-8000-000000000003';
  const members = [
   '10000000-0000-4000-8000-000000000001',
   '20000000-0000-4000-8000-000000000002',
   '40000000-0000-4000-8000-000000000004',
  ];
  const fourth = '50000000-0000-4000-8000-000000000005';
  await db.query('insert into story_rooms(id) values($1)', [roomId]);
  for (const memberId of members) {
   await db.query('insert into room_members(room_id,user_id) values($1,$2)', [roomId, memberId]);
  }
  assert.equal((await db.query('select count(*)::int as count from room_members where room_id=$1', [roomId])).rows[0].count, 3);

  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [fourth]);
  const join = await db.query('select public.join_room_v2($1,$2,null,null) as result', [roomId, fourth]);
  assert.equal(join.rows[0].result.error, 'crew_limit_reached');
  await assert.rejects(
   db.query('insert into room_members(room_id,user_id) values($1,$2)', [roomId, fourth]),
   /crew_limit_reached: This room has reached the maximum limit of 3 crew members/
  );
 } finally { await db.close(); }
});

const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/_shared/generationGuard.ts','utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
}).outputText,{exports:exportsObject,Request,Response,console:{error(){}}});
const guard=exportsObject.handleMeteredGeneration;
function fixture({valid=true,owner=user,member=false,moderationAllowed=true,reservation={accepted:true},existingJob=null,success=true,claimUser=user,legacyClaimUser=claimUser,claimScene=1,assignedUser=user,previousClip=true,legacyPreviousClip=false,storyExists=true}={}) {
 const calls=[]; let generated=0; let seenBody;
 const db={auth:{getUser:async()=>({data:{user:valid?{id:user}:null}})},
  from:table=>{
   const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>{
    if(table==='story_rooms')return{data:{id:room,created_by:owner,active_claim_user_id:legacyClaimUser,active_claim_scene_index:claimScene,scene_claims:{[`movie_1:${claimScene}`]:{user_id:claimUser,username:'Director'},[`${room}:${claimScene}`]:{user_id:claimUser,username:'Director'}}}};
    if(table==='room_members')return{data:member?{user_id:user}:null};
    if(table==='generation_jobs')return{data:existingJob};
    if(table==='micro_scene_stories')return{data:storyExists?{project_type:'micro_scene',scene_clips:previousClip?{'1':{clip_video_url:'https://example.invalid/previous.mp4'}}:{}}:null};
    if(table==='story_turns')return{data:legacyPreviousClip?{clip_video_url:'https://example.invalid/legacy.mp4'}:null};
    return{data:{scene_assignments:{'1':assignedUser}}};
   }};
   return chain;
  },
  rpc:async(name,args)=>{if(name==='get_moderation_access_for_user') return {data:moderationAllowed}; calls.push([name,args]);return{data:name==='reserve_generation'?reservation:null};}};
 const generate=async req=>{generated++; const body=await req.json(); seenBody=body; assert.equal(body.room.created_by,owner);
  return new Response(JSON.stringify({success}),{status:success?200:500});};
 return {calls,generated:()=>generated,seenBody:()=>seenBody,send:(body={},token=true)=>guard(new Request('https://example.invalid',{
  method:'POST',headers:token?{Authorization:'Bearer token'}:{},body:JSON.stringify({requestId:job,roomId:room,turnIndex:1,movieId:'movie_1',...body})
 }),db,generate)};
}
test('unverified users and non-members cannot reach generation',async()=>{
 for(const config of [{valid:false},{owner:other}]){const f=fixture(config);assert.ok((await f.send()).status>=400);assert.equal(f.generated(),0);assert.equal(f.calls.length,0);}
 const f=fixture();assert.equal((await f.send({},false)).status,401);
});
test('moderation restrictions deny generation and polling before credits or providers are used',async()=>{
 for(const existingJob of [null,{user_id:user,room_id:room,cost:1}]) {
  const f=fixture({moderationAllowed:false,existingJob});
  assert.equal((await f.send()).status,403);
  assert.equal(f.generated(),0);
  assert.equal(f.calls.length,0);
 }
});
test('older builds receive an explicit update response without reserving credits',async()=>{
 const f=fixture();
 const response=await f.send({requestId:undefined});
 assert.equal(response.status,426);
 assert.match((await response.json()).error,/Update DirectMemoir/);
 assert.equal(f.generated(),0);
 assert.equal(f.calls.length,0);
});
test('metering cannot be bypassed by spoofed owner, depleted credits or request replay',async()=>{
 const denied=fixture({reservation:{accepted:false,status:'insufficient_credits'}});
 assert.equal((await denied.send()).status,402);assert.equal(denied.generated(),0);
 const duplicate=fixture({reservation:{accepted:false,status:'succeeded',response:{success:true}}});
 assert.equal((await duplicate.send()).status,200);assert.equal(duplicate.generated(),0);
 const f=fixture();assert.equal((await f.send({room:{created_by:other}})).status,200);
 assert.equal(f.calls[0][1].p_user_id,user);assert.equal(f.calls[0][1].p_cost,1);
 assert.equal(f.calls[1][1].p_success,true);
});
test('scene rendering requires the matching reservation and ignores legacy assignee data',async()=>{
 for(const config of [{claimUser:other},{claimScene:2}]){
  const f=fixture(config);const response=await f.send();
  assert.ok(response.status===403||response.status===409);
  assert.equal(f.generated(),0);assert.equal(f.calls.length,0);
 }
 const allowed=fixture({assignedUser:other});
 assert.equal((await allowed.send()).status,200);
 assert.equal(allowed.generated(),1);
 const staleLegacy=fixture({claimUser:other,legacyClaimUser:user});
 assert.equal((await staleLegacy.send({movieId:room})).status,409);
 assert.equal(staleLegacy.generated(),0);
});
test('reserved scenes can render independently while other directors remain blocked',async()=>{
 for(const sceneIndex of [2,3,4]){
  for(const movieId of ['movie_1',room]){
   const allowed=fixture({claimScene:sceneIndex,previousClip:false,legacyPreviousClip:false});
   assert.equal((await allowed.send({turnIndex:sceneIndex,movieId})).status,200);
   assert.equal(allowed.generated(),1);
   assert.equal(allowed.calls[0][0],'reserve_generation');
   assert.equal(allowed.calls[0][1].p_cost,1);

   const denied=fixture({claimScene:sceneIndex,claimUser:other,previousClip:false});
   assert.equal((await denied.send({turnIndex:sceneIndex,movieId})).status,409);
   assert.equal(denied.generated(),0);
   assert.equal(denied.calls.length,0);
  }
 }
});
test('an interrupted client can poll the same in-flight generation safely',async()=>{
 const pending=fixture({reservation:{accepted:false,status:'reserved'}});
 const response=await pending.send();
 assert.equal(response.status,202);
 assert.deepEqual(await response.json(),{status:'in_progress',requestId:job});
 assert.equal(pending.generated(),0);
});
test('polling a started job survives released or reassigned scene claims without starting another render',async()=>{
 for(const claimUser of [null,other]){
  for(const status of ['reserved','succeeded','refunded']){
   const f=fixture({claimUser,legacyClaimUser:null,
    existingJob:{user_id:user,room_id:room,cost:1},
    reservation:{accepted:false,status,response:status==='succeeded'?{success:true,blockVideoUrl:'https://example.invalid/scene.mp4'}:{error:'Render failed and was refunded'}}});
   const response=await f.send();
   assert.equal(response.status,{reserved:202,succeeded:200,refunded:409}[status]);
   assert.equal(f.generated(),0);
   assert.deepEqual(f.calls.map(call=>call[0]),['reserve_generation']);
  }
 }
 for(const mismatch of [{user_id:other},{room_id:other},{cost:0}]){
  const f=fixture({existingJob:{user_id:user,room_id:room,cost:1,...mismatch}});
  assert.equal((await f.send()).status,409);
  assert.equal(f.calls.length,0);
  assert.equal(f.generated(),0);
 }
});
test('background generation keeps one reservation and returns its result to a resumed client',async()=>{
 const backgroundWork=[];
 const sandbox={exports:{},Request,Response,console:{error(){}},EdgeRuntime:{waitUntil(work){backgroundWork.push(work)}}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('supabase/functions/_shared/generationGuard.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
 }).outputText,sandbox);
 const backgroundGuard=sandbox.exports.handleMeteredGeneration;
 let releaseRender;
 const renderDone=new Promise(resolve=>{releaseRender=resolve});
 let status='new';let generated=0;let settledResponse;let claimReleased=false;
 const db={auth:{getUser:async()=>({data:{user:{id:user}}})},
  from:table=>{const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>({data:
   table==='story_rooms'?{id:room,created_by:user,active_claim_user_id:claimReleased?null:user,active_claim_scene_index:1,scene_claims:claimReleased?{}:{'movie_1:1':{user_id:user,username:'Director'}}}:
   table==='generation_jobs'?(status==='new'?null:{user_id:user,room_id:room,cost:1}):
   {scene_assignments:{'1':user}}})};return chain},
  rpc:async(name,args)=>{
   if(name==='get_moderation_access_for_user') return {data:true};
   if(name==='reserve_generation'){
    if(status==='new'){status='reserved';return{data:{accepted:true}}}
    return{data:{accepted:false,status,response:settledResponse}}
   }
   assert.equal(name,'settle_generation');
   status=args.p_success?'succeeded':'refunded';settledResponse=args.p_response;
   return{error:null}
  }};
 const send=()=>backgroundGuard(new Request('https://example.invalid',{
  method:'POST',headers:{Authorization:'Bearer token'},body:JSON.stringify({requestId:job,roomId:room,movieId:'movie_1',turnIndex:1})
 }),db,async()=>{generated++;await renderDone;claimReleased=true;return Response.json({success:true,blockVideoUrl:'https://example.invalid/scene.mp4'})});
 const initial=await send();
 assert.equal(initial.status,202);
 assert.equal(backgroundWork.length,1);
 assert.equal((await send()).status,202);
 assert.equal(generated,1);
 releaseRender();await backgroundWork[0];
 const completed=await send();
 assert.equal(completed.status,200);
 assert.equal((await completed.json()).blockVideoUrl,'https://example.invalid/scene.mp4');
 assert.equal(generated,1);
});
test('final stitches are free and watermark-free even when an older client requests branding',async()=>{
 const free=fixture();await free.send({isFinal:true,is_watermarked:true});
 assert.equal(free.calls[0][1].p_cost,0);
 assert.equal(free.seenBody().is_watermarked,false);
 const paid=fixture({success:false});await paid.send({exportClean:true,isFinal:false});
 assert.equal(paid.calls[0][1].p_cost,1);assert.equal(paid.calls[1][1].p_success,false);
 const freeExport=fixture();await freeExport.send({exportWatermarked:true});
 assert.equal(freeExport.calls[0][1].p_cost,0);
});

test('one initial stitch and five restitches are allowed per short movie',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
   create table public.story_rooms(id uuid primary key,final_stitch_at timestamptz);`);
  await db.exec(fs.readFileSync('supabase/migrations/20260925130000_limit_movie_restitches.sql','utf8'));
  await db.query('insert into public.story_rooms(id) values($1)',[room]);
  const failed=(await db.query('select reserve_movie_stitch($1,$2,$3) as result',[room,'movie_123',job])).rows[0].result;
  assert.equal(failed.accepted,true);
  const busy=(await db.query('select reserve_movie_stitch($1,$2,$3) as result',[room,'movie_123',other])).rows[0].result;
  assert.equal(busy.status,'in_progress');
  assert.equal((await db.query('select settle_movie_stitch($1,$2,$3,false) as count',[room,'movie_123',job])).rows[0].count,0);
  for(let i=0;i<6;i++){
   const requestId=`40000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
   const admission=(await db.query('select reserve_movie_stitch($1,$2,$3) as result',[room,'movie_123',requestId])).rows[0].result;
   assert.equal(admission.accepted,true);
   const count=(await db.query('select settle_movie_stitch($1,$2,$3,true) as count',[room,'movie_123',requestId])).rows[0].count;
   assert.equal(count,i+1);
  }
  const denied=(await db.query('select reserve_movie_stitch($1,$2,$3) as result',[room,'movie_123',job])).rows[0].result;
  assert.equal(denied.status,'limit_reached');
 } finally {await db.close();}
});
