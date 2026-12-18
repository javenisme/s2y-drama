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
test('hosted 3D director opens, renders, captures and persists without model calls', {timeout:90_000}, async t => {
  const root=await mkdtemp(path.join(os.tmpdir(),'drama-3d-browser-'));let host:ReturnType<typeof createHostedApp>;
  const server=createAdaptorServer({fetch:r=>host.app.fetch(r)});server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address==='object');const origin=`http://127.0.0.1:${address.port}`;
  let paid=0;const userId='11111111-1111-4111-8111-111111111111';
  host=createHostedApp({root,origin,verify:async()=>({userId,key:'sk-fixture-not-real',studioOnly:false,expiresAt:Date.now()+600_000}),fetcher:async input=>{
    if(String(input).endsWith('/v1/models'))return Response.json({data:Object.values(DEFAULTS).map(id=>({id}))});paid++;throw new Error('No models allowed in 3D preview');
  }});
  const sign=await host.app.request('/api/dispike/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({credential:'fixture'})});const cookie=sign.headers.get('set-cookie')!.split(';')[0];
  const headers={Cookie:cookie,Origin:origin,'Content-Type':'application/json'};
  const {project}=await (await host.app.request('/api/projects',{method:'POST',headers,body:JSON.stringify({name:'3D regression'})})).json();
  const route=`/api/projects/${project.id}/canvases/${project.activeCanvasId}`;
  assert.equal((await host.app.request(route,{method:'PUT',headers,body:JSON.stringify({nodes:[{id:'stage',type:'stage3d',position:{x:100,y:100},data:{nodeType:'stage3d',label:'3D Director Stage',status:'idle'}}],edges:[]})})).status,200);
  const browser=await launchBrowser(t,{executablePath:process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader']});
  const page=await browser.newPage();await page.setViewport({width:1600,height:1000});const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.setRequestInterception(true);page.on('request',r=>{const url=new URL(r.url());if(url.origin==='https://dispike.com'){void r.respond({status:200,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true'},body:JSON.stringify(url.pathname==='/api/me/litellm-key'?{key:'sk-fixture-not-real'}:url.pathname==='/api/wallet/credits'?{credits:123.45}:{user:{email:'fixture@example.invalid'}})});return;}if(url.origin!==origin&&!['data:','blob:'].includes(url.protocol)){void r.abort();return;}void r.continue();});
  try{
    await page.goto(`${origin}/projects/${project.id}/canvas/${project.activeCanvasId}`,{waitUntil:'domcontentloaded'});await page.waitForSelector('.react-flow__node-stage3d');
    await page.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(e=>/Open 3D Director Desk|打开 3D 导演台/.test(e.textContent??''));if(!b)throw new Error('Missing director button');b.click();});
    await page.waitForSelector('[data-testid="director-3d-workbench"]');await page.waitForSelector('[data-testid="director-3d-workbench"] canvas');
    assert.doesNotMatch(await page.$eval('body',e=>e.textContent??''),/3D 预演、本地目录/);
    await page.click('[data-testid="d3d-capture-to-canvas-btn"]');
    await page.waitForFunction(()=>document.querySelectorAll('.react-flow__node-image').length>0,{timeout:25_000});
    await mkdir('.verify',{recursive:true});await page.screenshot({path:'.verify/drama-3d-preview-capture.png'});
    await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('.react-flow__node-image');await page.waitForSelector('.react-flow__node-stage3d');
    assert.equal(paid,0);assert.deepEqual(errors,[]);
  }finally{await page.close();await host.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(root,{recursive:true,force:true});}
});
