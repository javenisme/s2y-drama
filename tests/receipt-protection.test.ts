import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ProjectMetadata, VideoOrder } from '../shared/types.ts';
import { ExecutionReceipt } from '../server/workflows/execution-guard.ts';
import { clearFailedVideoReceipt } from '../server/workflows/receipt-protection.ts';

test('a failed batch item cannot release a sibling order shared receipt', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'drama-receipt-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  const receipt = new ExecutionReceipt(rootDir, 'canvas', 'node');
  await receipt.claim('job-batch');
  const failed = { id: 'second', jobId: 'job-batch', canvasId: 'canvas', nodeId: 'node', status: 'failed' } as VideoOrder;
  const saved = { ...failed, id: 'first', status: 'saved' } as VideoOrder;
  const project = { rootDir, videoOrders: [saved, failed] } as ProjectMetadata;
  await clearFailedVideoReceipt(project, failed);
  assert.equal(await receipt.pendingJob(), 'job-batch');
  await assert.rejects(receipt.check(), /result is unknown/);
  project.videoOrders = [failed];
  await clearFailedVideoReceipt(project, failed);
  assert.equal(await receipt.pendingJob(), undefined);
});
