import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createAdaptorServer } from '@hono/node-server';
import { createHostedApp } from '../server/dispike/hosted.ts';
import { DEFAULTS } from '../server/dispike/catalog.ts';
import { launchBrowser } from './helpers/browser.ts';

process.env.OPENTV_TELEMETRY='0';process.env.DO_NOT_TRACK='1';process.env.OPENTV_PRISM_ENV='off';
test('hosted browser: branding, account connection, project canvas, popup-free model dispatch, billing and mobile', { timeout: 90_000 }, async t => {
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'drama-browser-')));let host:ReturnType<typeof createHostedApp>;let paid=0;let images=0;let videos=0;let signedIn=false;const videoBytes=await readFile(new URL('./fixtures/first-frame-video.mp4',import.meta.url));const usedModels:string[]=[];
  const server=createAdaptorServer({fetch:request=>host.app.fetch(request)});server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address==='object');const origin=`http://127.0.0.1:${address.port}`;
  const fetcher:typeof fetch=async (input,init)=>{
    if(String(input).endsWith('/v1/models'))return Response.json({data:[...Object.values(DEFAULTS),'seed-2-0-lite-260428'].map(id=>({id}))});
    if(String(input).endsWith('/v1/images/quote'))return Response.json({object:'image.quote',hold:{status:'held',credits:46},per_image:{status:'estimated',credits:46},settlement:'returned_images'});
    if(String(input).endsWith('/v1/videos/quote'))return Response.json({hold:{status:'held',credits:100}});
    if(String(input).endsWith('/v1/videos/charges'))return Response.json({data:[{id:'first-frame-fixture',status:'charged',credits:100}]});
    if(String(input).endsWith('/v1/videos/first-frame-fixture/content'))return new Response(new Uint8Array(videoBytes),{headers:{'Content-Type':'video/mp4'}});
    if(String(input).endsWith('/v1/videos/first-frame-fixture'))return Response.json({id:'first-frame-fixture',status:'completed'});
    if(String(input).endsWith('/v1/videos')){videos++;const body=JSON.parse(String(init?.body));assert.ok(body.input_reference?.startsWith('data:image/'));return Response.json({id:'first-frame-fixture'});}
    if(String(input).endsWith('/v1/images/generations')){images++;return Response.json({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='}]});}
    if(String(input).endsWith('/v1/chat/completions')){paid++;usedModels.push(JSON.parse(String(init?.body)).model);return Response.json({choices:[{message:{content:JSON.stringify({title:'测试故事',shots:[{scene:'街道',visual:'虚构角色站在温暖街头，3D 动画',motion:'缓慢推进',dialogue:'你好'}]})}}]});}
    throw new Error('Unexpected model request in browser fixture');
  };
  host=createHostedApp({root,origin,fetcher,verify:async()=>({userId:'11111111-1111-4111-8111-111111111111',key:'sk-fixture-not-real',studioOnly:false,expiresAt:Date.now()+600_000})});
  const browser=await launchBrowser(t,{executablePath:process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage();await page.setViewport({width:1440,height:1000});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));const dialogs:string[]=[];page.on('dialog',dialog=>{dialogs.push(dialog.message());void dialog.dismiss();});
  await page.setRequestInterception(true);
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.origin==='https://dispike.com'){
      const headers={'Content-Type':'application/json','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true'};
      const body=url.pathname==='/api/me/litellm-key'?{key:'sk-fixture-not-real'}:url.pathname==='/api/wallet/credits'?{credits:123.45}:{user:{email:'fixture@example.invalid'}};
      void request.respond({status:signedIn?200:401,headers,body:JSON.stringify(body)});return;
    }
    if(url.origin!==origin&&!['data:','blob:'].includes(url.protocol)){void request.abort();return;}
    void request.continue();
  });
  try{
    await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForSelector('.drama-welcome');
    assert.match(await page.title(),/Dispike Drama/);assert.doesNotMatch(await page.$eval('body',e=>e.textContent??''),/OpenDesign|OpenTV/);
    await page.waitForFunction(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.textContent?.includes('我已登录'));return b&&!b.disabled;});
    signedIn=true;await page.evaluate(()=>{[...document.querySelectorAll('button')].find(e=>e.textContent?.includes('我已登录'))?.click();});
    await page.waitForSelector('[data-testid="home-composer-input"]');
    await page.waitForSelector('[data-testid="home-featured-wall"]');
    assert.ok(await page.$('.otv-featured-card'));await mkdir('.verify',{recursive:true});await page.screenshot({path:'.verify/dispike-drama-create-restored.png',fullPage:false});
    assert.equal(await page.$('.drama-account'),null);assert.doesNotMatch(await page.$eval('body',e=>e.textContent??''),/退出 Drama|fixture@example.invalid/);
    await page.click('.otv-featured-card button');await page.waitForSelector('[data-testid="template-detail-dialog"]');await page.keyboard.press('Escape');
    await page.type('[data-testid="home-composer-input"]','写一个暖色3D原创故事');
    await page.evaluate(()=>{[...document.querySelectorAll('button')].find(e=>e.textContent?.includes('DeepSeek V4 Pro · Dispike'))?.click();});
    await page.waitForSelector('[role="listbox"]');
    assert.equal(await page.$('.otv-picker-popover [data-tone="price"]'),null);
    assert.doesNotMatch(await page.$eval('.otv-picker-popover',e=>e.textContent??''),/Dispike Credits|按实际用量计费/);
    const favorite='.otv-picker-popover .otv-picker-model-row .otv-picker-fav-btn';
    await page.click(favorite);assert.ok(await page.$(favorite+'[data-favorited]'));
    await page.click(favorite);assert.equal(await page.$(favorite+'[data-favorited]'),null);
    await page.setViewport({width:390,height:844});
    await page.waitForFunction(()=>{const p=document.querySelector('.otv-picker-popover')!.getBoundingClientRect();return p.left>=0&&p.right<=innerWidth;});
    assert.equal(await page.$eval('.otv-picker-popover',e=>e.scrollWidth<=e.clientWidth),true);
    await page.screenshot({path:'.verify/create-picker-mobile.png',fullPage:false});
    await page.setViewport({width:1440,height:1000});

    const savedPreference=page.waitForResponse(r=>r.url().endsWith('/api/settings')&&r.request().method()==='PATCH');
    await page.evaluate(()=>{[...document.querySelectorAll('[role="option"]')].find(e=>e.textContent?.includes('Seed 2.0 Lite'))?.dispatchEvent(new MouseEvent('click',{bubbles:true}));});
    assert.equal((await savedPreference).status(),200);
    await page.click('[data-testid="home-composer-launch"]');
    await page.waitForSelector('.react-flow');
    await page.waitForFunction(()=>document.querySelectorAll('.react-flow__node').length>=3);
    assert.equal(paid,1);assert.equal(usedModels[0],'seed-2-0-lite-260428');assert.deepEqual(dialogs,[]);
    await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForSelector('[data-testid="new-canvas-card"]');
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>e.textContent?.includes('Seed 2.0 Lite · Dispike')));
    await page.click('[data-testid="new-canvas-card"]');
    await page.waitForSelector('.react-flow',{timeout:20_000});await page.waitForSelector('.drama-director');
    await page.type('#drama-director-prompt','生成一个镜头的暖色3D短剧草稿');
    await page.click('.drama-director button');
    await page.waitForFunction(()=>document.querySelector('.drama-director pre')?.textContent?.includes('分镜草稿已保存'),{timeout:20_000});assert.equal(paid,2);
    assert.equal(usedModels[1],'seed-2-0-lite-260428');
    await page.waitForFunction(()=>document.querySelectorAll('.react-flow__node').length>=3);
    // Use the native node client as well as the director: it carries the legacy protocol headers.
    await page.click('.react-flow__node-image');
    await page.waitForSelector('[data-testid="dock-run-btn"]',{visible:true});
    const promptValue=await page.$eval('.otv-dock-prompt-input',element=>(element as HTMLTextAreaElement).value ?? element.textContent ?? '');assert.match(promptValue,/虚构角色/);
    await page.click('[data-testid="dock-run-btn"]');
    await page.waitForFunction(()=>document.querySelector('.react-flow__node-image')?.textContent?.includes('completed')||Boolean(document.querySelector('.react-flow__node-image img[src]')));
    assert.equal(images,1);assert.equal(paid,2);assert.deepEqual(dialogs,[]);
    await page.click('.react-flow__node-video');
    await page.waitForSelector('[data-testid="dock-run-btn"]',{visible:true});
    await page.click('[data-testid="dock-run-btn"]');
    await page.waitForSelector('.react-flow__node-video .otv-video-stage',{timeout:20_000});
    assert.equal(videos,1);assert.deepEqual(dialogs,[]);
    await mkdir('.verify',{recursive:true});await page.screenshot({path:'.verify/dispike-drama-workspace.png',fullPage:false});
    await page.goto(`${origin}/pricing`,{waitUntil:'domcontentloaded'});await page.waitForSelector('.tv-pricing');
    await page.waitForFunction(()=>document.querySelector('.tv-wallet')?.textContent?.includes('123.45 Credits'));
    await page.screenshot({path:'.verify/dispike-drama-credits-restored.png',fullPage:false});
    assert.ok(await page.$('.tv-packs'));assert.ok(await page.$('.tv-rates table'));assert.equal(await page.$('.drama-home'),null);
    await page.goto(`${origin}/usage`,{waitUntil:'domcontentloaded'});await page.waitForSelector('[data-testid="usage-cloud-balance"]');
    await page.waitForFunction(()=>document.querySelector('[data-testid="usage-cloud-balance"]')?.textContent?.includes('123.45 Credits'));
    await page.screenshot({path:'.verify/dispike-drama-cost-restored.png',fullPage:false});
    await page.setViewport({width:390,height:844});await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForSelector('[data-testid="home-composer-input"]');
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);assert.equal(overflow,false);
    await page.screenshot({path:'.verify/dispike-drama-mobile.png',fullPage:false});
    assert.deepEqual(errors,[]);
  }catch(error){console.error(JSON.stringify({paid,images,videos,errors,text:await page.$eval('body',e=>(e as HTMLElement).innerText.slice(-2200))}));throw error;}finally{await page.close();await host.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(root,{recursive:true,force:true});}
});
