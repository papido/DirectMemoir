const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function setup({supported=true,consentAllowed=true,enabled=true,checksAvailable=true,deferredLoad=false}={}) {
  const exports={},calls=[]; let instance;
  class Rewarded {
    constructor(){instance=this;this.ready=false;}
    setListener(listener){this.listener=listener;}
    setImpressionDataListener(listener){this.impressionListener=listener;}
    async loadAd(){calls.push('load');if(!deferredLoad){this.ready=true;this.listener.onAdLoaded({});}}
    async isAdReady(){return this.ready;}
    async showAd(placement){calls.push(['show',placement]);this.listener.onAdDisplayed({});}
    async remove(){calls.push('remove');}
    static async isPlacementCapped(){return false;}
  }
  const sdk={LevelPlayRewardedAd:Rewarded,
    LevelPlay:{init:async(request,listener)=>{calls.push(['init',request]);listener.onInitSuccess({});},
      setDynamicUserId:async id=>calls.push(['dynamic',id])},
    LevelPlayInitRequest:{builder:appKey=>({withUserId:userId=>({build:()=>({appKey,userId})})})},
    LevelPlayPrivacySettings:{setCCPA:async value=>calls.push(['privacy',value]),setCOPPA:async()=>{}},
  };
  const ads={AdsConsent:{gatherConsent:async()=>{calls.push('consent');return {canRequestAds:consentAllowed};}}};
  const mocks={
    './adEligibility':{adChecksAvailable:()=>checksAvailable},
    'react-native':{Platform:{OS:'android'},TurboModuleRegistry:{get:()=>supported?{}:null}},
    '@react-native-async-storage/async-storage':{__esModule:true,default:{getItem:async()=>null,setItem:async()=>{}}},
    'unity-levelplay-mediation':sdk,'react-native-google-mobile-ads':ads,
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/rewardedAds.ts','utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,{exports,require:name=>{assert.ok(name in mocks,name);return mocks[name];},setTimeout,clearTimeout,process:{env:{EXPO_PUBLIC_LEVELPLAY_NATIVE_ENABLED:'true'}}});
  // The production export stays false. Tests can exercise enabled native flows.
  if(enabled) exports.REWARDED_ADS_ENABLED=true;
  return {service:exports,calls,instance:()=>instance};
}
const config={appKey:'key',adUnitId:'unit',placement:'EarnCredit'};
const events=()=>({ready:()=>{},unavailable:()=>{},displayed:()=>{},closed:()=>{},rewarded:()=>{},displayFailed:()=>{},impression:()=>{}});
test('the production pause prevents initialization even with native modules and build flags present',async()=>{
  const f=setup({enabled:false});
  assert.equal(f.service.nativeAdsAvailable(),false);
  await assert.rejects(f.service.prepareRewardedAd('owner',config,events()));
  assert.equal(f.calls.length,0);
});
test('consent precedes initialization/loading; display uses the reserved alphanumeric ID and configured placement',async()=>{
  const f=setup();let closed=0,rewarded=0,impression;
  await f.service.prepareRewardedAd('owner',config,{...events(),closed:()=>closed++,rewarded:()=>rewarded++,impression:(id,data)=>{impression={id,data};}});
  assert.equal(f.calls[0],'consent');
  assert.deepEqual(f.calls.find(x=>Array.isArray(x)&&x[0]==='init'),['init',{appKey:'key',userId:'owner'}]);
  assert.ok(f.calls.indexOf('load')>f.calls.findIndex(x=>Array.isArray(x)&&x[0]==='init'));
  await f.service.showRewardedAd('10000000-0000-4000-8000-000000000001',config);
  assert.deepEqual(f.calls.find(x=>Array.isArray(x)&&x[0]==='dynamic'),['dynamic','10000000000040008000000000000001']);
  assert.deepEqual(f.calls.find(x=>Array.isArray(x)&&x[0]==='show'),['show','EarnCredit']);
  f.instance().impressionListener.onImpressionSuccess({revenue:0.01,country:'US'});
  assert.equal(impression.id,'10000000-0000-4000-8000-000000000001');
  assert.equal(impression.data.revenue,0.01);
  f.instance().listener.onAdClosed({});
  f.instance().listener.onAdRewarded({},{});
  assert.equal(closed,1);assert.equal(rewarded,1);
  await assert.rejects(f.service.prepareRewardedAd('another-user',config,events()),/Restart/);
  f.service.discardRewardedAd();
});
test('missing native modules and unavailable consent prevent SDK initialization and loading',async()=>{
  for(const options of [{supported:false},{consentAllowed:false},{checksAvailable:false}]) {
    const f=setup(options);
    await assert.rejects(f.service.prepareRewardedAd('owner',config,events()));
    assert.equal(f.calls.some(x=>Array.isArray(x)&&x[0]==='init'),false);
    assert.equal(f.calls.includes('load'),false);
  }
});
test('revoking ad data sharing removes any preloaded ad and prevents it from being shown',async()=>{
  const f=setup();await f.service.prepareRewardedAd('owner',config,events());
  assert.equal(await f.service.rewardedAdReady(config),true);
  await f.service.setAdDoNotSell(true);
  assert.equal(await f.service.rewardedAdReady(config),false);
  await assert.rejects(f.service.showRewardedAd('attempt',config),/No ad is ready/);
});

test('one-click loading waits for the native ready event; cancelling a load releases its waiter',async()=>{
  const f=setup({deferredLoad:true});let finished=false;
  const pending=f.service.prepareRewardedAd('owner',config,events()).then(()=>{finished=true;});
  for(let i=0;i<30;i++) await Promise.resolve();
  assert.equal(finished,false);
  assert.equal(f.calls.includes('load'),true);
  f.instance().ready=true;f.instance().listener.onAdLoaded({});
  await pending;
  assert.equal(await f.service.rewardedAdReady(config),true);
  finished=false;
  const cancelled=f.service.prepareRewardedAd('owner',config,events()).then(()=>{finished=true;});
  for(let i=0;i<30;i++) await Promise.resolve();
  assert.equal(finished,false);
  f.service.discardRewardedAd();
  await cancelled;
  assert.equal(await f.service.rewardedAdReady(config),false);
});
