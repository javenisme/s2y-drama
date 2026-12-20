import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { hostedTemplateCatalogOptions } from '../server/dispike/template-catalog.ts';
import { PrismTemplateCatalog } from '../server/projects/prism-templates.ts';
import { TemplateStore } from '../server/projects/templates.ts';
import { bindDispikeTemplateModel } from '../shared/dispike-template-models.ts';
import { dispikeCatalog, DEFAULTS } from '../server/dispike/catalog.ts';
import type { CanvasNodeData } from '../shared/types.ts';

process.env.OPENTV_TELEMETRY = '0';
test('reviewed publication: offline, localized, visible only, custom templates and legacy links preserved', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'drama-catalog-'));
  try {
    let fetched = 0;
    const catalog = new PrismTemplateCatalog({ ...hostedTemplateCatalogOptions(dir), fetcher: async () => { fetched++; throw new Error('Unexpected live channel access'); } });
    const cn = await catalog.listPrismTemplates('zh-CN');
    const en = await catalog.listPrismTemplates('en-US', true);
    assert.equal(cn.length, 139); assert.equal(en.length, 139);
    assert.equal(cn.filter(t => t.workflowMode === 'canvas').length, 112);
    assert.equal(cn.filter(t => t.workflowMode === 'agent-remix').length, 27);
    assert.equal(new Set(cn.map(t => t.id)).size, 139);
    assert.equal(cn.every(t => t.author && t.i18n?.['en-US']?.name), true);
    assert.notEqual(cn[0].name, en[0].name);
    assert.equal(cn.every(t => t.publicationId === '3f97ef92-bd5b-4a82-839c-62e965735fe8'), true);
    const store = new TemplateStore(path.join(dir, 'templates.json'), catalog);
    await store.saveTemplate({ name: 'My custom template', nodes: [], edges: [] });
    assert.equal((await store.listTemplates()).length, 140);
    assert.ok(await store.getTemplate('tpl-short-drama-9x16'));
    assert.equal(fetched, 0);
    const status = await catalog.getStatus(); assert.equal(status.prismCount, 139); assert.equal(status.usingSnapshot, true);
    const lock = hostedTemplateCatalogOptions(dir).pinnedPublication!;
    const bad = new PrismTemplateCatalog({ env: 'prod', cacheDir: dir, pinnedPublication: { ...lock, sha256: '0'.repeat(64) }, fetcher: async () => { fetched++; throw new Error('network'); } });
    assert.deepEqual(await bad.listPrismTemplates(), []);
    assert.match((await bad.getStatus()).lastError!, /integrity/);
    assert.equal(fetched, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('template model mapping uses only available account models and preserves specialized workflows', () => {
  const models = dispikeCatalog(new Set(Object.values(DEFAULTS)));
  for (const [type, modality] of [['image','image'],['video','video'],['audio','audio'],['text','text'],['script','text']] as const) {
    const data: Partial<CanvasNodeData> = { model: 'external/unsupported-model', providerId: 'external', status: 'idle' };
    assert.equal(bindDispikeTemplateModel(type, data, models), true);
    assert.equal(data.providerId, 'dispike'); assert.equal(data.model, DEFAULTS[modality]);
    const denied: Partial<CanvasNodeData> = { model: 'external/unsupported-model' };
    assert.equal(bindDispikeTemplateModel(type, denied, []), false); assert.equal(denied.model, 'external/unsupported-model');
  }
  for (const data of [{ mode: 'music' }, { audioTrackKind: 'bgm' }, { audioTrackKind: 'sfx' }]) {
    assert.equal(bindDispikeTemplateModel('audio', data as Partial<CanvasNodeData>, models), false);
  }
  assert.equal(bindDispikeTemplateModel('video', { mode: 'lip-sync' }, models), false);
  assert.equal(bindDispikeTemplateModel('video', {}, models, 3), false);
  assert.equal(bindDispikeTemplateModel('image', {}, models.map(m => ({ ...m, available: false }))), false);
});

test('imported preview edits preserve exact stored assets but reject new URLs, paths, providers and cross-node copies', async () => {
  const { preservedTemplatePreviewBody } = await import('../server/dispike/template-edit.ts');
  const { safeHostedBody } = await import('../server/dispike/hosted.ts');
  const previous = { nodes: [{id:'n-image',type:'image',data:{label:'preview',providerId:'dispike',outputAssets:[{id:'a-1',kind:'image',relativePath:'remote/a.png',url:'https://r.open-design.ai/files/example'}]}}],edges:[] } as unknown as import('../shared/types.ts').CanvasDocument;
  const body = { nodes: structuredClone(previous.nodes), edges: [] };
  assert.equal(safeHostedBody(body), false);
  assert.equal(safeHostedBody(preservedTemplatePreviewBody(body, previous)), true);
  assert.ok(body.nodes[0].data.outputAssets![0].url, 'validation must not mutate saved content');
  for (const patch of [{url:'https://evil.example/a.png'},{relativePath:'../../a.png'},{id:'new-asset'},{sourceProjectId:'other-project'},{kind:'video'}]) {
    const changed = structuredClone(body); Object.assign(changed.nodes[0].data.outputAssets![0], patch);
    assert.equal(safeHostedBody(preservedTemplatePreviewBody(changed, previous)), false);
  }
  const copied = structuredClone(body); copied.nodes[0].id='different-node';
  assert.equal(safeHostedBody(preservedTemplatePreviewBody(copied, previous)), false);
  const foreign = structuredClone(body); foreign.nodes[0].data.providerId='external';
  assert.equal(safeHostedBody(preservedTemplatePreviewBody(foreign, previous)), false);
  assert.equal(safeHostedBody(preservedTemplatePreviewBody(body, {nodes:[]} as unknown as import('../shared/types.ts').CanvasDocument)), false);
});

test('hosted PUT saves original imported preview but rejects URL replacement and another account', async () => {
  const { createHostedApp } = await import('../server/dispike/hosted.ts');
  const { ProjectStore } = await import('../server/projects/store.ts');
  const root = await mkdtemp(path.join(os.tmpdir(), 'drama-template-edit-'));
  const origin = 'https://drama.dispike.com';
  const uid = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  const host = createHostedApp({ root, origin, verify: async token => ({ userId: token, key:'fixture-no-real-key', studioOnly:false, expiresAt:Date.now()+600000 }), fetcher: async url => {
    if (String(url).endsWith('/v1/models')) return Response.json({data:Object.values(DEFAULTS).map(id=>({id}))});
    throw new Error('Paid calls prohibited');
  }});
  const request = (cookie: string, method = 'GET', body?: unknown) => ({method, headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},...(body ? {body:JSON.stringify(body)} : {})});
  try {
    const sign = async (id: string) => { const r = await host.app.request('/api/dispike/session', {method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({credential:id})}); assert.equal(r.status,200); return r.headers.get('set-cookie')!.split(';')[0]; };
    const a = await sign(uid); const b = await sign(other);
    await host.app.request('/api/projects', request(a, 'POST', {name:'initialize'}));
    const store = new ProjectStore(path.join(root,uid,'projects'));
    const {project,canvas} = await store.createProject({name:'Imported fixture',initialNodes:[{id:'n-1',type:'image',position:{x:0,y:0},data:{nodeType:'image',label:'upstream preview',status:'completed',providerId:'dispike',model:DEFAULTS.image,outputAssets:[{id:'a-1',kind:'image',name:'fixture.png',createdAt:'2026-12-20T00:00:00.000Z',relativePath:'remote/a.png',url:'https://r.open-design.ai/files/fixture'}]}}]});
    const route=`/api/projects/${project.id}/canvases/${canvas.id}`;
    const saved=await host.app.request(route,request(a,'PUT',{nodes:canvas.nodes,edges:canvas.edges,name:'Edited title'}));
    assert.equal(saved.status,200,await saved.clone().text());
    const changed=structuredClone(canvas.nodes);changed[0].data.outputAssets![0].url='https://evil.example/a.png';
    assert.equal((await host.app.request(route,request(a,'PUT',{nodes:changed,edges:canvas.edges}))).status,400);
    assert.notEqual((await host.app.request(route,request(b,'PUT',{nodes:canvas.nodes,edges:canvas.edges}))).status,200);
    assert.equal((await store.getCanvas(project.id,canvas.id)).name,'Edited title');
  } finally { await host.close(); await rm(root,{recursive:true,force:true}); }
});
