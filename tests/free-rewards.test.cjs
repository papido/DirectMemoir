const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function run(file, mocks, globals={}, enabledFeatures=[]) {
  const exports={};
  let source=fs.readFileSync(file,'utf8');
  // Exercise the future enabled branches in isolation while production stays paused.
  for(const feature of enabledFeatures) {
    assert.ok(['CPX_RESEARCH_ENABLED','LEVELPLAY_REWARDED_ADS_ENABLED'].includes(feature));
    assert.ok(source.includes(`const ${feature} = false;`));
    source=source.replace(`const ${feature} = false;`,`const ${feature} = true;`);
  }
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,{exports,require:name=>{assert.ok(name in mocks,name);return mocks[name];},
    Request,Response,URL,AbortSignal,TextEncoder,performance,console,setTimeout,clearTimeout,process:{env:{}},...globals});
  return exports;
}
const shared=run('supabase/functions/_shared/free-rewards.ts',{'node:crypto':require('node:crypto'),'node:net':require('node:net')});
const adLocation=run('supabase/functions/_shared/ad-location.ts',{'./free-rewards.ts':shared},
  {fetch:async()=>new Response('US')});
const adNetwork=run('supabase/functions/_shared/ad-network.ts',{'./free-rewards.ts':shared,'node:net':require('node:net')},
  {fetch:async()=>new Response(JSON.stringify({status:'ok','8.8.8.8':{detections:{vpn:false,proxy:false,tor:false,hosting:false,anonymous:false},network:{type:'Wireless'}}}))});
