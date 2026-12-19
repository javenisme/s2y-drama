import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankStory } from '../shared/interactive-templates.ts';
import { createTestViteModuleLoader } from './helpers/vite-loader.ts';

for (const outcome of ['completed', 'waiting'] as const) test('hosted interactive dispatch uses one quote and one canvas job: ' + outcome, async t => {
  const vite = await createTestViteModuleLoader(t);
  const { interactiveApi } = await vite.ssrLoadModule('/src/api/interactive.ts');
  const { withChargeQuote } = await vite.ssrLoadModule('/src/dispike/chargeDispatch.ts');
  const story = createBlankStory({ projectId: 'proj-test', storyId: 'story-test' });
  if (outcome === 'waiting') story.nodes.push({ ...story.nodes[0], id: 'scene-2', code: '02' });
  const calls: Array<{ path: string; body: any }> = [];
  const canvas = { id: 'canvas-test', projectId: 'proj-test', revision: 'version-one', nodes: [
    { id: 'image-node', type: 'image', data: { status: 'completed', lastCostUsd: 0.25, outputAssets: [
      { kind: 'image', relativePath: 'assets/images/example.png' },
    ] } },
  ] };
  const raw: typeof fetch = async (input, init) => {
    const path = new URL(String(input), 'http://unit.test').pathname;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ path, body });
    if (path === '/api/account/status') return Response.json({ account: { signedIn: true, connectorInstalled: false, accountScope: 'test-account' } });
    if (path === '/api/projects/proj-test/interactive/story-test') return Response.json({ story, validation: {} });
    if (path.endsWith('/prepare-generation')) return Response.json({ story, validation: {}, canvas, canvasId: canvas.id,
      canvasNodeId: 'image-node', modelId: 'test-image', usedParentLastFrame: false });
    if (path === '/api/dispike/quote') return Response.json({ token: 'single-use-quote' });
    if (path.endsWith('/run')) {
      assert.equal(new Headers(init?.headers).get('x-dispike-confirmation'), 'single-use-quote');
      assert.equal(new Headers(init?.headers).get('X-OpenTV-Account-Scope'), 'test-account');
      assert.equal(body.expectedRevision, 'version-one');
      return Response.json({ jobId: 'job-one', job: { id: 'job-one', projectId: 'proj-test', status: 'running' } });
    }
    if (path === '/api/jobs/job-one') return Response.json({ job: { id: 'job-one', projectId: 'proj-test', status: outcome }, result: { canvas } });
    if (path.endsWith('/canvas-sync')) {
      assert.equal(body.expectedCanvasId, 'canvas-test');
      assert.equal(body.expectedCanvasNodeId, 'image-node');
      return Response.json({ story, validation: {}, synced: true, report: {}, canvasId: 'canvas-test', canvasNodeId: 'image-node' });
    }
    throw new Error('Unexpected network path: ' + path);
  };
  t.mock.method(globalThis, 'fetch', withChargeQuote(raw, 'http://unit.test'));
  if (outcome === 'completed') {
    const result = await interactiveApi.generateNodeMedia('proj-test', 'story-test', { target: 'image', nodeId: story.startNodeId });
    assert.equal(result.assetPath, 'assets/images/example.png');
    assert.equal(calls.filter(call => call.path.endsWith('/canvas-sync')).length, 1);
  } else {
    const result = await interactiveApi.batchGenerateMedia('proj-test', 'story-test', { target: 'image', onlyMissing: false,
      nodeIds: story.nodes.map(node => node.id) });
    assert.equal(result.failedNodes.length, 1);
    assert.equal(result.generatedNodeIds.length, 0);
    assert.equal(calls.filter(call => call.path.endsWith('/canvas-sync')).length, 0);
    const prepare = calls.find(call => call.path.endsWith('/prepare-generation'))!;
    assert.equal(Object.hasOwn(prepare.body, 'nodeIds'), false);
    assert.equal(Object.hasOwn(prepare.body, 'onlyMissing'), false);
  }
  assert.equal(calls.filter(call => call.path === '/api/dispike/quote').length, 1);
  assert.equal(calls.filter(call => call.path.endsWith('/run')).length, 1);
  assert.equal(calls.some(call => /generate-(?:node|batch)$/.test(call.path)), false);
});
