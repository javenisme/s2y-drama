import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, writeFile, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHostedApp, allowedHostedRoute, safeHostedBody } from '../server/dispike/hosted.ts';
import { DispikeGateway, verifyCredential, signature, type AccountCredential } from '../server/dispike/gateway.ts';
import { allowedImageOutputUrl, DispikeProvider } from '../server/dispike/provider.ts';
import { DEFAULTS, dispikeCatalog } from '../server/dispike/catalog.ts';
import { EventBus, withEventScope } from '../server/events.ts';
import { ProjectStore } from '../server/projects/store.ts';

process.env.OPENTV_TELEMETRY = '0'; process.env.DO_NOT_TRACK = '1'; process.env.OPENTV_PRISM_ENV = 'off';
const userA = '11111111-1111-4111-8111-111111111111'; const userB = '22222222-2222-4222-8222-222222222222';
const origin = 'https://drama.dispike.com';
const credential = (userId = userA): AccountCredential => ({ userId, key: 'sk-test-not-real', studioOnly: false, expiresAt: Date.now() + 600_000 });
const fakeFetch: typeof fetch = async input => {
  const url = String(input);
  if (url.endsWith('/v1/models')) return Response.json({ data: Object.values(DEFAULTS).map(id => ({ id })) });
  throw new Error('Unexpected network request in offline test');
};
test('branding preserves valid HTTP header names and the existing server protocol', async () => {
  for (const file of ['web/src/api/client.ts','web/src/components/billing/Billing.tsx','web/src/components/canvas/useDockCostLabel.ts']) {
    const source=await readFile(file,'utf8');
    for(const match of source.matchAll(/['"](X-[^'"]+)['"]\s*:/g)) assert.doesNotThrow(()=>new Headers({[match[1]]:'fixture'}),match[1]);
    assert.equal(source.includes('X-Dispike Drama-'),false);
  }
  assert.match(await readFile('web/src/api/client.ts','utf8'),/X-OpenTV-Account-Scope/);
});
async function signedIn(app: ReturnType<typeof createHostedApp>['app'], userId: string) {
  const res = await app.request('/api/dispike/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: userId }) });
  assert.equal(res.status, 200, await res.clone().text());
  return res.headers.get('set-cookie')!.split(';')[0];
}
function request(cookie: string, method = 'GET', body?: unknown) { return { method, headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }; }

test('cloud allowlist rejects shell, filesystem, upstream accounts and mutation aliases', () => {
  for (const [method, route] of [['POST','/api/projects/link'],['POST','/api/projects/import'],['POST','/api/providers'],['POST','/api/mcp/setup'],['POST','/api/skills/import'],['POST','/api/agents/custom'],['GET','/api/diagnostics/export'],['GET','/api/opentv/projects'],['GET','/api/agent-models'],['POST','/api/projects/p/agent/sessions/s/turn'],['POST','/api/projects/p/3d/sculta/build']]) assert.equal(allowedHostedRoute(method,route),false,route);
  assert.equal(allowedHostedRoute('POST','/api/projects/p/canvases/c/nodes/n/run'),true);
  assert.equal(allowedHostedRoute('GET','/api/projects/p/assets/file'),true);
});
test('event delivery is account-scoped even for identical project IDs, including asynchronous emits', async () => {
  const bus=new EventBus();const a:unknown[]=[];const b:unknown[]=[];const local:unknown[]=[];
  const offA=withEventScope(userA,()=>bus.subscribe(event=>a.push(event)));const offB=withEventScope(userB,()=>bus.subscribe(event=>b.push(event)));const offLocal=bus.subscribe(event=>local.push(event));
  await withEventScope(userA,async()=>{await Promise.resolve();bus.emit({type:'project:updated',projectId:'same-project',payload:{name:'A private update'}});});
  assert.equal(a.length,1);assert.equal(b.length,0);assert.equal(local.length,0);
  withEventScope(userB,()=>bus.emit({type:'project:updated',projectId:'same-project'}));assert.equal(a.length,1);assert.equal(b.length,1);
  bus.emit({type:'project:updated',projectId:'same-project'});assert.equal(local.length,1);assert.equal(a.length,1);assert.equal(b.length,1);
  offA();offB();offLocal();assert.equal(bus.subscriberCount,0);
});
test('real SSE subscribers cannot receive another account update when project IDs collide', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-sse-'));const host=createHostedApp({root,origin,fetcher:fakeFetch,verify:async token=>credential(token)});
  try{
    const a=await signedIn(host.app,userA);const b=await signedIn(host.app,userB);
    for(const [cookie,userId] of [[a,userA],[b,userB]]){
      const created=await host.app.request('/api/projects',request(cookie,'POST',{name:'initialize runtime'}));assert.equal(created.status,201,await created.clone().text());
      // Imported historical projects can carry matching IDs. Set up that disk fixture without weakening the API's random-ID creation boundary.
      await new ProjectStore(path.join(root,userId,'projects')).createProject({id:'proj-shared',name:'own private project'});
    }
    const responseA=await host.app.request('/api/events?projectId=proj-shared',request(a));const responseB=await host.app.request('/api/events?projectId=proj-shared',request(b));
    const readerA=responseA.body!.getReader();const readerB=responseB.body!.getReader();await readerA.read();await readerB.read();
    const nextA=readerA.read();const nextB=readerB.read();
    const updated=await host.app.request('/api/projects/proj-shared',request(a,'PATCH',{name:'A private update'}));assert.equal(updated.status,200,await updated.clone().text());
    const eventA=await nextA;assert.match(new TextDecoder().decode(eventA.value),/A private update/);
    await readerB.cancel();assert.equal((await nextB).done,true,'B must have no queued update from A');await readerA.cancel();
  }finally{await host.close();await rm(root,{recursive:true,force:true});}
});
test('canvas data cannot carry arbitrary local paths, external media, shell commands or provider overrides', () => {
  for (const data of [{rootDir:'/etc'},{nodes:[{data:{providerId:'atlascloud'}}]},{nodes:[{data:{outputAssets:[{relativePath:'../../etc/passwd'}]}}]},{url:'http://169.254.169.254/metadata'},{command:'sh'}]) assert.equal(safeHostedBody(data),false);
  assert.equal(safeHostedBody({nodes:[{type:'image',data:{providerId:'dispike',prompt:'An https://example.com label',outputAssets:[{relativePath:'assets/a.png'}]}}]}),true);
});
test('key identity is authoritative, malformed identities and failed verification are refused', async () => {
  await assert.rejects(verifyCredential('sk-fake-test-key', async () => Response.json({info:{user_id:'../../host'}})));
  await assert.rejects(verifyCredential('sk-fake-test-key', async () => new Response('',{status:401})));
  const verified = await verifyCredential('sk-fake-test-key', async () => Response.json({info:{user_id:userA}})); assert.equal(verified.userId,userA);
});
test('gateway never falls back to another account, endpoint or unsigned annual key', async () => {
  const calls: string[]=[]; const gateway = new DispikeGateway(credential(), async(input,init) => { calls.push(String(input)); assert.equal(new Headers(init?.headers).get('authorization'),'Bearer sk-test-not-real'); return Response.json({ok:true}); });
  await gateway.request('/v1/models'); assert.deepEqual(calls,['https://tokenhub.dispike.com/v1/models']);
  await assert.rejects(gateway.request('//evil.example')); await assert.rejects(gateway.request('/v1/../key/info'));
  gateway.credential = {...credential(),expiresAt:0}; await assert.rejects(gateway.request('/v1/models')); assert.equal(calls.length,1);
  const before=process.env.STUDIO_GATEWAY_SIGNING_SECRET; delete process.env.STUDIO_GATEWAY_SIGNING_SECRET;
  gateway.credential={...credential(),studioOnly:true}; await assert.rejects(gateway.request('/v1/models')); assert.equal(calls.length,1);
  if(before) process.env.STUDIO_GATEWAY_SIGNING_SECRET=before;
  assert.match(signature('sk-test','POST','/v1/videos','test-signing-secret',1000),/^t=1,v1=[0-9a-f]{64}$/);
});
test('unauthenticated, cross-origin, missing-origin and secret-export requests fail closed', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-auth-')); const host=createHostedApp({root,origin,onError: error => console.error(error),fetcher:fakeFetch,verify:async token=>credential(token)});
  try {
    for(const route of ['/api/projects','/api/assets','/api/jobs','/api/providers'])assert.equal((await host.app.request(route)).status,401);
    for(const badOrigin of ['https://evil.example','null',''])assert.equal((await host.app.request('/api/dispike/session',{method:'POST',headers:{Origin:badOrigin,'Content-Type':'application/json'},body:JSON.stringify({credential:userA})})).status,403);
    const cookie=await signedIn(host.app,userA); assert.match(cookie,/dispike_drama=/);
    const session=await (await host.app.request('/api/dispike/session',request(cookie))).json(); assert.equal(session.userId,userA); assert.equal(JSON.stringify(session).includes('sk-'),false);
    assert.equal((await host.app.request('/api/providers',request(cookie,'POST',{id:'evil',apiKey:'secret'}))).status,403);
    assert.equal((await host.app.request('/api/dispike/session',request(cookie,'DELETE'))).status,200);
    assert.equal((await host.app.request('/api/projects',request(cookie))).status,401);
  }finally{await host.close();await rm(root,{recursive:true,force:true});}
});
test('two real hosted runtimes isolate projects, libraries, jobs, assets and persisted account data', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-tenants-')); let host=createHostedApp({root,origin,onError: error => console.error(error),fetcher:fakeFetch,verify:async token=>credential(token)});
  let projectId='';
  try {
    const a=await signedIn(host.app,userA);const b=await signedIn(host.app,userB);
    const created=await host.app.request('/api/projects',request(a,'POST',{name:'A private project',kind:'short-drama',aspectRatio:'9:16'}));assert.equal(created.status,201,await created.clone().text());
    const project=(await created.json()).project; projectId=project.id;
    const list=await host.app.request('/api/projects',request(b));assert.equal(list.status,200);assert.equal((await list.json()).projects.length,0);
    for(const route of [`/api/projects/${project.id}`,`/api/projects/${project.id}/assets`,`/api/projects/${project.id}/canvases/${project.activeCanvasId}`])assert.notEqual((await host.app.request(route,request(b))).status,200,route);
    assert.notEqual((await host.app.request(`/api/projects/${project.id}`,request(b,'DELETE'))).status,200);
    const modelResult=await host.app.request('/api/models',request(a));assert.equal(modelResult.status,200,await modelResult.clone().text());assert.equal(JSON.stringify(await modelResult.json()).includes('sk-test'),false);
    assert.equal((await host.app.request('/api/projects/link',request(a,'POST',{rootDir:'/tmp'}))).status,403);
    const changed=await host.app.request('/api/settings',request(a,'PATCH',{permissionMode:'full-access'}));assert.equal(changed.status,400);
    const config=await readFile(path.join(root,userA,'config.json'),'utf8');assert.equal(config.includes('sk-test'),false);
    await host.close(); host=createHostedApp({root,origin,onError: error => console.error(error),fetcher:fakeFetch,verify:async token=>credential(token)});
    assert.equal((await host.app.request('/api/projects',request(a))).status,401);
    const renewed=await signedIn(host.app,userA); const persisted=await host.app.request(`/api/projects/${project.id}`,request(renewed));assert.equal(persisted.status,200,await persisted.clone().text());
  }finally{await host.close();await rm(root,{recursive:true,force:true});}
  assert.ok(projectId);
});
test('paid calls require one-use confirmation; denied and replayed calls never reach a model', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-paid-'));let paid=0;
  const fetcher:typeof fetch=async(input,init)=>{
    if(String(input).endsWith('/v1/chat/completions')){paid++;return Response.json({choices:[{message:{content:'{"title":"测试","shots":[{"scene":"街头","visual":"一个虚构角色站在街头","motion":"缓慢推近","dialogue":"你好"}]}'}}]});}
    return fakeFetch(input,init);
  };
  const host=createHostedApp({root,origin,onError: error => console.error(error),fetcher,verify:async token=>credential(token)});
  try{
    const cookie=await signedIn(host.app,userA);const created=await host.app.request('/api/projects',request(cookie,'POST',{name:'Test'}));const {project}=await created.json();
    const body={projectId:project.id,canvasId:project.activeCanvasId,prompt:'写一个镜头'};
    assert.equal((await host.app.request('/api/dispike/director',request(cookie,'POST',body))).status,409);assert.equal(paid,0);
    const quoteResponse=await host.app.request('/api/dispike/quote',request(cookie,'POST',{path:'/api/dispike/director',body}));assert.equal(quoteResponse.status,200,await quoteResponse.clone().text());const {token}=await quoteResponse.json();
    const init=request(cookie,'POST',body);(init.headers as Record<string,string>)['x-dispike-confirmation']=token;
    const response=await host.app.request('/api/dispike/director',init);assert.equal(response.status,200,await response.clone().text());const result=await response.json();assert.equal(result.saved,true,JSON.stringify(result));assert.equal(paid,1);
    assert.equal((await host.app.request('/api/dispike/director',init)).status,409);assert.equal(paid,1);
    const canvasResponse=await host.app.request(`/api/projects/${project.id}/canvases/${project.activeCanvasId}`,request(cookie));const {canvas}=await canvasResponse.json();assert.equal(canvas.nodes.length,3);assert.equal(canvas.edges[0].targetHandle,'first_frame');
  }finally{await host.close();await rm(root,{recursive:true,force:true});}
});
test('gateway refusal prevents media submission and arbitrary media URLs are never fetched', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-media-'));let submitted=0;
  const fetcher:typeof fetch=async(input,init)=>{const url=String(input);if(url.endsWith('/v1/models'))return fakeFetch(input,init);if(url.endsWith('/quote'))return new Response('',{status:402});submitted++;throw new Error('unexpected paid request');};
  const provider=new DispikeProvider(path.join(root,'config.json'),root,new DispikeGateway(credential(),fetcher));
  try{
    await assert.rejects(provider.generateImage({prompt:'test',model:DEFAULTS.image}));assert.equal(submitted,0);
    await assert.rejects(provider.generateImage({prompt:'test',model:DEFAULTS.image,referenceImages:['http://169.254.169.254/latest/meta-data']}));assert.equal(submitted,0);
    await assert.rejects(provider.generateVideo({prompt:'test',model:DEFAULTS.video,video:'/etc/passwd'}));assert.equal(submitted,0);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('valid media adapters use the account gateway, preserve idempotency and persist the video receipt', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-adapters-'));const calls:Array<{path:string;body:any;idempotency:string|null}>=[];const receipts:unknown[]=[];
  const fetcher:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));const body=init?.body?JSON.parse(String(init.body)):null;calls.push({path:url.pathname,body,idempotency:new Headers(init?.headers).get('idempotency-key')});
    if(url.pathname==='/v1/models')return fakeFetch(input,init);
    if(url.pathname.endsWith('/quote'))return Response.json({hold:{status:'held',credits:46}});
    if(url.pathname==='/v1/images/generations')return Response.json({data:[{b64_json:Buffer.from('synthetic-image').toString('base64')}]});
    if(url.pathname==='/v1/videos'&&init?.method==='POST')return Response.json({id:'fixture-video'});
    if(url.pathname==='/v1/videos/charges')return Response.json({data:[{id:'fixture-video',status:'charged',credits:1515}]});
    if(url.pathname==='/v1/videos/fixture-video')return Response.json({status:'completed'});
    if(url.pathname==='/v1/videos/fixture-video/content')return new Response('synthetic-video',{headers:{'content-type':'video/mp4'}});
    if(url.pathname==='/v1/audio/speech')return new Response('synthetic-audio',{headers:{'content-type':'audio/mpeg'}});
    throw new Error('Unexpected adapter endpoint');
  };
  const provider=new DispikeProvider(path.join(root,'config.json'),root,new DispikeGateway(credential(),fetcher));
  try{
    const image=await provider.generateImage({model:DEFAULTS.image,prompt:'original character',idempotencyKey:'image-key'});assert.equal(image.outputs.length,1);
    const video=await provider.generateVideo({model:DEFAULTS.video,prompt:'slow dolly',duration:5,image:Buffer.from('reference'),idempotencyKey:'video-key',onReceipt:async receipt=>{receipts.push(receipt);}});assert.equal(video.predictionId,'fixture-video');assert.equal(receipts.length,2);assert.equal(video.estimatedCostUsd,1.515);assert.equal((receipts[1] as {actualCostUsd:number}).actualCostUsd,1.515);
    assert.equal((receipts[0] as {providerId:string}).providerId,'dispike');
    const submit=calls.find(c=>c.path==='/v1/videos'&&c.body);assert.equal(submit?.idempotency,'video-key');assert.equal(submit?.body.extra_body.ratio,undefined,'BytePlus first-frame requests must omit ratio');assert.match(submit?.body.input_reference,/^data:image/);
    const audio=await provider.generateAudio({model:DEFAULTS.audio,prompt:'你好',idempotencyKey:'audio-key'});assert.equal(audio.outputs[0].mimeType,'audio/mpeg');assert.equal(calls.find(c=>c.path==='/v1/audio/speech')?.idempotency,'audio-key');
    const paidBefore=calls.filter(c=>['/v1/images/generations','/v1/videos','/v1/audio/speech'].includes(c.path)).length;
    await assert.rejects(provider.generateImage({model:DEFAULTS.image,prompt:'x',mode:'upscale'}));
    await assert.rejects(provider.generateVideo({model:DEFAULTS.video,prompt:'x',mode:'video-extend'}));
    assert.equal(calls.filter(c=>['/v1/images/generations','/v1/videos','/v1/audio/speech'].includes(c.path)).length,paidBefore);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('an HTTP 200 quote with no usable hold cannot trigger a paid image request', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-quote-'));let paid=0;
  const provider=new DispikeProvider(path.join(root,'config.json'),root,new DispikeGateway(credential(),async(input,init)=>{
    if(String(input).endsWith('/models'))return fakeFetch(input,init);
    if(String(input).endsWith('/quote'))return Response.json({hold:{status:'unavailable'}});
    paid++;return new Response('unexpected');
  }));
  try{await assert.rejects(provider.generateImage({prompt:'test',model:DEFAULTS.image}));assert.equal(paid,0);}finally{await rm(root,{recursive:true,force:true});}
});

