import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import fs, { mkdtemp, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import JSZip from 'jszip';
import { VALID_MP4_BUFFER } from './fixtures/media.ts';
import { exportProjectZip, importCanvasFromZip, importProjectZip } from '../server/projects/archive.ts';
import { createServer } from './fixtures/server.ts';
import type { AssetRef, CanvasNode, ProjectMetadata } from '../shared/types.ts';

async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opentv-import-'));
  const server = await createServer({
    projectsDir: path.join(root, 'projects'),
    configPath: path.join(root, 'config.json'),
    templatesPath: path.join(root, 'templates.json'),
    enableWatcher: false,
    tracking: { spmA: null },
  });
  t.after(async () => {
    await server.close();
    await rm(root, { recursive: true, force: true });
  });

  async function exportZip(id: string) {
    const response = await server.app.request(`/api/projects/${id}/export?wait=1`);
    assert.equal(response.status, 200);
    return response.arrayBuffer();
  }

  async function importZip(body: ArrayBuffer): Promise<ProjectMetadata> {
    const response = await server.app.request('/api/projects/import?wait=1', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body });
    assert.equal(response.status, 201);
    const { project, canvas } = await response.json();
    assert.equal(canvas.projectId, project.id);
    return project;
  }

  return { server, app: server.app, store: server.store, external: path.join(root, 'external'), exportZip, importZip };
}

test('importing an older export keeps the edited linked project visible and independently accessible', async (t) => {
  const { store, external, exportZip, importZip } = await fixture(t);
  const { project } = await store.linkFolder(external, { name: 'External original' });
  const archive = await exportZip(project.id);
  await store.updateProject(project.id, { name: 'External edited' });

  const copy = await importZip(archive);
  const projects = await store.listProjects();
  assert.deepEqual(projects.map(p => p.name).sort(), ['External edited', 'External original']);
  assert.notEqual(copy.id, project.id);
  assert.match(copy.id, /^proj-[a-f0-9]{8}$/);
  const original = await store.getProject(project.id);
  assert.equal(original.rootDir, external);
  assert.equal(original.name, 'External edited');
  const imported = await store.getProject(copy.id);
  assert.equal(imported.rootDir, path.join(store.projectsRoot, copy.id));
  assert.equal(imported.name, 'External original');
  assert.equal(imported.linkedExternal, false);
});

test('a temporarily unavailable linked folder still reserves its ID on import', async (t) => {
  const { store, external, exportZip, importZip } = await fixture(t);
  const { project } = await store.linkFolder(external);
  const archive = await exportZip(project.id);
  await rename(external, external + '-offline');

  const copy = await importZip(archive);
  assert.notEqual(copy.id, project.id);
  await rename(external + '-offline', external);
  assert.equal(await store.resolveProjectRoot(project.id), external);
});

test('repeated imports of a managed project each get a distinct ID', async (t) => {
  const { store, exportZip, importZip } = await fixture(t);
  const { project } = await store.createProject({ name: 'Managed' });
  const archive = await exportZip(project.id);
  const first = await importZip(archive);
  const second = await importZip(archive);
  assert.equal(new Set([project.id, first.id, second.id]).size, 3);
  assert.equal((await store.listProjects()).length, 3);
});

test('only one concurrent import can claim an available archive ID', async (t) => {
  const { store, exportZip, importZip } = await fixture(t);
  const { project } = await store.createProject({ name: 'Free ID' });
  const archive = await exportZip(project.id);
  await store.deleteProject(project.id);

  const copies = await Promise.all([importZip(archive), importZip(archive)]);
  assert.equal(copies.filter(copy => copy.id === project.id).length, 1);
  assert.equal((await store.listProjects()).length, 2);
});

async function mediaFixture(t: TestContext) {
  const env = await fixture(t);
  const { store } = env;
  const { project, canvas } = await store.createProject({ name: 'Bundle' });
  const nodes: CanvasNode[] = [];
  for (const [i, filename] of ['one.mp4', 'two.mp4', 'image.png', 'audio.wav'].entries()) {
    const asset = await store.saveAssetBuffer(project.id, { filename, buffer: Buffer.from(filename) });
    const type = i < 2 ? 'video' : i === 2 ? 'image' : 'audio';
    nodes.push({
      id: 'node-' + i, type, position: { x: 0, y: 400 * i },
      data: { label: filename, nodeType: type, status: 'completed', outputAssets: [asset] },
    });
  }
  const first = nodes[0].data.outputAssets![0];
  nodes[0].data.takeHistory = [{ id: 'first', createdAt: first.createdAt, prompt: '', outputAssets: [first] }];
  await store.updateCanvas(project.id, canvas.id, { nodes });
  const missing = {
    canvasId: canvas.id, canvasName: canvas.name, nodeId: nodes[0].id,
    nodeLabel: nodes[0].data.label, relativePath: first.relativePath,
  };
  return { ...env, project, canvas, nodes, first, missing };
}