test('reward amounts use exact decimal USD arithmetic and reject malformed values',()=>{
  for(const [value,expected] of [['0.13',130000],['0.000001',1],['-0.13',-130000],['1',1000000]]) assert.equal(shared.usdMicros(value),expected);
  for(const value of [null,'NaN','Infinity','1e3','0.1300001','-99999999','0x13']) assert.throws(()=>shared.usdMicros(value));
});
test('CPX credit units convert to the $0.13-per-credit ledger value',()=>{
  assert.equal(shared.creditUnitsToUsdMicros('1'),130000);
  assert.equal(shared.creditUnitsToUsdMicros('7.69'),999700);
  assert.equal(shared.creditUnitsToUsdMicros('0.01'),1300);
});
test('CPX receives the final gateway IP rather than a client-forged forwarded prefix',()=>{
  assert.equal(shared.gatewayIP(new Request('https://app.test',{headers:{'x-forwarded-for':'1.2.3.4, 8.8.8.8','x-real-ip':'1.2.3.4'}})),'8.8.8.8');
  assert.throws(()=>shared.gatewayIP(new Request('https://app.test',{headers:{'x-real-ip':'8.8.8.8'}})));
});
test('quick survey inventory requires short eligible surveys and safe new-design links',()=>{
  const result=shared.quickSurveys({status:'success',surveys:[
    {id:'slow',loi:6,href_new:'https://offers.cpx-research.com/slow'},
    {id:'camera',loi:2,webcam:1,href_new:'https://offers.cpx-research.com/camera'},
    {id:'bad',loi:2,href_new:'https://cpx-research.com.evil.test/'},
    {id:'old',loi:2,href:'https://offers.cpx-research.com/old'},
    {id:'five',loi:5,href_new:'https://offers.cpx-research.com/five'},
    {id:'two',loi:2,href_new:'https://offers.cpx-research.com/two'},
  ]},5);
  assert.deepEqual(Array.from(result,x=>x.id),['two','five']);
  assert.equal(shared.safeProviderURL('javascript:alert(1)','torox'),null);
  assert.equal(shared.safeProviderURL('https://user:secret@wall.torox.io/','torox'),null);
});
const user='00000000-0000-4000-8000-000000000001';
function callback() {
  let handler;const calls=[];
  const env={MAX_CALLBACK_SECRET:'max-secret',CPX_CALLBACK_SECRET:'cpx-secret',TOROX_CALLBACK_SECRET:'torox-secret',
    MAX_EVENT_KEY:'event-key',MAX_REWARDED_AD_UNIT_IOS:'ios-unit',CPX_SECURE_HASH:'cpx-hash',CPX_REWARD_CURRENCY:'Credits',TOROX_APP_TOKEN:'torox-token',
    LEVELPLAY_CALLBACK_SECRET:'levelplay-secret',LEVELPLAY_PRIVATE_KEY:'private-key',LEVELPLAY_APP_KEY_IOS:'ios-app'};
  const db={rpc:async(name,args)=>{calls.push({name,args});return {data:{}};},from:()=>({select:()=>({eq:()=>({single:async()=>({data:{tier:1,country_code:'US'}})})})})};
  run('supabase/functions/reward-callback/index.ts',{'https://esm.sh/@supabase/supabase-js@2.39.0':{createClient:()=>db},'../_shared/free-rewards.ts':shared,'../_shared/ad-location.ts':adLocation,'../_shared/ad-network.ts':adNetwork},
    {Deno:{env:{get:key=>env[key]},serve:f=>{handler=f;}}});
  const invoke=async(params,ip='44.212.211.226')=>handler(new Request(`https://app.test?${new URLSearchParams(params)}`,{headers:{'x-forwarded-for':ip}}));
  return {calls,env,invoke};
}
test('LevelPlay requires both secrets, signed reward=1, app/placement and reserved dynamic ID; acknowledges retries correctly',async()=>{
  const f=callback();
  const params={provider:'levelplay',key:'levelplay-secret',user_id:user,event_id:'event1',timestamp:'202610291200',
    rewards:'1',app_key:'ios-app',placement_name:'EarnCredit',dynamicUserId:'10000000000040008000000000000001'};
  params.signature=shared.hash('md5',`${params.timestamp}${params.event_id}${user}1private-key`);
  for(const patch of [{key:'forged'},{signature:'forged'},{rewards:'100'}]) assert.equal((await f.invoke({...params,...patch})).status,401);
  for(const patch of [{app_key:'wrong'},{placement_name:'wrong'},{dynamicUserId:'bad'}]) assert.equal((await f.invoke({...params,...patch})).status,400);
  assert.equal(f.calls.length,0);
  const response=await f.invoke(params);
  assert.equal(response.status,200); assert.equal(await response.text(),'event1:OK');
  assert.equal(f.calls[0].name,'levelplay_reward_action');
  assert.equal(f.calls[0].args.p_attempt_id,'10000000-0000-4000-8000-000000000001');
  assert.equal(f.calls[0].args.p_user_id,user);
  delete f.env.LEVELPLAY_PRIVATE_KEY;
  assert.equal((await f.invoke(params)).status,401);
});
test('MAX requires a private callback secret, valid event token, bound ad unit and country',async()=>{
  const f=callback(),params={provider:'max',key:'max-secret',user_id:user,event_id:'event',token:shared.hash('sha1','eventevent-key'),ad_unit_id:'ios-unit',custom_data:'10000000-0000-4000-8000-000000000001',country:'us'};
  assert.equal((await f.invoke({...params,key:'forged'})).status,401);
  assert.equal((await f.invoke({...params,token:'forged'})).status,401);
  assert.equal((await f.invoke({...params,ad_unit_id:'foreign-unit'})).status,400);
  assert.equal((await f.invoke({...params,country:'MY'})).status,403);
  assert.equal(f.calls.length,0);
  assert.equal((await f.invoke(params)).status,200);
  assert.equal(f.calls[0].args.p_attempt_id,params.custom_data);
  delete f.env.MAX_EVENT_KEY;
  assert.equal((await f.invoke(params)).status,401);
});
test('CPX converts its user reward in Credits and rejects unsigned, malformed, or unconfigured grants',async()=>{
  const f=callback(),params={provider:'cpx',key:'cpx-secret',user_id:user,event_id:'tx',hash:shared.hash('md5','tx-cpx-hash'),status:'1',amount:'1',amount_usd:'1000'};
  assert.equal((await f.invoke({...params,hash:'forged'})).status,401);
  assert.equal((await f.invoke({...params,status:'pending'})).status,400);
  assert.equal(f.calls.length,0);
  assert.equal((await f.invoke(params)).status,200);
  assert.equal(f.calls[0].args.p_amount_micros,130000);
  assert.equal((await f.invoke({...params,status:'2'})).status,200);
  assert.equal(f.calls[1].args.p_reversal,true);
  delete f.env.CPX_REWARD_CURRENCY;
  assert.equal((await f.invoke(params)).status,503);
});
test('Torox requires its source IP, private secret, signature, and USD user amount; tester never grants',async()=>{
  const f=callback(),params={provider:'torox',key:'torox-secret',user_id:user,event_id:'conversion',offer_id:'offer',sig:shared.hash('md5',`offer-${user}-torox-token`),amount:'0.13',currency:'USD',payout:'1000'};
  assert.equal((await f.invoke(params,'44.212.211.226, 8.8.8.8')).status,403);
  assert.equal((await f.invoke({...params,currency:'Coins'})).status,400);
  assert.equal((await f.invoke({...params,event_id:'100'})).status,200);
  assert.equal(f.calls.length,0);
  assert.equal((await f.invoke(params)).status,200);
  assert.equal(f.calls[0].args.p_amount_micros,130000);
  assert.equal(await (await f.invoke({...params,amount:'-0.13',event_id:'reversal'})).text(),'1');
  assert.equal(f.calls[1].args.p_reversal,true);
});
test('client reward API binds the verified account and IP; it exposes no client verification or currency grant action',async()=>{
  let handler;const calls=[],fetches=[];
  const env={FREE_REWARDS_ENABLED:'true',CPX_APP_ID:'test-app',CPX_SECURE_HASH:'test-hash',CPX_CALLBACK_SECRET:'callback-secret'};
  let sessionUser={id:user};
  const db={auth:{getUser:async()=>({data:{user:sessionUser}})},rpc:async(name,args)=>{
    calls.push({name,args});return {data:{tier:null,country:null}};
  }};
  run('supabase/functions/free-rewards/index.ts',{'https://esm.sh/@supabase/supabase-js@2.39.0':{createClient:()=>db},'../_shared/free-rewards.ts':shared,'../_shared/ad-location.ts':adLocation,'../_shared/ad-network.ts':adNetwork},
    {Deno:{env:{get:key=>env[key]},serve:f=>{handler=f;}},fetch:async url=>{fetches.push(new URL(url));return new Response(JSON.stringify({status:'success',surveys:[{id:'short',loi:4,webcam:0,href_new:'https://offers.cpx-research.com/short'}]}));}},['CPX_RESEARCH_ENABLED']);
  const invoke=(body,headers={})=>handler(new Request('https://app.test',{method:'POST',headers:{Authorization:'Bearer user-jwt','content-type':'application/json','x-forwarded-for':'8.8.8.8',...headers},body:JSON.stringify(body)}));
  for(const action of ['verify','grant','geo','free_reward_offer_callback']) assert.equal((await invoke({action})).status,400);
  assert.equal(calls.length,0);
  const response=await invoke({action:'bootstrap',user_id:'another-user',country:'US',tier:1,ip:'1.2.3.4'});
  assert.equal(response.status,200);
  assert.equal(calls[0].args.p_action,'status');
  assert.equal(calls[0].args.p_user_id,user);
  assert.equal(calls[0].args.p_tier,undefined);
  assert.equal(fetches.length,0);
  const surveyResponse=await invoke({action:'surveys'});
  assert.equal(surveyResponse.status,200);
  assert.equal((await surveyResponse.json()).available,true);
  assert.equal(fetches[0].searchParams.get('ip_user'),'8.8.8.8');
  sessionUser={id:user,is_anonymous:true};
  assert.equal((await invoke({action:'status'})).status,401);
  sessionUser=null;
  assert.equal((await invoke({action:'status'})).status,401);
  delete env.FREE_REWARDS_ENABLED;
  assert.equal((await invoke({action:'status'})).status,503);
});

