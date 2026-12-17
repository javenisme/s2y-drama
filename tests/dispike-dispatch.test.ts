import test from 'node:test';
import assert from 'node:assert/strict';
import { withChargeQuote } from '../web/src/dispike/chargeDispatch.ts';
const origin = 'https://drama.dispike.com';
test('Generate obtains its token without browser modal APIs and preserves the payload', async () => {
  const calls: Array<{ url: string; body: unknown; token: string | null }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null, token: new Headers(init?.headers).get('x-dispike-confirmation') });
    return calls.length === 1 ? Response.json({ token: 'one-use-fixture' }) : Response.json({ jobId: 'job' });
  };
  const body = { nodeIds: ['text1'], idempotencyKey: 'stable-key' };
  assert.equal((await withChargeQuote(fetcher, origin)('/api/projects/p/canvases/c/run', { method: 'POST', body: JSON.stringify(body) })).status, 200);
  assert.equal(calls.length, 2); assert.deepEqual(calls[0].body, { path: '/api/projects/p/canvases/c/run', body });
  assert.equal(calls[1].token, 'one-use-fixture'); assert.deepEqual(calls[1].body, body);
});
test('refused quotes and missing tokens never dispatch a model', async () => {
  for (const result of [new Response('', { status: 402 }), Response.json({ count: 1 })]) {
    let calls = 0; const fetcher: typeof fetch = async () => { calls++; return result; };
    assert.ok((await withChargeQuote(fetcher, origin)('/api/dispike/director', { method: 'POST', body: '{}' })).status >= 400);
    assert.equal(calls, 1);
  }
});
test('Request bodies and headers survive; settings and external calls bypass the quote wrapper', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async (input, init) => {
    calls++;
    if (String(input).endsWith('/api/dispike/quote')) return Response.json({ token: 'fixture' });
    if (input instanceof Request) {
      assert.deepEqual(await input.json(), { prompt: 'fixture' });
      assert.equal(new Headers(init?.headers).get('X-Test'), 'preserved');
      assert.equal(new Headers(init?.headers).get('x-dispike-confirmation'), 'fixture');
    }
    return Response.json({ ok: true });
  };
  const wrapped = withChargeQuote(fetcher, origin);
  await wrapped(new Request(origin + '/api/projects/p/prompt/translate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test': 'preserved' }, body: JSON.stringify({ prompt: 'fixture' }) }));
  assert.equal(calls, 2);
  await wrapped('/api/settings', { method: 'PATCH', body: '{}' });
  await wrapped('https://other.example/run', { method: 'POST', body: '{}' }); assert.equal(calls, 4);
});
