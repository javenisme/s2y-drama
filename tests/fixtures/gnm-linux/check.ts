import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHostedApp } from '../../../server/dispike/hosted.ts';

const began = process.hrtime.bigint();
const origin = 'http://127.0.0.1:18765';
let providerCalls = 0;
const host = createHostedApp({ root: '/data/verification', origin,
  verify: async credential => ({ userId: credential === 'other' ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111', key: 'sk-local-fixture-not-real', studioOnly: false, expiresAt: Date.now() + 900_000 }),
  fetcher: async () => { providerCalls++; throw new Error('No provider requests permitted'); },
});
let stage = 'sign-in';
const sampledMemory = { intervalMs: 200, maxAnonBytes: 0, maxFileBytes: 0, maxCurrentBytes: 0 };
let sampling = false;
const sampleMemory = async () => {
  if (sampling) return;
  sampling = true;
  try {
    const stat = Object.fromEntries((await readFile('/sys/fs/cgroup/memory.stat', 'utf8')).trim().split('\n').map(line => { const [key, value] = line.split(/\s+/); return [key, Number(value)]; }));
    sampledMemory.maxAnonBytes = Math.max(sampledMemory.maxAnonBytes, stat.anon ?? 0);
    sampledMemory.maxFileBytes = Math.max(sampledMemory.maxFileBytes, stat.file ?? 0);
    sampledMemory.maxCurrentBytes = Math.max(sampledMemory.maxCurrentBytes, Number(await readFile('/sys/fs/cgroup/memory.current', 'utf8')));
  } finally { sampling = false; }
};
// Resource instrumentation during real work, not a CI completion polling loop.
const samplingTimer = setInterval(() => { void sampleMemory().catch(() => {}); }, 200); samplingTimer.unref();
const metrics = async () => {
  const text = async (file: string) => readFile(file, 'utf8').catch(() => null);
  return { elapsedSeconds: Number(process.hrtime.bigint() - began) / 1e9, memoryPeakBytes: Number(await text('/sys/fs/cgroup/memory.peak')) || null, memoryLimitBytes: Number(await text('/sys/fs/cgroup/memory.max')) || null, memoryEvents: await text('/sys/fs/cgroup/memory.events'), memoryStat: await text('/sys/fs/cgroup/memory.stat'), cpu: await text('/sys/fs/cgroup/cpu.stat'), sampledMemory: { ...sampledMemory }, platform: process.platform, arch: process.arch, uid: process.getuid?.(), offline: process.env.GNM_OFFLINE === '1', providerCalls };
};
try {
  const sign = async (credential: string) => {
    const response = await host.app.request('/api/dispike/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie')!.split(';')[0];
  };
  for (let iteration = 1; iteration <= 3; iteration++) {
  const own = await sign('own');
  const headers = { Cookie: own, Origin: origin, 'Content-Type': 'application/json' };
  const created = await host.app.request('/api/projects', { method: 'POST', headers, body: JSON.stringify({ name: 'Linux offline GNM check' }) });
  const { project } = await created.json(); assert.ok(project?.id);
  stage = 'fit';
  const form = new FormData(); form.append('file', new File([await readFile(new URL('./portrait.jpg', import.meta.url))], 'portrait.jpg', { type: 'image/jpeg' })); form.append('name', 'Synthetic character'); form.append('consent', 'true');
  const response = await host.app.request(`/api/projects/${project.id}/gnm/characters?wait=1`, { method: 'POST', headers: { Cookie: own, Origin: origin }, body: form });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  const character = body.character; assert.equal(character.capturedWeights.length, 68);
  assert.equal(character.sourceDeleted, true);
  stage = 'extract-video';
  const videoForm = new FormData();
  videoForm.append('file', new File([await readFile(new URL('./performance.mp4', import.meta.url))], 'performance.mp4', { type: 'video/mp4' })); videoForm.append('consent', 'true');
  const motionResponse = await host.app.request(`/api/projects/${project.id}/gnm/performance?wait=1`, { method: 'POST', headers: { Cookie: own, Origin: origin }, body: videoForm });
  const motionBody = await motionResponse.json(); assert.equal(motionResponse.status, 201, JSON.stringify(motionBody));
  const clip = motionBody.performance; assert.equal(clip.frames.length, 10);
  assert.ok(clip.frames.every((f: {weights: number[]}) => f.weights.length === 68 && f.weights.every(n => Number.isFinite(n) && n >= 0 && n <= 1)));
  assert.ok(clip.frames.some((f: {weights: number[]}) => JSON.stringify(f.weights) !== JSON.stringify(clip.frames[0].weights)));
  stage = 'read-assets';
  const mesh = await host.app.request(`/api/projects/${project.id}/gnm/characters/${character.id}/mesh`, { headers });
  const performance = await host.app.request(`/api/projects/${project.id}/gnm/characters/${character.id}/openxr`, { headers });
  assert.equal(mesh.status, 200); assert.equal(performance.status, 200);
  const meshBytes = (await mesh.arrayBuffer()).byteLength; const performanceBytes = (await performance.arrayBuffer()).byteLength;
  assert.equal(meshBytes, 1067352); assert.equal(performanceBytes, 14541936);
  const other = await sign('other');
  assert.equal((await host.app.request(`/api/projects/${project.id}/gnm/characters/${character.id}/mesh`, { headers: { Cookie: other } })).status, 404);
  const dirs = await readdir('/data/verification/11111111-1111-4111-8111-111111111111/projects/.gnm-fitting'); assert.equal(dirs.length, 0);
  stage = 'delete';
  assert.equal((await host.app.request(`/api/projects/${project.id}/gnm/characters/${character.id}`, { method: 'DELETE', headers })).status, 200);
  assert.equal((await host.app.request(`/api/projects/${project.id}/gnm/characters/${character.id}/mesh`, { headers })).status, 404);
  assert.equal(providerCalls, 0);
  await sampleMemory();
  const events = await readFile('/sys/fs/cgroup/memory.events', 'utf8');
  assert.match(events, /^oom 0$/m); assert.match(events, /^oom_kill 0$/m);
  console.log(JSON.stringify({ ok: true, iteration, meshBytes, performanceBytes, extractedFrames: clip.frames.length, sourceCopiesRemaining: dirs.length, ...await metrics() }));
  }
} catch (error) {
  console.log(JSON.stringify({ ok: false, stage, error: error instanceof Error ? error.message : String(error), ...await metrics() }));
  process.exitCode = 1;
} finally { clearInterval(samplingTimer); await host.close(); }