test('LevelPlay API stages only configured native clients and binds reservations to authenticated owners/server configuration',async()=>{
  let handler;const calls=[];
  const env={FREE_REWARDS_ENABLED:'true',LEVELPLAY_APP_KEY_IOS:'ios-app',LEVELPLAY_REWARDED_AD_UNIT_IOS:'ios-unit',
    LEVELPLAY_CALLBACK_SECRET:'secret',LEVELPLAY_PRIVATE_KEY:'private-key',LEVELPLAY_REPORT_SECRET_KEY:'report-key',
    LEVELPLAY_REPORT_REFRESH_TOKEN:'refresh',LEVELPLAY_REVENUE_JOB_SECRET:'job-secret',LEVELPLAY_REVENUE_STAGING_ENABLED:'true',IPINFO_TOKEN:'ipinfo-test',PROXYCHECK_API_KEY:'proxy-key'};
  const db={auth:{getUser:async()=>({data:{user:{id:user}}})},rpc:async(name,args)=>{
    calls.push({name,args});return {data:{balance:0,adRemaining:3}};
  }};
  run('supabase/functions/free-rewards/index.ts',{'https://esm.sh/@supabase/supabase-js@2.39.0':{createClient:()=>db},'../_shared/free-rewards.ts':shared,'../_shared/ad-location.ts':adLocation,'../_shared/ad-network.ts':adNetwork},
    {Deno:{env:{get:key=>env[key]},serve:f=>{handler=f;}}},['LEVELPLAY_REWARDED_ADS_ENABLED']);
  const invoke=body=>handler(new Request('https://app.test',{method:'POST',headers:{Authorization:'Bearer jwt','content-type':'application/json','x-forwarded-for':'8.8.8.8'},body:JSON.stringify({locationSignals:{vpnDetected:null,mocked:null,gpsCountry:null},...body})}));
  assert.equal((await (await invoke({action:'status',platform:'ios',adClientVersion:1})).json()).adsEnabled,false);
  env.LEVELPLAY_TEST_USER_IDS=user;
  assert.equal((await (await invoke({action:'status',platform:'ios'})).json()).adsEnabled,false);
  assert.equal((await (await invoke({action:'status',platform:'android',adClientVersion:1})).json()).adsEnabled,false);
  assert.equal((await (await invoke({action:'status',platform:'ios',adClientVersion:1})).json()).adsEnabled,false);
  assert.equal((await (await invoke({action:'status',platform:'ios',adClientVersion:2})).json()).adsEnabled,false);
  assert.equal((await (await invoke({action:'status',platform:'ios',adClientVersion:3})).json()).adsEnabled,false);
  const ready=await (await invoke({action:'status',platform:'ios',adClientVersion:4})).json();
  assert.equal(ready.adsEnabled,true);assert.equal(ready.adConfig.appKey,'ios-app');
  calls.length=0;
  assert.equal((await invoke({action:'ad-start',platform:'ios',adClientVersion:4,user_id:'forged',appKey:'forged',adUnitId:'forged',reward:99})).status,200);
  const start=calls.find(x=>x.name==='levelplay_reward_action');
  assert.equal(start.args.p_action,'start');assert.equal(start.args.p_user_id,user);
  assert.equal(start.args.p_app_key,'ios-app');assert.equal(start.args.p_ad_unit_id,'ios-unit');
  assert.equal(start.args.p_ad_network,'revenue-v2');
  assert.equal(start.args.p_event_id,undefined);
  calls.length=0;
  assert.equal((await invoke({action:'ad-closed',attemptId:'bad'})).status,400);
  assert.equal((await invoke({action:'ad-closed',attemptId:'10000000-0000-4000-8000-000000000001',user_id:'forged'})).status,200);
  const close=calls.find(x=>x.name==='levelplay_reward_action');
  assert.equal(close.args.p_user_id,user);assert.equal(close.args.p_action,'close');
  calls.length=0;
  assert.equal((await invoke({action:'ad-impression',attemptId:'10000000-0000-4000-8000-000000000001',
    impression:{country:'US',revenue:9999,adNetwork:'test',forgedCredit:100}})).status,200);
  const impression=calls.find(x=>x.name==='record_levelplay_impression');
  assert.equal(impression.args.p_user_id,user);assert.equal(impression.args.p_data.revenue,null);
  assert.equal(impression.args.p_data.forgedCredit,undefined);
  assert.equal((await invoke({action:'verify',platform:'ios',adClientVersion:1})).status,400);
  assert.equal((await invoke({action:'ad-cancel',attemptId:'not-a-uuid'})).status,400);
  delete env.LEVELPLAY_PRIVATE_KEY;
  assert.equal((await invoke({action:'ad-start',platform:'ios',adClientVersion:2})).status,503);
});