test('restored templates preserve native CRUD and instantiation with private account storage', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-templates-'));
  const host=createHostedApp({root,origin,fetcher:fakeFetch,verify:async token=>credential(token)});
  try {
    const a=await signedIn(host.app,userA),b=await signedIn(host.app,userB);
    const before=await host.app.request('/api/templates',request(a));assert.equal(before.status,200);assert.ok((await before.json()).templates.length>0);
    const template={id:'tpl-private-a',name:'A private template',nodes:[{id:'premise',type:'text',position:{x:0,y:0},data:{nodeType:'text',prompt:'An original story',status:'idle'}}],edges:[]};
    const saved=await host.app.request('/api/templates',request(a,'POST',template));assert.equal(saved.status,201,await saved.clone().text());
    const other=await host.app.request('/api/templates',request(b));assert.equal((await other.json()).templates.some((t:{id:string})=>t.id===template.id),false);
    const created=await host.app.request('/api/projects/from-template',request(a,'POST',{templateId:template.id}));assert.equal(created.status,202,await created.clone().text());const queued=await created.json();let result:any;for(let i=0;i<100;i++){await new Promise(resolve=>setTimeout(resolve,10));const snapshot=await host.app.request(`/api/jobs/${queued.jobId}?projectId=${queued.job.projectId}`,request(a));assert.equal(snapshot.status,200,await snapshot.clone().text());const value=await snapshot.json();if(value.result){result=value.result;break;}if(value.job.status==='failed')throw new Error(value.job.error);}assert.ok(result,'Template job finished');assert.equal(result.canvas.nodes[0].data.prompt,'An original story');
    const denied=await host.app.request(`/api/projects/${result.project.id}`,request(b));assert.notEqual(denied.status,200);
    const prices=await host.app.request('/api/pricing/go',request(a));assert.equal(prices.status,200);assert.ok((await prices.json()).every((r:{provider:string;price:string})=>r.provider==='Dispike'&&!r.price.includes('$')));
    const file=await readFile(path.join(root,userA,'templates.json'),'utf8');assert.match(file,/A private template/);assert.doesNotMatch(file,/sk-test/);
    assert.equal((await host.app.request('/api/templates/tpl-private-a',request(a,'DELETE'))).status,200);
  } finally {await host.close();await rm(root,{recursive:true,force:true});}
});


