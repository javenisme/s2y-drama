import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gnmPerformanceWeightsAt, parseGnmPerformance } from '../shared/gnm-head.ts';
import { ProjectStore } from '../server/projects/store.ts';
import { extractPerformance, fitCharacter, listCharacters } from '../server/gnm/characters.ts';
import { allowedHostedRoute, createHostedApp } from '../server/dispike/hosted.ts';

test('automatic performance route permits scoped POST only', () => {
  assert.equal(allowedHostedRoute('POST', '/api/projects/proj-a/gnm/performance'), true);
  assert.equal(allowedHostedRoute('GET', '/api/projects/proj-a/gnm/performance'), false);
  assert.equal(allowedHostedRoute('POST', '/api/projects/../gnm/performance'), false);
});

test('invalid video and missing project cannot create a result; cancelled work stays empty', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-video-reject-'));
  const previous = process.env.GNM_PYTHON; process.env.GNM_PYTHON = process.execPath;
  try {
    const store = new ProjectStore(root); const { project } = await store.createProject({ name: 'No source retention' });
    const controller = new AbortController();
    await assert.rejects(extractPerformance(store, project.id, new File(['x'.repeat(100)], 'playlist.mp4', { type: 'text/plain' }), controller.signal));
    const file = new File(['x'.repeat(100)], 'clip.mp4', { type: 'video/mp4' });
    await assert.rejects(extractPerformance(store, 'missing', file, controller.signal));
    controller.abort(); await assert.rejects(extractPerformance(store, project.id, file, controller.signal));
    await assert.rejects(extractPerformance(store, project.id, file, new AbortController().signal));
    assert.deepEqual(await listCharacters(store, project.id), []);
    assert.deepEqual(await readdir(path.join(store.projectsRoot, '.gnm-fitting')), []);
  } finally { if (previous === undefined) delete process.env.GNM_PYTHON; else process.env.GNM_PYTHON = previous; await rm(root, { recursive: true, force: true }); }
});

test('MP4 extraction requires fresh consent at the authenticated project boundary', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-video-http-'));
  const previous = process.env.GNM_PYTHON; process.env.GNM_PYTHON = process.execPath;
  const origin = 'http://127.0.0.1:18766';
  const host = createHostedApp({ root, origin, verify: async () => ({ userId: '11111111-1111-4111-8111-111111111111', key: 'sk-fixture-not-real', studioOnly: false, expiresAt: Date.now()+60_000 }) });
  try {
    const login = await host.app.request('/api/dispike/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: 'fixture' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const headers = { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' };
    const create = await host.app.request('/api/projects', { method: 'POST', headers, body: JSON.stringify({ name: 'Video consent' }) });
    const { project } = await create.json();
    const body = new FormData(); body.append('file', new File(['x'.repeat(100)], 'clip.mp4', { type: 'video/mp4' }));
    assert.equal((await host.app.request(`/api/projects/${project.id}/gnm/performance?wait=1`, { method: 'POST', headers: { Cookie: cookie, Origin: origin }, body })).status, 400);
    assert.equal((await host.app.request(`/api/projects/${project.id}/gnm/performance`, { method: 'POST', headers: { Origin: origin }, body })).status, 401);
  } finally { await host.close(); if (previous === undefined) delete process.env.GNM_PYTHON; else process.env.GNM_PYTHON = previous; await rm(root, { recursive: true, force: true }); }
});

test('real synthetic video produces varying OpenXR frames and deletes all source material', { skip: !process.env.GNM_TEST_VIDEO }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-video-real-'));
  try {
    const store = new ProjectStore(root); const { project } = await store.createProject({ name: 'Real video' });
    const file = new File([await readFile(process.env.GNM_TEST_VIDEO!)], 'clip.mp4', { type: 'video/mp4' });
    const clip = await extractPerformance(store, project.id, file, new AbortController().signal);
    assert.equal(clip.frames.length, 10); assert.equal(clip.frames[0].time, 0); assert.equal(clip.frames.at(-1)!.time, 4.5);
    assert.ok(clip.frames.every(f => f.weights.length === 68));
    assert.ok(clip.frames.some(f => JSON.stringify(f.weights) !== JSON.stringify(clip.frames[0].weights)));
    assert.deepEqual(await readdir(path.join(store.projectsRoot, '.gnm-fitting')), []);
    assert.deepEqual(await listCharacters(store, project.id), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('preview interpolates sampled weights without changing captured values', () => {
  const clip = parseGnmPerformance({ version: 1, frames: [{ time: 0, weights: Array(68).fill(0) }, { time: 0.5, weights: Array(68).fill(1) }] });
  assert.deepEqual(gnmPerformanceWeightsAt(clip, 0.25), Array(68).fill(0.5));
  assert.deepEqual(gnmPerformanceWeightsAt(clip, -1), Array(68).fill(0));
  assert.deepEqual(gnmPerformanceWeightsAt(clip, 9), Array(68).fill(1));
  assert.deepEqual(clip.frames[0].weights, Array(68).fill(0));
});

test('video cancellation releases the shared photo/video slot and removes the source', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-video-cancel-'));
  const previous = process.env.GNM_PYTHON;
  try {
    const worker = path.join(root, 'worker'); await writeFile(worker, '#!/bin/sh\nexec sleep 30\n', { mode: 0o700 });
    process.env.GNM_PYTHON = worker;
    const store = new ProjectStore(root); const { project } = await store.createProject({ name: 'Cancel video' });
    const video = new File([new Uint8Array(64)], 'clip.mp4', { type: 'video/mp4' });
    const controller = new AbortController(); const started = Date.now();
    const first = extractPerformance(store, project.id, video, controller.signal); const rejected = assert.rejects(first);
    await new Promise(resolve => setTimeout(resolve, 60));
    await assert.rejects(extractPerformance(store, project.id, video, new AbortController().signal), /busy/);
    await assert.rejects(fitCharacter(store, project.id, new File([new Uint8Array(64)], 'face.png', { type: 'image/png' }), '', new AbortController().signal), /busy/);
    controller.abort(); await rejected; assert.ok(Date.now()-started < 3000);
    assert.deepEqual(await readdir(path.join(store.projectsRoot, '.gnm-fitting')), []);
    assert.deepEqual(await listCharacters(store, project.id), []);
  } finally { if (previous === undefined) delete process.env.GNM_PYTHON; else process.env.GNM_PYTHON = previous; await rm(root, { recursive: true, force: true }); }
});

test('overlong real MP4 is rejected and removed before model inference', { skip: !process.env.GNM_TEST_LONG_VIDEO }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-video-duration-'));
  try {
    const store = new ProjectStore(root); const { project } = await store.createProject({ name: 'No silent truncation' });
    const file = new File([await readFile(process.env.GNM_TEST_LONG_VIDEO!)], 'long.mp4', { type: 'video/mp4' });
    await assert.rejects(extractPerformance(store, project.id, file, new AbortController().signal));
    assert.deepEqual(await readdir(path.join(store.projectsRoot, '.gnm-fitting')), []);
    assert.deepEqual(await listCharacters(store, project.id), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
