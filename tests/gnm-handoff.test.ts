import test from 'node:test';
import assert from 'node:assert/strict';
import { GnmHandoffs } from '../server/gnm/handoff.ts';
import { parseGnmPerformance, GNM_OPENXR_NAMES, decodeGnmOpenXR } from '../shared/gnm-head.ts';

test('private handoffs are single use, account-bound, bounded, expiring and revocable', () => {
  const handoffs = new GnmHandoffs();
  const png = new Uint8Array(64); png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const token = handoffs.mint('account-a', png);
  assert.equal(handoffs.redeem(token, 'account-b'), undefined);
  assert.deepEqual(handoffs.redeem(token, 'account-a'), png);
  assert.equal(handoffs.redeem(token, 'account-a'), undefined);
  assert.throws(() => handoffs.mint('account-a', new Uint8Array(64)));
  const revoked = handoffs.mint('account-a', png);
  handoffs.revoke('account-a'); assert.equal(handoffs.redeem(revoked, 'account-a'), undefined);
  const clock = Date.now;
  const expires = handoffs.mint('account-a', png);
  try { Date.now = () => clock() + 300_001; assert.equal(handoffs.redeem(expires, 'account-a'), undefined); }
  finally { Date.now = clock; }
  for (let i = 0; i < 16; i++) handoffs.mint('account-a', png);
  assert.throws(() => handoffs.mint('account-a', png), /capacity/);
});

test('performance imports preserve channel order and reject invalid timing, amplitudes and oversize clips', () => {
  const frame = { time: 0, weights: Array(68).fill(0) };
  assert.equal(parseGnmPerformance({ version: 1, names: GNM_OPENXR_NAMES, frames: [frame] }).frames.length, 1);
  for (const value of [
    { version: 2, frames: [frame] }, { version: 1, frames: [] },
    { version: 1, frames: [{ ...frame, time: 1 }] },
    { version: 1, frames: [frame, frame] },
    { version: 1, frames: [frame, { ...frame, time: 61 }] },
    { version: 1, names: [...GNM_OPENXR_NAMES].reverse(), frames: [frame] },
    { version: 1, frames: [{ ...frame, weights: [NaN, ...frame.weights.slice(1)] }] },
    { version: 1, frames: [{ ...frame, weights: [1.01, ...frame.weights.slice(1)] }] },
    { version: 1, frames: Array(1801).fill(frame) },
  ]) assert.throws(() => parseGnmPerformance(value));
  assert.throws(() => decodeGnmOpenXR(new ArrayBuffer(4)));
});

test('hosted custom character endpoints enforce account, consent, upload limit and CORS redemption', async () => {
  const { createHostedApp } = await import('../server/dispike/hosted.ts');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const os = await import('node:os'); const path = await import('node:path');
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-hosted-'));
  const origin = 'http://127.0.0.1:18764';
  const previous = process.env.GNM_PYTHON;
  process.env.GNM_PYTHON = '/configured-but-not-used';
  const host = createHostedApp({ root, origin, verify: async token => ({ userId: token === 'other' ? 'other-account' : 'own-account', key: 'sk-fixture-not-real', studioOnly: false, expiresAt: Date.now() + 600_000 }), fetcher: async () => { throw new Error('No paid calls'); } });
  const sign = async (token: string) => {
    const response = await host.app.request('/api/dispike/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: token }) });
    return response.headers.get('set-cookie')!.split(';')[0];
  };
  try {
    const own = await sign('own'); const other = await sign('other');
    const headers = { Cookie: own, Origin: origin, 'Content-Type': 'application/json' };
    const { project } = await (await host.app.request('/api/projects', { method: 'POST', headers, body: JSON.stringify({ name: 'Hosted character access' }) })).json();
    const route = `/api/projects/${project.id}/gnm/characters`;
    assert.equal((await host.app.request(route, { headers: { Cookie: own } })).status, 200);
    assert.equal((await host.app.request(route, { headers: { Cookie: other } })).status, 404);
    const form = new FormData(); form.append('file', new File([new Uint8Array(64)], 'photo.png', { type: 'image/png' }));
    assert.equal((await host.app.request(route, { method: 'POST', headers: { Cookie: own, Origin: origin }, body: form })).status, 400);
    const oversize = new FormData(); oversize.append('file', new File([new Uint8Array(9 * 1024 * 1024)], 'photo.png', { type: 'image/png' })); oversize.append('consent', 'true');
    assert.equal((await host.app.request(route, { method: 'POST', headers: { Cookie: own, Origin: origin }, body: oversize })).status, 413);
    const png = new Uint8Array(64); png.set([137, 80, 78, 71, 13, 10, 26, 10]);
    const transfer = new FormData(); transfer.append('file', new File([png], 'reference.png', { type: 'image/png' }));
    const mint = await host.app.request(`/api/projects/${project.id}/gnm/handoff`, { method: 'POST', headers: { Cookie: own, Origin: origin }, body: transfer });
    assert.equal(mint.status, 200);
    const { token } = await mint.json();
    const redeem = `/api/dispike/gnm/handoff/${token}?userId=own-account`;
    assert.equal((await host.app.request(redeem, { headers: { Cookie: own, Origin: 'https://untrusted.invalid' } })).status, 404);
    assert.equal((await host.app.request(redeem.replace('own-account', 'other-account'), { headers: { Cookie: own, Origin: 'https://studio.dispike.com' } })).status, 403);
    const response = await host.app.request(redeem, { headers: { Cookie: own, Origin: 'https://studio.dispike.com' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://studio.dispike.com');
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    assert.equal((await host.app.request(redeem, { headers: { Cookie: own, Origin: 'https://studio.dispike.com' } })).status, 404);
  } finally {
    await host.close(); await rm(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.GNM_PYTHON; else process.env.GNM_PYTHON = previous;
  }
});
