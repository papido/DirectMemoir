const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const room='50000000-0000-4000-8000-000000000005';
const user='20000000-0000-4000-8000-000000000002';
function load(path, context={}) {
  const exports={};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'), {
    compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022 },
  }).outputText, {exports,Response,Request,URL,AbortSignal,Uint8Array,atob,crypto:webcrypto,console,...context});
  return exports;
}
test('crew cache purges are narrowly scoped, retryable, and fail closed',async()=>{
  const helper=load('supabase/functions/_shared/mediaCachePurge.ts');
  assert.throws(()=>helper.crewMediaPrefixes('../other'),/Invalid/);
  assert.throws(()=>helper.cachePurgeConfig(()=>undefined),/Configure/);
  let body;
  const config={zoneId:'a'.repeat(32),token:'secret',host:'media.example.com'};
  await helper.purgeCrewMediaCache(room,user,config,async(url,options)=>{
    assert.match(url,/zones\/a{32}\/purge_cache$/);
    body=JSON.parse(options.body); return Response.json({success:true});
  });
  assert.equal(body.prefixes.length,5);
  assert.ok(body.prefixes.every(value=>value.startsWith('media.example.com/')&&value.includes(`${room}/`)));
  assert.ok(body.prefixes.includes(`media.example.com/reference-images/drafts/${user}/${room}/`));
  assert.equal(body.purge_everything,undefined);
  await assert.rejects(helper.purgeCrewMediaCache(room,user,config,async()=>Response.json({success:false})),/purge failed/);
});

function gateway() {
  let handler, allowed=true, flagged=false;
  const calls={moderation:0,uploads:[],signed:0};
  const client={
    auth:{getUser:async()=>({data:{user:{id:user}}})},
    rpc:async()=>({data:allowed,error:null}),
    from:()=>{const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:{created_by:user}})};return query;},
  };
  load('supabase/functions/r2-upload-url/index.ts',{
    Deno:{serve:fn=>{handler=fn;},env:{get:()=> 'configured'}},
    require:path=>path.includes('imageModeration')?{moderateImage:async()=>{
      calls.moderation++;if(flagged)throw new Error('inappropriate photo');
    }}:path.includes('r2Storage')?{
      getR2Client:()=>({}),getR2BucketName:()=> 'bucket',getR2PublicUrl:key=>`https://media.example/${key}`,
      uploadToR2:async input=>{calls.uploads.push(input);return `https://media.example/${input.key}`;},
    }:path.includes('client-s3')?{PutObjectCommand:class{}}:path.includes('presigner')?{
      getSignedUrl:async()=>{calls.signed++;return 'https://upload.example';},
    }:{createClient:()=>client},
  });
  return {calls,restrict:()=>{allowed=false;},flag:()=>{flagged=true;},send:async(body,auth=true)=>{
    const result=await handler(new Request('https://gateway.example',{
      method:'POST',headers:auth?{Authorization:'Bearer session'}:{},body:JSON.stringify({roomId:room,kind:'reference',...body}),
    }));return {status:result.status,text:await result.text()};
  }};
}
test('image gateway refuses unmoderated PUT URLs and only uploads checked bytes',async()=>{
  const g=gateway();
  assert.equal((await g.send({})).status,400);
  assert.equal(g.calls.signed,0);
  assert.equal((await g.send({imageBase64:'AAAA'})).status,400);
  const jpeg='/9j/AA==';
  assert.equal((await g.send({imageBase64:jpeg})).status,200);
  assert.equal(g.calls.moderation,1);
  assert.equal(Buffer.from(g.calls.uploads[0].data).toString('base64'),jpeg);
  g.flag();
  assert.equal((await g.send({imageBase64:jpeg})).status,422);
  assert.equal(g.calls.uploads.length,1,'flagged photos are never published');
  g.restrict();
  assert.equal((await g.send({imageBase64:jpeg})).status,403);
  assert.equal(g.calls.moderation,2,'restricted accounts cannot call moderation');
  assert.equal((await g.send({imageBase64:jpeg},false)).status,401);
});