test('paused ads and CPX remain unavailable even with every provider and rollout setting configured',async()=>{
  let handler;const calls=[];
  const env={FREE_REWARDS_ENABLED:'true',CPX_APP_ID:'app',CPX_SECURE_HASH:'hash',CPX_CALLBACK_SECRET:'callback',
    LEVELPLAY_ADS_ENABLED:'true',LEVELPLAY_REVENUE_PIPELINE_READY:'true',LEVELPLAY_TEST_USER_IDS:user,
    LEVELPLAY_REVENUE_STAGING_ENABLED:'true',IPINFO_TOKEN:'ipinfo-test',PROXYCHECK_API_KEY:'proxy-key',LEVELPLAY_APP_KEY_IOS:'ios-app',LEVELPLAY_REWARDED_AD_UNIT_IOS:'unit',
    LEVELPLAY_PRIVATE_KEY:'private',LEVELPLAY_CALLBACK_SECRET:'secret',LEVELPLAY_REPORT_SECRET_KEY:'report',
    LEVELPLAY_REPORT_REFRESH_TOKEN:'refresh',LEVELPLAY_REVENUE_JOB_SECRET:'job'};
  const db={auth:{getUser:async()=>({data:{user:{id:user}}})},rpc:async(name,args)=>{
    calls.push({name,args});return {data:{balance:0,adRemaining:20}};
  }};
  run('supabase/functions/free-rewards/index.ts',{'https://esm.sh/@supabase/supabase-js@2.39.0':{createClient:()=>db},'../_shared/free-rewards.ts':shared,'../_shared/ad-location.ts':adLocation,'../_shared/ad-network.ts':adNetwork},
    {Deno:{env:{get:key=>env[key]},serve:f=>{handler=f;}},fetch:()=>{throw new Error('Paused providers must not be requested');}});
  const invoke=action=>handler(new Request('https://app.test',{method:'POST',headers:{Authorization:'Bearer jwt','content-type':'application/json','x-forwarded-for':'8.8.8.8'},
    body:JSON.stringify({action,platform:'ios',adClientVersion:4})}));
  const state=await (await invoke('status')).json();
  assert.equal(state.adsEnabled,false);assert.equal(state.cpxEnabled,false);assert.equal(state.adConfig,null);
  assert.equal((await invoke('ad-start')).status,503);
  assert.equal((await (await invoke('surveys')).json()).available,false);
  assert.equal(calls.some(x=>x.args.p_action==='start'||x.args.p_action==='provider_open'),false);
});

