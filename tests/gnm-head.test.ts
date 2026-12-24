import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHostedApp } from '../server/dispike/hosted.ts';
import { decodeGnmHead, normalizeGnmHead, GNM_HEAD_PRESETS, GNM_VERTEX_COUNT } from '../shared/gnm-head.ts';

test('GNM palette has reproducible real mesh topology and distinct expressions/identities', async () => {
  const manifest = JSON.parse(await readFile(new URL('../web/public/gnm/manifest.json', import.meta.url), 'utf8'));
  const identities: string[] = [];
  for (const [preset, file] of Object.entries(GNM_HEAD_PRESETS)) {
    const bytes = await readFile(new URL(`../web/public/gnm/${file}`, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.presets[preset].sha256);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const data = decodeGnmHead(buffer);
    assert.equal(data.positions[0].length, GNM_VERTEX_COUNT * 3);
    for (const expression of data.positions.slice(1)) {
      assert.ok(expression.some((v, i) => Math.abs(v - data.positions[0][i]) > 0.001));
    }
    identities.push(createHash('sha256').update(new Uint8Array(data.positions[0].buffer, 0, data.positions[0].byteLength)).digest('hex'));
    // All poses are meter-scale and point forward (+X) in Drama coordinates.
    assert.ok(Math.max(...data.positions[0]) < 0.5);
    const badPosition = buffer.slice(0);
    new Float32Array(badPosition)[0] = NaN;
    assert.throws(() => decodeGnmHead(badPosition), /coordinates/);
    const badTopology = buffer.slice(0);
    new Uint16Array(badTopology)[badTopology.byteLength / 2 - 1] = 65535;
    assert.throws(() => decodeGnmHead(badTopology), /topology/);
    assert.throws(() => decodeGnmHead(buffer.slice(1)), /size/);
  }
  assert.equal(new Set(identities).size, 3);
});

test('GNM saved parameters are bounded, versioned and survive serialization', () => {
  assert.equal(normalizeGnmHead({ version: 1, preset: '../../remote' }), undefined);
  assert.equal(normalizeGnmHead({ version: 2, preset: 'head-a' }), undefined);
  assert.equal(normalizeGnmHead({ version: 1, preset: '__proto__' }), undefined);
  const state = normalizeGnmHead({ version: 1, preset: 'head-b', expression: 'happy', intensity: 4 })!;
  assert.deepEqual(normalizeGnmHead(JSON.parse(JSON.stringify(state))), { ...state, intensity: 1 });
  assert.equal(normalizeGnmHead({ ...state, intensity: NaN })!.intensity, 1);
  assert.equal(normalizeGnmHead({ ...state, intensity: -1 })!.intensity, 0);
  assert.equal(normalizeGnmHead({ ...state, expression: 'unknown' })!.expression, 'neutral');
});

test('hosted project retains GNM actor configuration after runtime restart and isolates accounts', async () => {
  process.env.OPENTV_TELEMETRY = '0';
  process.env.DO_NOT_TRACK = '1';
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-save-'));
  const origin = 'http://127.0.0.1:18762';
  let calls = 0;
  const options = { root, origin,
    verify: async (credential: string) => ({ userId: credential === 'other' ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111', key: 'sk-fixture-not-real', studioOnly: false, expiresAt: Date.now() + 600_000 }),
    fetcher: async () => { calls++; throw new Error('No generation allowed'); },
  };
  let host = createHostedApp(options);
  const signIn = async (credential: string) => {
    const response = await host.app.request('/api/dispike/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
    assert.equal(response.status, 200);
    return { Cookie: response.headers.get('set-cookie')!.split(';')[0], Origin: origin, 'Content-Type': 'application/json' };
  };
  try {
    let headers = await signIn('fixture');
    const { project } = await (await host.app.request('/api/projects', { method: 'POST', headers, body: JSON.stringify({ name: 'GNM persistence' }) })).json();
    const head = { version: 1, preset: 'head-c', expression: 'wink', intensity: 0.42 };
    const route = `/api/projects/${project.id}/canvases/${project.activeCanvasId}`;
    const node = { id: 'stage', type: 'stage3d', position: { x: 0, y: 0 }, data: { nodeType: 'stage3d', label: 'GNM', status: 'idle', stage3d: { actors: [{ id: 'actor', label: 'Actor', color: '#22d3ee', position: [0, 0, 0], gnmHead: head }] } } };
    assert.equal((await host.app.request(route, { method: 'PUT', headers, body: JSON.stringify({ nodes: [node], edges: [] }) })).status, 200);
    await host.close();
    host = createHostedApp(options);
    headers = await signIn('fixture');
    const restored = await (await host.app.request(`/api/projects/${project.id}`, { headers })).json();
    assert.ok(JSON.stringify(restored).includes(JSON.stringify(head)), 'Saved head parameters survive reopening the runtime');
    const other = await signIn('other');
    assert.equal((await host.app.request(`/api/projects/${project.id}`, { headers: other })).status, 404);
    assert.equal(calls, 0);
  } finally {
    await host.close();
    await rm(root, { recursive: true, force: true });
  }
});