test('OPEND-7230: synchronous and polled exports reject a missing video before download, then allow retry', async t => {
  const { app, store, project, first, missing, exportZip } = await mediaFixture(t);
  await store.createCanvas(project.id, { name: 'Other' }); // The broken reference is on the inactive canvas.
  const file = path.join(project.rootDir, first.relativePath);
  await rename(file, file + '.offline');
  const url = '/api/projects/' + project.id + '/export';
  const sync = await app.request(url + '?wait=1');
  assert.equal(sync.status, 409);
  const body = await sync.json();
  assert.equal(body.code, 'missing_archive_assets');
  assert.deepEqual(body.missingAssets, [missing]);
  const submitted = await app.request(url, { method: 'POST' });
  assert.equal(submitted.status, 202);
  const { jobId } = await submitted.json();
  const jobUrl = '/api/jobs/' + jobId;
  const deadline = AbortSignal.timeout(5000);
  for (;;) {
    const snapshot = await (await app.request(jobUrl + '?projectId=' + project.id)).json();
    if (!['queued', 'running'].includes(snapshot.job.status)) {
      assert.equal(snapshot.job.status, 'error');
      assert.deepEqual(snapshot.result, { status: 409, code: body.code, missingAssets: [missing] });
      break;
    }
    await delay(10, undefined, { signal: deadline });
  }
  assert.equal((await app.request(jobUrl + '/download?projectId=' + project.id)).status, 404);
  await rename(file + '.offline', file);
  const zip = await JSZip.loadAsync(await exportZip(project.id));
  assert.equal(await zip.file('bundle/' + first.relativePath)?.async('string'), 'one.mp4');
});

test('OPEND-7230: importing an incomplete bundle keeps references recoverable and only downgrades damaged outputs', async t => {
  const { app, store, project, first, missing, exportZip } = await mediaFixture(t);
  const zip = await JSZip.loadAsync(await exportZip(project.id));
  zip.remove('bundle/' + first.relativePath);
  const res = await app.request('/api/projects/import?wait=1', {
    method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: await zip.generateAsync({ type: 'arraybuffer' }),
  });
  assert.equal(res.status, 201);
  const imported = await res.json();
  assert.deepEqual(imported.missingAssets, [missing]);
  const id = imported.project.id;
  const { nodes } = await store.getCanvas(id);
  assert.deepEqual(nodes.map(n => n.data.status), ['idle', 'completed', 'completed', 'completed']);
  assert.equal(nodes[0].data.outputAssets?.[0].relativePath, first.relativePath);
  assert.equal(nodes[0].data.takeHistory?.[0].outputAssets?.[0].id, first.id);
  const video = await app.request('/api/projects/' + id + '/assets/file?path=' + nodes[1].data.outputAssets![0].relativePath);
  assert.equal(await video.text(), 'two.mp4');
  assert.equal(await store.recoverAsset(id, first.relativePath, first.id, new Blob(['one.mp4']).stream()), 'ready');
  const restored = await app.request('/api/projects/import?wait=1', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: await exportZip(id) });
  assert.equal(restored.status, 201);
  assert.equal((await restored.json()).missingAssets, undefined);
});

test('OPEND-7230: check local inputs, history and editing paths without treating linked or external assets as local', async t => {
  const { app, store, project, canvas, nodes, first, exportZip } = await mediaFixture(t);
  const absent: AssetRef = { ...first, url: undefined, relativePath: 'assets/videos/missing.mp4' };
  nodes[0].data.inputAssets = [
    { ...absent, sourceProjectId: 'other' }, { ...absent, url: 'https://example.com/video.mp4' },
  ];
  await store.updateCanvas(project.id, canvas.id, { nodes });
  await exportZip(project.id);
  nodes[0].data.inputAssets.push(absent);
  nodes[1].data.takeHistory = [{ id: 'old', createdAt: first.createdAt, prompt: '', outputAssets: [absent] }];
  nodes.push({
    id: 'edit', type: 'editor', position: { x: 600, y: 0 },
    data: { label: 'Edit', nodeType: 'editor', status: 'completed', editorTimeline: {
      aspectRatio: '16:9', fps: 30, resolution: '720p', subtitles: [],
      clips: [{ id: 'clip', label: 'Clip', track: 'video', assetPath: absent.relativePath, kind: 'video', startSec: 0, durationSec: 1 }],
    } },
  });
  await store.updateCanvas(project.id, canvas.id, { nodes });
  const res = await app.request('/api/projects/' + project.id + '/export?wait=1');
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(body.missingAssets.map((a: { nodeId: string }) => a.nodeId), ['node-0', 'node-1', 'edit']);
});

test('multipart and streamed desktop imports preserve the original media and optional name', async t => {
  const { uploadBundle } = await import('../desktop/src/import-bundle.ts');
  const { writeFile, readFile } = await import('node:fs/promises');
  const { store, app, exportZip, external, server } = await fixture(t);
  const { project } = await store.createProject({ name: 'Stream' });
  const asset = await store.saveAssetBuffer(project.id, { filename: 'big.txt', buffer: Buffer.alloc(2 ** 20, 17) });
  const bytes = await exportZip(project.id);
  const body = new FormData();
  body.append('file', new Blob([bytes]), 'project.zip');
  body.append('name', 'Multipart');
  const response = await app.request('/api/projects/import?wait=1', { method: 'POST', body });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).project.name, 'Multipart');
  const file = external + '.zip';
  await writeFile(file, Buffer.from(bytes));
  const { url } = await server.listen(0);
  const imported = await uploadBundle(url, file) as { project: ProjectMetadata };
  const root = await store.resolveProjectRoot(imported.project.id);
  assert.deepEqual(await readFile(path.join(root, asset.relativePath)), Buffer.alloc(2 ** 20, 17));
});