test('Seedream omits unsupported response_format and securely accepts provider image URLs', async () => {
  for (const url of ['http://a.volces.com/a','https://127.0.0.1/a','https://a.volces.com.evil.test/a','https://user:secret@a.volces.com/a','https://a.volces.com:444/a','https://a.volces.com/a#x']) assert.equal(allowedImageOutputUrl(url),false);
  assert.equal(allowedImageOutputUrl('https://ark-content.tos-cn-beijing.volces.com/result.png'),true);
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-image-url-'));let generated=0,downloaded=0;
  const fetcher:typeof fetch=async(input,init)=>{
    const url=String(input);
    if(url.endsWith('/v1/models'))return fakeFetch(input,init);
    if(url.endsWith('/quote'))return Response.json({hold:{status:'held',credits:46}});
    if(url.endsWith('/v1/images/generations')){generated++;assert.equal(JSON.parse(String(init?.body)).response_format,undefined);return Response.json({data:[{url:'https://ark-content.tos-cn-beijing.volces.com/result.png'}]});}
    assert.equal(url,'https://ark-content.tos-cn-beijing.volces.com/result.png');downloaded++;assert.equal(new Headers(init?.headers).get('authorization'),null);assert.equal(init?.redirect,'error');return new Response('fixture-image',{headers:{'content-type':'image/png'}});
  };
  try { const provider=new DispikeProvider(path.join(root,'config.json'),root,new DispikeGateway(credential(),fetcher));const result=await provider.generateImage({model:DEFAULTS.image,prompt:'original robot'});assert.equal(result.outputs.length,1);assert.equal(generated,1);assert.equal(downloaded,1); }
  finally {await rm(root,{recursive:true,force:true});}
});


