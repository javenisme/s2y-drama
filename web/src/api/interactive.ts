import { HOSTED } from '../dispike/environment';
import { api } from './client';
import { getStoryNodeProductionStage, getTopologicalStoryNodeOrder } from '@shared/interactive-engine';
import type { CanvasDocument } from '@shared/types';
import { buildAssetUrl } from '@shared/asset-urls';
import type {
  InteractiveExportOptions, InteractiveExportSummary, InteractiveStoryDocument, InteractiveStorySummary,
  InteractiveTemplateMeta, MediaSwapReport, SimulationRequest, SimulationResult, StoryAspectRatio,
  StoryBatchGenerateRequest, StoryBatchGenerateResult, StoryCanvasLinkRequest, StoryCanvasLinkResult,
  StoryCanvasSyncRequest, StoryCanvasSyncResult, StoryMediaSnapshot, StoryNodeGenerateRequest,
  StoryNodeGenerateResult, StoryVideoRenderResult, ValidationReport,
} from '@shared/interactive-types';
import { apiFetch, apiUrl } from './transport';

export type StoryMutationResponse = { story: InteractiveStoryDocument; validation: ValidationReport };
type StoryList = { stories: InteractiveStorySummary[] };
type ImportOptions = { canvasId?: string; title?: string; aspectRatio?: StoryAspectRatio };
type CreateOptions = {
  mode: 'template' | 'blank' | 'script';
  templateId?: string;
  title?: string;
  aspectRatio?: StoryAspectRatio;
  scriptText?: string;
  sourceCanvasId?: string;
};

export class InteractiveExportBlockedError extends Error {
  readonly validation: ValidationReport;

  constructor(validation: ValidationReport, message = 'Export blocked by story validation') {
    super(message);
    this.name = 'InteractiveExportBlockedError';
    this.validation = validation;
  }
}

export function storyMediaUrl(projectId: string, path?: string, url?: string) {
  return buildAssetUrl(projectId, { relativePath: path || '', url }, apiUrl());
}

function collection(projectId: string) {
  return `/projects/${encodeURIComponent(projectId)}/interactive`;
}

function item(projectId: string, storyId: string) {
  return `${collection(projectId)}/${encodeURIComponent(storyId)}`;
}

async function request(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  const response = await apiFetch(path, {
    method,
    signal,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.ok) return response;
  // fail-open: non-JSON error responses still surface the HTTP status below.
  const failure = await response.json().catch(() => null);
  const message = typeof failure?.error === 'string' ? failure.error
    : failure?.error?.message || failure?.message || `HTTP ${response.status}`;
  if (response.status === 422 && failure?.validation && path.endsWith('/export')) {
    throw new InteractiveExportBlockedError(failure.validation, message);
  }
  throw new Error(message);
}

async function json<Result>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<Result> {
  return (await request(path, method, body, signal)).json();
}

function exportSummary(header: string | null): InteractiveExportSummary | null {
  if (!header) return null;
  try {
    const text = header.startsWith('{') ? header : header.startsWith('%') ? decodeURIComponent(header)
      : new TextDecoder().decode(Uint8Array.from(atob(header), char => char.charCodeAt(0)));
    const summary = JSON.parse(text);
    return summary?.validation && Array.isArray(summary.validation.issues) ? summary : null;
  } catch {
    // fail-open: the optional summary header must not prevent downloading a valid export.
    return null;
  }
}

function attachmentName(header: string, fallback: string) {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  let name = /filename="?([^";]+)/i.exec(header)?.[1] || fallback;
  if (encoded) {
    try {
      name = decodeURIComponent(encoded);
    } catch {
      return fallback;
    }
  }
  return name.split(/[\\/]/).pop() || fallback;
}

export function renderInteractiveVideos(projectId: string, storyId: string, opts: {
  nodeIds?: string[]; force?: boolean;
} = {}): Promise<StoryVideoRenderResult> {
  return json(`${item(projectId, storyId)}/render-videos`, 'POST', opts);
}