test('reported-media deletion derives its target from an authorized report and records completion last',async()=>{
  let handler, isAdmin=false, failure;
  const reportedUser='30000000-0000-4000-8000-000000000003';
  const base='https://media.example';
  const avatarKey=`profile-avatars/${reportedUser}/photo.jpg`;
  const picturePath=`${reportedUser}/${room}/movie_1/picture.jpg`;
  const calls=[];
  const admin={auth:{getUser:async()=>({data:{user:{id:user}}})},
    from:table=>{
      let operation='select';
      const result=()=>{
        if(operation==='update'||operation==='delete'){
          calls.push(table==='profiles'?'clear-profile':'clear-personal');
          return {error:failure==='references'?new Error('reference update failed'):null};
        }
        const data=table==='personal_scene_pictures'
          ?[{storage_path:picturePath,room_id:room,movie_id:'movie_1'}]:[];
        return {data,error:null};
      };
      const query={
        select:()=>query,order:()=>query,
        eq:(column,value)=>{assert.equal(value,reportedUser);return query;},
        or:filter=>{
          assert.equal(filter,`created_by.eq.${reportedUser},intro_title_edited_by.eq.${reportedUser},epilogue_edited_by.eq.${reportedUser}`);
          return query;
        },
        maybeSingle:async()=>({data:{avatar_url:`${base}/${avatarKey}`},error:null}),
        range:async(start,end)=>{const response=result();return {...response,data:response.data.slice(start,end+1)};},
        update:values=>{assert.deepEqual(JSON.parse(JSON.stringify(values)),{avatar_url:null});operation='update';return query;},
        delete:()=>{operation='delete';return query;},
        then:(resolve,reject)=>Promise.resolve(result()).then(resolve,reject),
      };
      return query;
    },
    storage:{from:bucket=>{
      assert.equal(bucket,'personal-scene-pictures');
      return {remove:async paths=>{
        assert.deepEqual(Array.from(paths),[picturePath]);
        calls.push('delete-private');return {error:null};
      }};
    }},
    rpc:async(name,args)=>{
      assert.equal(name,'finish_reported_user_media_removal');
      assert.equal(args.p_report_id,room);
      calls.push('finish');return {data:null,error:null};
    },
  };
  const caller={rpc:async(name,args)=>{
    if(name==='get_report_admin_access')return {data:isAdmin};
    assert.equal(name,'begin_reported_user_media_removal');
    assert.equal(args.p_report_id,room);
    calls.push('begin');return {data:reportedUser,error:null};
  }};
  load('supabase/functions/remove-reported-media/index.ts',{
    Deno:{serve:fn=>{handler=fn;},env:{get:name=>name==='R2_PUBLIC_URL'?base:name==='SUPABASE_SERVICE_ROLE_KEY'?'service':'anon'}},
    require:path=>path.includes('r2Storage')?{deleteReportedUserMedia:async scope=>{
      calls.push('delete');assert.equal(scope.userId,reportedUser);
      assert.deepEqual(Array.from(scope.objectKeys),[avatarKey]);
      assert.equal(scope.supabase,admin);
      if(failure==='storage')throw new Error('storage failure');
      return {r2Deleted:2,supabaseDeleted:1};
    }}:path.includes('mediaCachePurge')?{cachePurgeConfig:()=>({}),purgeReportedUserMediaCache:async(target,urls)=>{
      calls.push('purge');assert.equal(target,reportedUser);
      assert.ok(urls.includes(`${base}/${avatarKey}`));
      if(failure==='purge')throw new Error('cache purge failure');
    }}:
      {createClient:(url,key)=>key==='service'?admin:caller},
    console:{error(){}},
  });
  const send=()=>handler(new Request('https://remove.example',{method:'POST',headers:{Authorization:'Bearer session'},
    body:JSON.stringify({reportId:room,roomId:'attacker-supplied-other-room',userId:user,notes:'Reviewed prohibited photo'})}));
  assert.equal((await send()).status,403);assert.deepEqual(calls,[]);
  isAdmin=true;
  for(const [stage,expected] of [
    ['storage',['begin','delete']],
    ['purge',['begin','delete','delete-private','purge']],
    ['references',['begin','delete','delete-private','purge','clear-profile']],
  ]){
    calls.length=0;failure=stage;
    assert.equal((await send()).status,500);
    assert.deepEqual(calls,expected);
  }
  calls.length=0;failure=null;
  const response=await send();
  assert.equal(response.status,200,JSON.stringify(await response.json()));
  assert.deepEqual(calls,['begin','delete','delete-private','purge','clear-profile','clear-personal','finish']);
});