test('Adapt history loads empty and persisted sessions without leaking across accounts', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drama-adapt-history-'));
  const host = createHostedApp({ root, origin, fetcher: fakeFetch, verify: async token => credential(token) });
  try {
    const route = '/api/remake/adapt/sessions';
    assert.equal((await host.app.request(route)).status, 401);
    const a = await signedIn(host.app, userA); const b = await signedIn(host.app, userB);
    const empty = await host.app.request(route, request(a));
    assert.equal(empty.status, 200); assert.deepEqual(await empty.json(), { sessions: [] });
    const store = new ProjectStore(path.join(root, userA, 'projects'));
    await store.withUserDataScope({ accountId: userA, workspaceId: userA }, async () => {
      const dir = path.join(store.userDataRoot!, '.adaptations', 'adapt-private');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'analysis.json'), JSON.stringify({ id: 'adapt-private', sourceTitle: 'A private breakdown', sourceKind: 'story', suggestions: [], beats: [], createdAt: '2026-12-16T20:00:00.000Z' }));
    });
    const populated = await host.app.request(route, request(a));
    assert.equal(populated.status, 200);
    assert.equal((await populated.json()).sessions[0].sourceTitle, 'A private breakdown');
    const other = await host.app.request(route, request(b));
    assert.equal(other.status, 200); assert.deepEqual(await other.json(), { sessions: [] });
    const detail = '/api/remake/adapt/adapt-private';
    assert.equal((await host.app.request(detail, request(a))).status, 200);
    assert.equal((await host.app.request(detail, request(b))).status, 404);
    for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal((await host.app.request(route, request(a, method, {}))).status, 403);
    for (const route of ['/api/remake/adapt/analyze', '/api/remake/adapt/draft-script', '/api/remake/adapt/build-workflow']) assert.equal(allowedHostedRoute('POST', route), false);
  } finally { await host.close(); await rm(root, { recursive: true, force: true }); }
});


