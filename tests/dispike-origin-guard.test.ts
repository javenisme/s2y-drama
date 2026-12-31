import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refuseDirect } from '../server/dispike/origin-guard.ts';

const RAILWAY = { RAILWAY_ENVIRONMENT_ID: 'x' };
const enforce = { ...RAILWAY, ORIGIN_GUARD: 'enforce' };
const check = (ip: string | undefined, env: Record<string, string> = enforce, now?: number) => refuseDirect(ip, undefined, 'h', '/p', env, now);

test('refuses only public addresses outside Cloudflare', () => {
  for (const ip of ['8.8.8.8', '2001:4860:4860::8888']) assert.equal(check(ip), true);
  for (const ip of ['172.64.10.10', '2606:4700::1', '10.0.0.4', '100.64.0.9', 'garbage', undefined]) assert.equal(check(ip), false);
  assert.equal(check('8.8.8.8', { ORIGIN_GUARD: 'enforce' }), false);
  assert.equal(check('8.8.8.8', RAILWAY), false);
  assert.equal(refuseDirect('8.8.8.8', 'Bearer x', 'h', '/p', enforce), false);
  assert.equal(check('8.8.8.8', { ...RAILWAY, ORIGIN_GUARD: 'off' }), false);
});