test('stream and multipart byte limits include bodies without a Content-Length', async () => {
  const { receiveArchive, ArchiveTooLarge } = await import('../server/projects/archive-upload.ts');
  const form = new FormData();
  form.append('file', new Blob(['12345']), 'too-big.zip');
  for (const body of [form, new Blob(['12345']).stream()]) {
    const request = new Request('http://localhost/', { method: 'POST', body, duplex: 'half' } as RequestInit);
    await assert.rejects(receiveArchive(request, 4), ArchiveTooLarge);
  }
});

test('canvas imports support volumes without hard links and never replace a racing writer', async t => {
  const { store, external } = await fixture(t);
  const { project, canvas } = await store.linkFolder(external);
  const dir = path.join(external, 'assets', 'images');
  let failure = 'ENOTSUP';
  let competitor = false;
  const mock = t.mock.method(fs, 'link', async (_source: string, target: string) => {
    if (competitor) await fs.writeFile(target, 'other writer', { flag: 'wx' });
    throw Object.assign(new Error(failure), { code: failure });
  });
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  const add = async (name: string) => {
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(project));
    zip.file(project.canvases[0].file, JSON.stringify(canvas));
    zip.file('assets/images/' + name, 'imported');
    await importCanvasFromZip(store, project.id, await zip.generateAsync({ type: 'nodebuffer' }));
    return fs.readFile(path.join(dir, name), 'utf8');
  };
  for (failure of ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EPERM', 'EMLINK']) {
    assert.equal(await add(failure + '.png'), 'imported');
  }
  competitor = true;
  for (failure of ['EEXIST', 'EPERM']) {
    assert.equal(await add('race-' + failure + '.png'), 'other writer');
  }
  competitor = false;
  failure = 'EIO';
  await assert.rejects(add('broken.png'), { code: 'EIO' });
  assert.equal((await fs.readdir(dir)).some(name => name.includes('.tmp-') || name === 'broken.png'), false);
});

test('OPEND-7525: project and canvas bundles cannot seed the template media cache', async t => {
  const { store, importZip } = await fixture(t);
  const { project, canvas } = await store.createProject({ name: 'Template' });
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(project));
  zip.file(project.canvases[0].file, JSON.stringify(canvas));
  const name = 'assets/.template-media/' + 'a'.repeat(64) + '.mp4';
  zip.file(name, VALID_MP4_BUFFER);
  const imported = await importZip(await zip.generateAsync({ type: 'arraybuffer' }));
  await importCanvasFromZip(store, project.id, await zip.generateAsync({ type: 'nodebuffer' }));
  for (const id of [project.id, imported.id]) {
    await assert.rejects(fs.stat(path.join(await store.resolveProjectRoot(id), name)), { code: 'ENOENT' });
  }
});

test('hand-packed Windows bundles skip Explorer metadata while rejecting unknown files', async t => {
  const { store, importZip } = await fixture(t);
  const { project, canvas } = await store.createProject({ name: 'Windows' });
  const zip = new JSZip();
  zip.file('bundle/project.json', JSON.stringify(project));
  zip.file('bundle/' + project.canvases[0].file, JSON.stringify(canvas));
  zip.file('bundle/THUMBS.DB', 'cache');
  zip.file('bundle/Desktop.ini', 'settings');
  zip.file('bundle/assets/images/Thumbs.db', 'cache');
  const imported = await importZip(await zip.generateAsync({ type: 'arraybuffer' }));
  const root = await store.resolveProjectRoot(imported.id);
  await assert.rejects(fs.stat(path.join(root, 'assets/images/Thumbs.db')), { code: 'ENOENT' });
  zip.file('bundle/unknown.bin', 'other');
  const { importProjectZip } = await import('../server/projects/archive.ts');
  await assert.rejects(importProjectZip(store, await zip.generateAsync({ type: 'nodebuffer' })), /Unsupported path/);
});


test('template imports allocate fresh project IDs across independent user stores', async t => {
  const a = await fixture(t);
  const b = await fixture(t);
  const { project } = await a.store.createProject({ name: 'Published template' });
  const { buffer } = await exportProjectZip(a.store, project.id);
  const first = await importProjectZip(a.store, buffer, { fromTemplate: true });
  const second = await importProjectZip(b.store, buffer, { fromTemplate: true });
  assert.notEqual(first.project.id, second.project.id);
  assert.notEqual(first.project.id, project.id);
  assert.equal(first.canvas.projectId, first.project.id);
  assert.equal(second.canvas.projectId, second.project.id);
});