test('both load checks and direct ad starts enforce country checks before reserving any daily slot',async()=>{
  let handler;const calls=[];
  const env={FREE_REWARDS_ENABLED:'true',LEVELPLAY_ADS_ENABLED:'true',LEVELPLAY_REVENUE_PIPELINE_READY:'true',
    LEVELPLAY_APP_KEY_ANDROID:'app',LEVELPLAY_REWARDED_AD_UNIT_ANDROID:'unit',LEVELPLAY_PRIVATE_KEY:'private',
    LEVELPLAY_CALLBACK_SECRET:'secret',LEVELPLAY_REPORT_SECRET_KEY:'report',LEVELPLAY_REPORT_REFRESH_TOKEN:'refresh',
    LEVELPLAY_REVENUE_JOB_SECRET:'job',IPINFO_TOKEN:'ipinfo'};
  const db={auth:{getUser:async()=>({data:{user:{id:user}}})},rpc:async(name,args)=>{
    calls.push({name,args});return {data:{balance:0,adRemaining:20}};
  }};
  run('supabase/functions/free-rewards/index.ts',{'https://esm.sh/@supabase/supabase-js@2.39.0':{createClient:()=>db},
    '../_shared/free-rewards.ts':shared,'../_shared/ad-location.ts':adLocation,'../_shared/ad-network.ts':adNetwork},
    {Deno:{env:{get:key=>env[key]},serve:f=>{handler=f;}}},['LEVELPLAY_REWARDED_ADS_ENABLED']);
  const invoke=(action,locationSignals,version=4)=>handler(new Request('https://app.test',{method:'POST',
    headers:{Authorization:'Bearer jwt','content-type':'application/json','x-forwarded-for':'8.8.8.8'},
    body:JSON.stringify({action,platform:'android',adClientVersion:version,locationSignals})}));
  for(const action of ['ad-check','ad-start']) {
    for(const signals of [undefined,{}, {vpnDetected:true,mocked:null,gpsCountry:null},
      {vpnDetected:false,mocked:true,gpsCountry:'US'}, {vpnDetected:false,mocked:false,gpsCountry:'MY'}]) {
      assert.ok((await invoke(action,signals)).status>=400);
    }
  }
  assert.equal(calls.some(x=>x.args.p_action==='start'),false);
  const signals={vpnDetected:false,mocked:null,gpsCountry:null};
  assert.equal((await invoke('ad-check',signals)).status,200);
  assert.equal(calls.some(x=>x.args.p_action==='start'),false);
  assert.equal((await invoke('ad-start',signals)).status,200);
  assert.equal(calls.filter(x=>x.args.p_action==='start').length,1);
  assert.equal((await invoke('ad-start',signals,3)).status,503);
  delete env.IPINFO_TOKEN;
  assert.equal((await invoke('ad-start',signals)).status,503);
  assert.equal(calls.filter(x=>x.args.p_action==='start').length,1);
});