export function importInteractiveManifest(projectId: string, input: {
  manifest: unknown; title?: string; previewDurationCapMs?: number;
}): Promise<StoryMutationResponse> {
  return json(`${collection(projectId)}/import-manifest`, 'POST', input);
}

export function generateNodeMedia(
  projectId: string,
  storyId: string,
  req: StoryNodeGenerateRequest,
  signal?: AbortSignal,
): Promise<StoryNodeGenerateResult> {
  if (HOSTED) return generateHostedNode(projectId, storyId, req, signal);
  return json(`${item(projectId, storyId)}/generate-node`, 'POST', req, signal);
}

export function batchGenerateMedia(
  projectId: string,
  storyId: string,
  req: StoryBatchGenerateRequest,
  signal?: AbortSignal,
): Promise<StoryBatchGenerateResult> {
  if (HOSTED) return generateHostedBatch(projectId, storyId, req, signal);
  return json(`${item(projectId, storyId)}/generate-batch`, 'POST', req, signal);
}

export function linkNodeToCanvas(projectId: string, storyId: string, req: StoryCanvasLinkRequest): Promise<StoryCanvasLinkResult> {
  return json(`${item(projectId, storyId)}/canvas-link`, 'POST', req);
}

export function syncNodeFromCanvas(projectId: string, storyId: string, req: StoryCanvasSyncRequest): Promise<StoryCanvasSyncResult> {
  return json(`${item(projectId, storyId)}/canvas-sync`, 'POST', req);
}

export const interactiveApi = {
  generateNodeMedia,
  batchGenerateMedia,
  linkNodeToCanvas,
  syncNodeFromCanvas,
  renderInteractiveVideos,
  importInteractiveManifest,
  listTemplates: () => json<{ templates: InteractiveTemplateMeta[] }>('/interactive/templates'),
  listAllStories: () => json<StoryList>('/interactive/stories'),
  listProjectStories: (projectId: string) => json<StoryList>(collection(projectId)),
  createStory: (projectId: string, body: CreateOptions) => json<StoryMutationResponse>(collection(projectId), 'POST', body),
  importFromCanvas: (projectId: string, body: ImportOptions = {}) =>
    json<StoryMutationResponse & { importedNodes: number }>(`${collection(projectId)}/import-canvas`, 'POST', body),
  getStory: (projectId: string, storyId: string) => json<StoryMutationResponse>(item(projectId, storyId)),
  saveStory: (projectId: string, storyId: string, story: InteractiveStoryDocument) =>
    json<StoryMutationResponse>(item(projectId, storyId), 'PUT', { story }),
  deleteStory: (projectId: string, storyId: string) => json<{ ok: true }>(item(projectId, storyId), 'DELETE'),
  swapNodeMedia: (projectId: string, storyId: string, nodeId: string, media: StoryMediaSnapshot) =>
    json<StoryMutationResponse & { report: MediaSwapReport }>(`${item(projectId, storyId)}/swap-media`, 'POST', { nodeId, media }),
  revertNodeMedia: (projectId: string, storyId: string, nodeId: string) =>
    json<StoryMutationResponse & { reverted: boolean }>(`${item(projectId, storyId)}/revert-media`, 'POST', { nodeId }),
  fixNodeTiming: (projectId: string, storyId: string, nodeId: string) =>
    json<StoryMutationResponse & { fixedCount: number }>(`${item(projectId, storyId)}/fix-timing`, 'POST', { nodeId }),
  validateStory: (projectId: string, storyId: string, opts: { strictMedia?: boolean; maxStatesBudget?: number } = {}) =>
    json<{ validation: ValidationReport }>(`${item(projectId, storyId)}/validate`, 'POST', opts),
  simulateStory: (projectId: string, storyId: string, req: SimulationRequest = {}) =>
    json<{ simulation: SimulationResult }>(`${item(projectId, storyId)}/simulate`, 'POST', req),
  async exportStory(projectId: string, storyId: string, opts: InteractiveExportOptions) {
    const response = await request(`${item(projectId, storyId)}/export`, 'POST', opts);
    const summary = exportSummary(response.headers.get('X-Interactive-Export-Summary'));
    const filename = attachmentName(response.headers.get('Content-Disposition') || '', summary?.filename || `${storyId}.${opts.format}`);
    return { blob: await response.blob(), filename, summary };
  },
};


