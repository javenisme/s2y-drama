import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createAdaptorServer } from '@hono/node-server';
import { createHostedApp } from '../server/dispike/hosted.ts';
import { DEFAULTS } from '../server/dispike/catalog.ts';
import { launchBrowser } from './helpers/browser.ts';

process.env.OPENTV_TELEMETRY='0';process.env.DO_NOT_TRACK='1';process.env.OPENTV_PRISM_ENV='off';
test('hosted browser: branding, account connection, project canvas, director confirmation, billing and mobile', { timeout: 90_000 }, async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-browser-'));let host:ReturnType<typeof createHostedApp>;let paid=0;let signedIn=false;
  const server=createAdaptorServer({fetch:request=>host.app.fetch(request)});server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address==='object');const origin=`http://127.0.0.1:${address.port}`;
  const fetcher:typeof fetch=async input=>{
    if(String(input).endsWith('/v1/models'))return Response.json({data:Object.values(DEFAULTS).map(id=>({id}))});
    if(String(input).endsWith('/v1/images/quote'))return Response.json({object:'image.quote',hold:{status:'held',credits:46},per_image:{status:'estimated',credits:46},settlement:'returned_images'});
    if(String(input).endsWith('/v1/chat/completions')){paid++;return Response.json({choices:[{message:{content:JSON.stringify({title:'测试故事',shots:[{scene:'街道',visual:'虚构角色站在温暖街头，3D 动画',motion:'缓慢推进',dialogue:'你好'}]})}}]});}
    throw new Error('Unexpected model request in browser fixture');
  };
  host=createHostedApp({root,origin,fetcher,verify:async()=>({userId:'11111111-1111-4111-8111-111111111111',key:'sk-fixture-not-real',studioOnly:false,expiresAt:Date.now()+600_000})});
  const browser=await launchBrowser(t,{executablePath:process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage();await page.setViewport({width:1440,height:1000});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));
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
    const cancelledLaunch=new Promise<void>(resolve=>page.once('dialog',dialog=>{void dialog.dismiss().then(resolve);}));await page.click('[data-testid="home-composer-launch"]');await cancelledLaunch;
    await page.waitForSelector('.react-flow');assert.equal(paid,0);
    await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForSelector('[data-testid="new-canvas-card"]');
    await page.click('[data-testid="new-canvas-card"]');
    await page.waitForSelector('.react-flow',{timeout:20_000});await page.waitForSelector('.drama-director');
    assert.doesNotMatch(await page.$eval('body',e=>e.textContent??''),/登录 OpenDesign|OpenDesign TV/);
    await page.type('#drama-director-prompt','生成一个镜头的暖色3D短剧草稿');
    page.once('dialog',dialog=>{void dialog.dismiss();});await page.click('.drama-director button');
    await page.waitForFunction(()=>document.querySelector('.drama-director pre')?.textContent?.includes('已取消'));
    assert.equal(paid,0);
    page.once('dialog',dialog=>{void dialog.accept();});await page.click('.drama-director button');
    await page.waitForFunction(()=>document.querySelector('.drama-director pre')?.textContent?.includes('分镜草稿已保存'),{timeout:20_000});assert.equal(paid,1);
    await page.waitForFunction(()=>document.querySelectorAll('.react-flow__node').length>=3);
    // Use the native node client as well as the director: it carries the legacy protocol headers.
    await page.click('.react-flow__node-image');
    await page.waitForSelector('[data-testid="dock-run-btn"]',{visible:true});
    const promptValue=await page.$eval('.otv-dock-prompt-input',element=>(element as HTMLTextAreaElement).value ?? element.textContent ?? '');assert.match(promptValue,/虚构角色/);
    let cancelledQuote=false;const quoteDialog=new Promise<void>(resolve=>page.once('dialog',dialog=>{assert.match(dialog.message(),/0.46 Credits/);cancelledQuote=true;void dialog.dismiss().then(resolve);}));await page.click('[data-testid="dock-run-btn"]');await quoteDialog;
    await page.waitForFunction(()=>!(document.querySelector('[data-testid="dock-run-btn"]') as HTMLButtonElement)?.disabled);assert.equal(cancelledQuote,true);assert.equal(paid,1);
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
  }finally{await page.close();await host.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(root,{recursive:true,force:true});}
});