test('live account catalog discovers compatible text updates and keeps media behind implemented profiles', () => {
  const ids = new Set(['gpt-6.2-sol', 'gemini-4-hydrogen', 'glm-5-4-261123', 'future-text', 'future-multimodal', 'gpt-image-2', 'wand-1.5-pro', 'speech-2.6-turbo', 'smart_router', 'bad/../model']);
  const rows = [
    { id: 'gpt-6.2-sol', mode: 'chat' }, { id: 'gemini-4-hydrogen', mode: 'chat' },
    { id: 'future-text', mode: 'chat' }, { id: 'future-text', mode: 'image_generation' },
    { id: 'future-multimodal', mode: 'unknown' }, { id: 'gpt-image-2', mode: 'chat' },
    { id: 'bad/../model', mode: 'chat' }, { id: 'not-in-account', mode: 'chat' }, null,
  ];
  const models = dispikeCatalog(ids, rows);
  assert.deepEqual(models.map(model => model.id), ['gpt-6.2-sol', 'gemini-4-hydrogen', 'glm-5-4-261123', 'future-text']);
  assert.ok(models.every(model => model.modality === 'text' && model.providerId === 'dispike'));
  assert.equal(dispikeCatalog(new Set(['gpt-6.2-sol']), [{ id: 'gpt-6.2-sol', mode: 'image_generation' }]).length, 0);
  assert.equal(dispikeCatalog(new Set(['xcity/claude-opus-5-5']))[0].displayName, 'Claude Opus 5.5');
});

test('model refresh follows account permission changes and forwards a newly available text model', async () => {
  let allowed = true; const paid: Array<Record<string, unknown>> = [];
  const provider = new DispikeProvider('/tmp/unused-drama-config', '/tmp', new DispikeGateway(credential(), async (input, init) => {
    if (String(input).endsWith('/v1/models')) return Response.json({ data: allowed ? [{ id: 'gpt-6.2-sol', mode: 'chat' }] : [] });
    paid.push(JSON.parse(String(init?.body)));
    return Response.json({ choices: [{ message: { content: 'A new scene.' } }], usage: { total_tokens: 12 } });
  }));
  const models = await provider.listModelsWithWarnings({ refresh: true });
  assert.deepEqual(models.models.map(model => model.id), ['gpt-6.2-sol']);
  const result = await provider.generateText({ model: 'gpt-6.2-sol', messages: [{ role: 'user', content: 'Write a scene.' }], maxTokens: 64 });
  assert.equal(result.content, 'A new scene.'); assert.equal(paid[0].model, 'gpt-6.2-sol'); assert.equal(paid[0].max_completion_tokens, 64); assert.equal('max_tokens' in paid[0], false);
  allowed = false; await provider.listModelsWithWarnings({ refresh: true });
  await assert.rejects(provider.generateText({ model: 'gpt-6.2-sol', messages: [{ role: 'user', content: 'Do not submit.' }] }), /当前账户不支持/);
  assert.equal(paid.length, 1);
});

test('unsupported Agent tool calls fail before dispatch instead of silently dropping tools', async () => {
  let calls = 0; const provider = new DispikeProvider('/tmp/unused-drama-config', '/tmp', new DispikeGateway(credential(), async () => { calls++; throw new Error('No request expected'); }));
  await assert.rejects(provider.generateText({ messages: [{ role: 'user', content: 'Use a tool.' }], tools: [{ type: 'function', function: { name: 'lookup', description: 'Look up a value', parameters: { type: 'object', properties: {} } } }] }), /尚未就绪/);
  await assert.rejects(provider.generateText({ messages: [{ role: 'tool', tool_call_id: 'call-test', content: 'result' }] }), /尚未就绪/);
  assert.equal(calls, 0);
});

test('additional Seedance profiles validate modes and do not send unsupported audio parameters', async () => {
  const provider = new DispikeProvider('/tmp/unused-drama-config', '/tmp', new DispikeGateway(credential(), async () => Response.json({ data: [{ id: 'seedance-1-0-pro-250528' }, { id: 'dreamina-seedance-2-0-fast-260128' }] })));
  const legacy = await provider.videoBody({ model: 'seedance-1-0-pro-250528', prompt: 'A calm garden.', duration: 5 });
  assert.equal('generate_audio' in legacy.extra_body, false);
  const fast = await provider.videoBody({ model: 'dreamina-seedance-2-0-fast-260128', prompt: 'A calm garden.', duration: 10, generateAudio: false });
  assert.equal(fast.extra_body.generate_audio, false); assert.equal(fast.seconds, '10');
  await assert.rejects(provider.videoBody({ model: legacy.model, prompt: 'x', generateAudio: true }), /不支持生成视频声音/);
  await assert.rejects(provider.videoBody({ model: legacy.model, prompt: 'x', duration: 8 }), /视频时长/);
  await assert.rejects(provider.videoBody({ model: legacy.model, prompt: 'x', resolution: '4k' }), /分辨率/);
});


