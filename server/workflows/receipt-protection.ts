import { ExecutionReceipt } from './execution-guard.ts';
import type { ProjectMetadata } from '../../shared/types.ts';
import type { VideoOrder } from '../../shared/types.ts';
export async function clearFailedVideoReceipt(project: ProjectMetadata, order: VideoOrder) {
  const jobId = order.jobId ?? order.id;
  if (project.videoOrders?.some(other => (other.jobId ?? other.id) === jobId && other.status !== 'failed')) return;
  await new ExecutionReceipt(project.rootDir, order.canvasId, order.nodeId).clearIfPending(jobId);
}