type PreparedGeneration = StoryCanvasLinkResult & { canvas: CanvasDocument; modelId: string; usedParentLastFrame: boolean; parentNodeId?: string };
async function generateHostedNode(projectId: string, storyId: string, req: StoryNodeGenerateRequest, signal?: AbortSignal): Promise<StoryNodeGenerateResult> {
  signal?.throwIfAborted();
  const account = await api.getAccountStatus();
  const prepared = await json<PreparedGeneration>(`${item(projectId, storyId)}/prepare-generation`, 'POST', req, signal);
  signal?.throwIfAborted();
  if (!prepared.canvas.revision) throw new Error('画布版本不可用，未提交生成。');
  const result = await api.runNode(projectId, prepared.canvasId, prepared.canvasNodeId, undefined,
    prepared.canvas.revision, account.accountScope ?? '', undefined, undefined, undefined, signal);
  const source = result.canvas?.nodes.find(node => node.id === prepared.canvasNodeId);
  const output = source?.data.outputAssets?.find(asset => asset.kind === req.target && asset.relativePath);
  if (!output || source?.data.status !== 'completed') throw new Error('生成结果尚未确认，请查看画布任务，不要重复提交。');
  const synced = await syncNodeFromCanvas(projectId, storyId, { nodeId: req.nodeId,
    expectedCanvasId: prepared.canvasId, expectedCanvasNodeId: prepared.canvasNodeId });
  if (!synced.synced || !synced.report) throw new Error('素材已保留在画布，请手动同步到互动故事。');
  return { story: synced.story, validation: synced.validation, nodeId: req.nodeId, target: req.target,
    assetPath: output.relativePath, modelId: prepared.modelId, providerId: 'dispike', estimatedCostUsd: source?.data.lastCostUsd ?? 0,
    usedParentLastFrame: prepared.usedParentLastFrame, parentNodeId: prepared.parentNodeId, report: synced.report };
}
async function generateHostedBatch(projectId: string, storyId: string, req: StoryBatchGenerateRequest, signal?: AbortSignal): Promise<StoryBatchGenerateResult> {
  let current = await json<StoryMutationResponse>(item(projectId, storyId));
  const selected = req.nodeIds && new Set(req.nodeIds);
  const { nodeIds: _nodeIds, onlyMissing: _onlyMissing, ...settings } = req;
  const ids = getTopologicalStoryNodeOrder(current.story).filter(id => !selected || selected.has(id));
  if (ids.length > 50) throw new Error('单批请选择不超过50个节点。');
  const generatedNodeIds: string[] = [], skippedNodeIds: string[] = [], failedNodes: Array<{nodeId: string; message: string}> = [];
  let totalEstimatedCostUsd = 0;
  for (const nodeId of ids) {
    signal?.throwIfAborted();
    const node = current.story.nodes.find(node => node.id === nodeId)!;
    const stage = getStoryNodeProductionStage(node);
    if (req.onlyMissing !== false && (req.target === 'image' ? stage !== 'draft' : stage === 'video')) { skippedNodeIds.push(nodeId); continue; }
    try {
      const result = await generateHostedNode(projectId, storyId, { ...settings, nodeId }, signal);
      current = result; generatedNodeIds.push(nodeId); totalEstimatedCostUsd += result.estimatedCostUsd;
    } catch (error) {
      signal?.throwIfAborted();
      failedNodes.push({ nodeId, message: error instanceof Error ? error.message : String(error) });
      break; // Unknown outcomes must stop the batch; never replay or continue spending automatically.
    }
  }
  return { ...current, target: req.target, generatedNodeIds, skippedNodeIds, failedNodes, totalEstimatedCostUsd };
}