test('hosted confirmation quote uses the same legacy video profile as dispatch', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drama-model-quote-')); const quotes: Array<Record<string, unknown>> = [];
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).endsWith('/v1/models')) return Response.json({ data: [{ id: 'seedance-1-0-pro-250528' }] });
    if (String(input).endsWith('/v1/videos/quote')) { quotes.push(JSON.parse(String(init?.body))); return Response.json({ hold: { status: 'held', credits: 10 } }); }
    throw new Error('Unexpected generation before confirmation');
  };
  const host = createHostedApp({ root, origin, fetcher, verify: async token => credential(token) });
  try {
    const cookie = await signedIn(host.app, userA);
    const created = await host.app.request('/api/projects', request(cookie, 'POST', { name: 'Quote fixture' }));
    const { project } = await created.json(); const prefix = `/api/projects/${project.id}/canvases/${project.activeCanvasId}`;
    const saved = await host.app.request(prefix, request(cookie, 'PUT', { nodes: [{ id: 'clip', type: 'video', position: { x: 0, y: 0 }, data: { nodeType: 'video', model: 'seedance-1-0-pro-250528', providerId: 'dispike', prompt: 'A calm garden.', mode: 'text-to-video', durationSec: 5, generateAudio: false, status: 'idle' } }], edges: [] }));
    assert.equal(saved.status, 200, await saved.clone().text());
    const quoted = await host.app.request('/api/dispike/quote', request(cookie, 'POST', { path: prefix + '/nodes/clip/run', body: {} }));
    assert.equal(quoted.status, 200, await quoted.clone().text()); assert.equal(quotes.length, 1);
    assert.equal(quotes[0].model, 'seedance-1-0-pro-250528');
    assert.equal('generate_audio' in (quotes[0].extra_body as Record<string, unknown>), false);
    assert.equal(quotes[0].seconds, '5');
  } finally { await host.close(); await rm(root, { recursive: true, force: true }); }
});

test('native preference persists only for an account-authorized text model', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drama-pref-'));
  const host = createHostedApp({ root, origin, fetcher: fakeFetch, verify: async token => credential(token) });
  try {
    const a = await signedIn(host.app, userA); const b = await signedIn(host.app, userB);
    const saved = await host.app.request('/api/settings', request(a, 'PATCH', { defaultAgent: { agentId: 'opentv-native', modelId: 'byok:dispike:' + DEFAULTS.text } }));
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal((await (await host.app.request('/api/settings', request(a))).json()).settings.defaultAgent.modelId, 'byok:dispike:' + DEFAULTS.text);
    assert.notEqual((await (await host.app.request('/api/settings', request(b))).json()).settings.defaultAgent?.modelId, DEFAULTS.text);
    for (const payload of [{ defaultAgent: { agentId: 'claude-code', modelId: 'byok:dispike:' + DEFAULTS.text } }, { defaultAgent: { agentId: 'opentv-native', command: 'sh' } }, { permissionMode: 'full-access' }, { defaultAgent: [] }, { defaultAgent: { agentId: 'opentv-native', modelId: 'byok:other:' + DEFAULTS.text } }, { defaultAgent: { agentId: 'opentv-native', modelId: 'byok:%ZZ:model' } }]) {
      assert.notEqual((await host.app.request('/api/settings', request(a, 'PATCH', payload))).status, 200);
    }
    assert.equal((await host.app.request('/api/settings', request(a, 'PATCH', { defaultAgent: { agentId: 'opentv-native', modelId: 'not-in-account' } }))).status, 403);
    assert.equal((await (await host.app.request('/api/settings', request(a))).json()).settings.defaultAgent.modelId, 'byok:dispike:' + DEFAULTS.text);
    assert.equal((await host.app.request('/api/settings', request(a, 'PATCH', { defaultAgent: { agentId: 'opentv-native', modelId: 'default' } }))).status, 200);
  } finally { await host.close(); await rm(root, { recursive: true, force: true }); }
});

