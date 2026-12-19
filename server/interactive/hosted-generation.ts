import type { ProjectStore } from '../projects/store.ts';
import type { ProviderService } from '../providers/store.ts';
import type { StoryNodeGenerateRequest } from '../../shared/interactive-types.ts';
import type { InteractiveStoryService } from './service.ts';
import { prepareInteractiveCanvasInputs } from './production.ts';

/** No paid dispatch here: the browser must use the existing revision-bound canvas run gate. */
export async function prepareHostedStoryGeneration(store: ProjectStore, stories: InteractiveStoryService,
  providers: ProviderService, projectId: string, storyId: string, request: StoryNodeGenerateRequest, signal: AbortSignal) {
  const { story } = await stories.getStory(projectId, storyId);
  const catalog = await providers.listModels({ modality: request.target, signal });
  const storyDefault = story.production?.[request.target === 'image' ? 'imageModel' : 'videoModel'];
  const selected = request.model || catalog.find(model => model.id === storyDefault)?.id || catalog.find(model => model.isDefault)?.id || catalog[0]?.id;
  const { model } = await providers.resolveModel(selected, request.target, request.providerId, signal);
  const duration = request.durationSec ?? story.production?.defaultDurationSec ?? model.capabilities?.durations?.[0] ?? 5;
  if (request.target === 'video' && model.capabilities?.durations?.length && !model.capabilities.durations.includes(duration)) {
    throw Object.assign(new Error('请选择此模型支持的视频时长。'), { status: 400 });
  }
  if (model.capabilities?.aspectRatios?.length && !model.capabilities.aspectRatios.includes(story.aspectRatio)) {
    throw Object.assign(new Error('此模型不支持当前故事比例，请更换模型或故事比例。'), { status: 400 });
  }
  const inputs = await prepareInteractiveCanvasInputs({ store, projectId, story, signal }, request);
  signal.throwIfAborted();
  const linked = await stories.linkNodeToCanvas(projectId, storyId, { nodeId: request.nodeId, nodeType: request.target });
  const before = await store.getCanvas(projectId, linked.canvasId);
  const { canvas } = await store.updateNode(projectId, linked.canvasId, linked.canvasNodeId, { data: {
    prompt: inputs.prompt, model: model.id, providerId: 'dispike', inputAssets: inputs.refs,
    aspectRatio: story.aspectRatio, durationSec: duration, resolution: model.capabilities?.resolutions?.[0],
    ...(request.target === 'video' ? { mode: inputs.refs.length ? 'image-to-video' : 'text-to-video',
      generateAudio: request.generateAudio ?? story.production?.generateAudio ?? false } : {}),
  } }, { expectedRevision: before.revision });
  return { ...linked, canvas, modelId: model.id, target: request.target,
    usedParentLastFrame: inputs.usedParentLastFrame, parentNodeId: inputs.parentNodeId };
}