test('iOS VPN status is available on demand and blocks both ad loading and direct reservations',async()=>{
  let handler,blocked=true;const calls=[];
  const env={FREE_REWARDS_ENABLED:'true',LEVELPLAY_ADS_ENABLED:'true',LEVELPLAY_REVENUE_PIPELINE_READY:'true',
    LEVELPLAY_APP_KEY_IOS:'app',LEVELPLAY_REWARDED_AD_UNIT_IOS:'unit',LEVELPLAY_PRIVATE_KEY:'private',
    LEVELPLAY_CALLBACK_SECRET:'secret',LEVELPLAY_REPORT_SECRET_KEY:'report',LEVELPLAY_REPORT_REFRESH_TOKEN:'refresh',
    LEVELPLAY_REVENUE_JOB_SECRET:'job',IPINFO_TOKEN:'ipinfo',PROXYCHECK_API_KEY:'proxy'};
  const db={auth:{getUser:async()=>({data:{user:{id:user}}})},rpc:async(name,args)=>{calls.push({name,args});return {data:{balance:0,adRemaining:20}};}};
  const iosNetwork={AdNetworkError:adNetwork.AdNetworkError,checkIosAdNetwork:async()=>blocked,
    requireIosAdNetwork:async()=>{if(blocked)throw new adNetwork.AdNetworkError('Ads unavailable on VPN.','VPN_BLOCKED',403);}};
  run('supabase/functions/free-rewards/index.ts',{'https://esm.sh/@supabase/supabase-js@2.39.0':{createClient:()=>db},
    '../_shared/free-rewards.ts':shared,'../_shared/ad-location.ts':adLocation,'../_shared/ad-network.ts':iosNetwork},
    {Deno:{env:{get:key=>env[key]},serve:f=>{handler=f;}}},['LEVELPLAY_REWARDED_ADS_ENABLED']);
  const invoke=action=>handler(new Request('https://app.test',{method:'POST',
    headers:{Authorization:'Bearer jwt','content-type':'application/json','x-forwarded-for':'8.8.8.8'},
    body:JSON.stringify({action,platform:'ios',adClientVersion:4,locationSignals:{vpnDetected:null,mocked:null,gpsCountry:null}})}));
  assert.equal((await (await invoke('ad-network')).json()).adNetworkStatus,'blocked');
  for(const action of ['ad-check','ad-start']) {
    const response=await invoke(action);
    assert.equal(response.status,403);assert.equal((await response.json()).code,'VPN_BLOCKED');
  }
  assert.equal(calls.some(x=>x.args.p_action==='start'),false);
  blocked=false;
  assert.equal((await (await invoke('ad-network')).json()).adNetworkStatus,'allowed');
  assert.equal((await invoke('ad-start')).status,200);
  assert.equal(calls.filter(x=>x.args.p_action==='start').length,1);
});