test('single first-frame video ignores only the identical workflow reference, never additional media', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'drama-first-frame-')));
  const image = path.join(root, 'frame.png'); await writeFile(image, Buffer.from('first-frame-fixture'));
  let quotes = 0;
  const provider = new DispikeProvider(path.join(root, 'config.json'), root, new DispikeGateway(credential(), async (input, init) => {
    if (String(input).endsWith('/v1/models')) return fakeFetch(input, init);
    quotes++; throw new Error('No extra media may reach a quote or generation');
  }));
  const req = { model: DEFAULTS.video, prompt: 'Move gently', mode: 'image-to-video', image, referenceImages: [image], duration: 5, generateAudio: false };
  try {
    const body = await provider.videoBody(req); assert.equal(typeof body.input_reference, 'string'); assert.ok(body.input_reference?.startsWith('data:image/png;base64,'));
    assert.equal('referenceImages' in body, false);
    for (const extra of [{ referenceImages: [image, path.join(root, 'other.png')] }, { lastImage: image }, { video: image }, { audio: image }]) {
      await assert.rejects(provider.generateVideo({ ...req, ...extra }), /当前云端适配支持/);
    }
    assert.equal(quotes, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('hosted previews stream originals and enforce tenant and path boundaries', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-previews-'));
  const host=createHostedApp({root,origin,fetcher:fakeFetch,verify:async token=>credential(token)});
  try {
    const a=await signedIn(host.app,userA); const b=await signedIn(host.app,userB);
    const created=await host.app.request('/api/projects',request(a,'POST',{name:'Preview regression'}));
    const {project}=await created.json(); const base=`/api/projects/${project.id}`;
    const store=new ProjectStore(path.join(root,userA,'projects'));
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKp8AAAAASUVORK5CYII=','base64');
    const asset=await store.saveAssetBuffer(project.id,{filename:'fixture.png',buffer:png,kind:'image'});
    const query=`?path=${encodeURIComponent(asset.relativePath)}`;
    const file=await host.app.request(base+'/assets/file'+query,request(a));
    assert.equal(file.status,200);assert.deepEqual(Buffer.from(await file.arrayBuffer()),png);
    const head=await host.app.request(base+'/assets/file'+query,request(a,'HEAD'));assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);
    const rangeInit=request(a); (rangeInit.headers as Record<string,string>).Range='bytes=0-7';
    const range=await host.app.request(base+'/assets/file'+query,rangeInit);assert.equal(range.status,206);assert.deepEqual(Buffer.from(await range.arrayBuffer()),png.subarray(0,8));
    const recovery=base+'/assets/recovery'+query+'&assetId='+asset.id;
    const status=await host.app.request(recovery,request(a));assert.equal(status.status,200);assert.equal((await status.json()).status,'ready');
    assert.equal((await host.app.request(recovery,request(a,'PUT'))).status,403);
    const health=base+`/canvases/${project.activeCanvasId}/media-health`;assert.equal((await host.app.request(health,request(a))).status,200);
    const thumb=await host.app.request(base+'/assets/thumb'+query+'&w=320',request(a));
    assert.equal(thumb.status,200);assert.equal(thumb.headers.get('content-type'),'image/png');assert.ok((await thumb.arrayBuffer()).byteLength>0);
    for(const route of [base+'/assets/file'+query,base+'/assets/thumb'+query+'&w=320',recovery,health]) {
      assert.equal((await host.app.request(route)).status,401);
      assert.notEqual((await host.app.request(route,request(b))).status,200);
    }
    assert.equal((await host.app.request(base+'/assets/file?path=..%2Fconfig.json',request(a))).status,403);
    const invalidThumb=await host.app.request(base+'/assets/thumb?path=..%2Fconfig.json',request(a));assert.equal(invalidThumb.status,400);
  } finally {await host.close();await rm(root,{recursive:true,force:true});}
});

test('browser 3D scenes persist while local execution stays blocked', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-stage-'));
  const host=createHostedApp({root,origin,fetcher:fakeFetch,verify:async token=>credential(token)});
  try {
    const a=await signedIn(host.app,userA);
    const created=await host.app.request('/api/projects',request(a,'POST',{name:'3D persistence'}));const {project}=await created.json();
    const route=`/api/projects/${project.id}/canvases/${project.activeCanvasId}`;
    const nodes=[{id:'stage',type:'stage3d',position:{x:0,y:0},data:{nodeType:'stage3d',status:'idle',stage3d:{actors:[],props:[],cameras:[]}}},{id:'text',type:'text',position:{x:500,y:0},data:{nodeType:'text',model:DEFAULTS.text,providerId:'dispike',prompt:'test'}}];
    const saved=await host.app.request(route,request(a,'PUT',{nodes,edges:[]}));assert.equal(saved.status,200,await saved.clone().text());
    const canvas=await (await host.app.request(route,request(a))).json();assert.equal(canvas.canvas.nodes[0].type,'stage3d');
    const quote=(nodeIds:string[])=>host.app.request('/api/dispike/quote',request(a,'POST',{path:route+'/run',body:{nodeIds}}));
    assert.equal((await quote(['stage'])).status,400);assert.equal((await quote(['text'])).status,200);
    assert.equal((await host.app.request(`/api/projects/${project.id}/3d/sculta/build`,request(a,'POST',{code:'test'}))).status,403);
    assert.equal(safeHostedBody({type:'stage3d',command:'sh'}),false);
  } finally {await host.close();await rm(root,{recursive:true,force:true});}
});

test('hosted interactive stories stay private and prepare generation only through guarded canvas dispatch', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drama-interactive-hosted-'));
  let catalogReads = 0;
  const host = createHostedApp({ root, origin, verify: async token => credential(token), fetcher: async (input, init) => {
    if (String(input).endsWith('/v1/models')) catalogReads++;
    return fakeFetch(input, init);
  } });
  try {
    const a = await signedIn(host.app, userA), b = await signedIn(host.app, userB);
    const project = (await (await host.app.request('/api/projects', request(a, 'POST', { name: 'Private branching film' }))).json()).project;
    const collection = `/api/projects/${project.id}/interactive`;
    const response = await host.app.request(collection, request(a, 'POST', { mode: 'blank', title: 'Internal only', renderVideos: false }));
    assert.equal(response.status, 201, await response.clone().text());
    const { story } = await response.json();
    assert.ok(story.nodes.length);
    const item = collection + '/' + story.id;
    assert.equal((await host.app.request(item)).status, 401);
    assert.notEqual((await host.app.request(item, request(b))).status, 200);
    const listB = await (await host.app.request('/api/interactive/stories', request(b))).json();
    assert.equal(listB.stories.length, 0);
    const input = { nodeId: story.nodes[0].id, target: 'image', model: DEFAULTS.image, inheritParentLastFrame: false };
    assert.equal((await host.app.request(item + '/generate-node', request(a, 'POST', input))).status, 403);
    assert.equal((await host.app.request(item + '/generate-batch', request(a, 'POST', { target: 'image' }))).status, 403);
    const preparedResponse = await host.app.request(item + '/prepare-generation', request(a, 'POST', input));
    assert.equal(preparedResponse.status, 200, await preparedResponse.clone().text());
    const prepared = await preparedResponse.json();
    assert.equal(prepared.modelId, DEFAULTS.image);
    assert.equal(prepared.canvas.nodes.find((node: {id: string}) => node.id === prepared.canvasNodeId).data.providerId, 'dispike');
    assert.ok(catalogReads > 0);
    const runPath = `/api/projects/${project.id}/canvases/${prepared.canvasId}/nodes/${prepared.canvasNodeId}/run`;
    assert.equal((await host.app.request(runPath, request(a, 'POST', { expectedRevision: prepared.canvas.revision }))).status, 409);
    assert.equal((await host.app.request(item + '/canvas-sync', request(a, 'POST', {
      nodeId: input.nodeId, expectedCanvasId: prepared.canvasId, expectedCanvasNodeId: 'rebound-node',
    }))).status, 409);
  } finally { await host.close(); await rm(root, { recursive: true, force: true }); }
});

test('interactive shares require owner authentication, isolate accounts and revoke public playback', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drama-public-story-'));
  const host = createHostedApp({ root, origin, fetcher: fakeFetch, verify: async token => credential(token) });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  const a = await signedIn(host.app, userA); const b = await signedIn(host.app, userB);
  const created = await host.app.request('/api/projects', request(a, 'POST', { name: 'Share test' }));
  const { project } = await created.json();
  const store = new ProjectStore(path.join(root, userA, 'projects'));
  const { InteractiveStoryService } = await import('../server/interactive/service.ts');
  const service = new InteractiveStoryService(store);
  const { story } = await service.createStory(project.id, { mode: 'blank' });
  const asset = await store.saveAssetBuffer(project.id, { filename: 'frame.png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
  story.nodes[0].media = { kind: 'image', assetPath: asset.relativePath, durationMs: 1000 };
  story.nodes[0].role = 'ending'; story.nodes[0].ending = { id: 'end', title: 'End', kind: 'good' };
  story.nodes[0].visualPrompt = 'PRIVATE_PROMPT_NOT_PUBLIC';
  await service.saveStory(project.id, story);
  const route = `/api/projects/${project.id}/interactive/${story.id}/share`;
  assert.equal((await host.app.request(route)).status, 401);
  assert.equal((await host.app.request(route, request(b, 'POST'))).status, 404);
  const published = await host.app.request(route, request(a, 'POST'));
  assert.equal(published.status, 200, await published.clone().text());
  const { url } = await published.json();
  const page = await host.app.request(new URL(url).pathname);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy')!, /sandbox allow-scripts/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await page.text(), /PRIVATE_PROMPT_NOT_PUBLIC/);
  assert.equal((await host.app.request(route, request(b, 'DELETE'))).status, 404);
  assert.equal((await host.app.request(route, request(a, 'DELETE'))).status, 200);
  assert.equal((await host.app.request(new URL(url).pathname)).status, 404);
});

test('hosted link previews reject anonymous, private destinations and extra credential fields without model dispatch', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drama-link-api-'));
  let calls = 0;
  const host = createHostedApp({ root, origin, fetcher: async () => { calls++; throw new Error('No model expected'); }, verify: async token => credential(token) });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  const route = '/api/remake/adapt/link-preview';
  assert.equal((await host.app.request(route, { method: 'POST' })).status, 403);
  const cookie = await signedIn(host.app, userA);
  assert.equal((await host.app.request(route, request(cookie, 'POST', { videoUrl: 'https://example.org/a.mp4', cookies: 'private' }))).status, 400);
  const unsafe = await host.app.request(route, request(cookie, 'POST', { videoUrl: 'http://127.0.0.1/private.mp4' }));
  assert.equal(unsafe.status, 422);
  assert.equal((await unsafe.json()).code, 'UNSAFE_URL');
  assert.equal(calls, 0);
  assert.equal((await host.app.request('/api/remake/adapt/analyze', request(cookie, 'POST', { videoUrl: 'https://example.org/a.mp4' }))).status, 403);
});

test('voice planning is account scoped, one-use paid text only, revision-bound, and never modifies the canvas', async () => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-voice-')); let paid=0;
  const fetcher:typeof fetch=async(input,init)=>{
    if(String(input).endsWith('/v1/chat/completions')) { paid++; return Response.json({choices:[{message:{content:JSON.stringify({summary:'新增文本',actions:[{type:'addNode',nodeType:'text',label:'故事',prompt:'故事开头'}]})}}]}); }
    return fakeFetch(input,init);
  };
  const host=createHostedApp({root,origin,fetcher,verify:async token=>credential(token)});
  try {
    const cookie=await signedIn(host.app,userA); const other=await signedIn(host.app,userB);
    const {project}=await (await host.app.request('/api/projects',request(cookie,'POST',{name:'Voice'}))).json();
    const url=`/api/projects/${project.id}/canvases/${project.activeCanvasId}`;
    const {canvas}=await (await host.app.request(url,request(cookie))).json();
    const body={projectId:project.id,canvasId:project.activeCanvasId,prompt:'新建文本节点',revision:canvas.revision};
    const route='/api/dispike/voice/plan';
    assert.equal((await host.app.request(route,request(cookie,'POST',body))).status,409); assert.equal(paid,0);
    const denied=await host.app.request('/api/dispike/quote',request(other,'POST',{path:route,body})); assert.notEqual(denied.status,200); assert.equal(paid,0);
    const {token}=await (await host.app.request('/api/dispike/quote',request(cookie,'POST',{path:route,body}))).json();
    const init=request(cookie,'POST',body); (init.headers as Record<string,string>)['x-dispike-confirmation']=token;
    const response=await host.app.request(route,init); assert.equal(response.status,200,await response.clone().text()); assert.equal(paid,1);
    assert.equal((await response.json()).plan.actions[0].type,'addNode');
    assert.equal((await host.app.request(route,init)).status,409); assert.equal(paid,1);
    const after=await (await host.app.request(url,request(cookie))).json(); assert.deepEqual(after.canvas.nodes,canvas.nodes); assert.equal(after.canvas.revision,canvas.revision);
  } finally { await host.close(); await rm(root,{recursive:true,force:true}); }
});
