import type { CanvasNodeData, ModelDescriptor, NodeType } from './types.ts';
import { reconcileNodeParamsForModel } from './model-capabilities.ts';

/** Only newly imported template nodes. Account catalog is authoritative; never dispatch here. */
export function bindDispikeTemplateModel(type: NodeType, data: Partial<CanvasNodeData>, models: readonly ModelDescriptor[], referenceCount = 0): boolean {
  const modality = type === 'image' || type === 'video' || type === 'audio' ? type :
    type === 'text' || type === 'script' || type === 'director' ? 'text' : undefined;
  if (!modality) return false;
  const mode = data.mode;
  // Do not replace specialized music, sound effects, lip-sync, extension or multi-reference workflows with TTS/T2V.
  if (modality === 'audio' && (data.audioTrackKind === 'bgm' || data.audioTrackKind === 'sfx')) return false;
  if (modality === 'video' && referenceCount > 1) return false;
  const candidates = models.filter(model => model.providerId === 'dispike' && model.available !== false && model.modality === modality &&
    (!mode || (modality === 'text' ? mode === 'chat' || mode === 'completion' : model.supportedModes?.includes(mode))));
  const target = candidates.find(model => model.id === data.model) ?? candidates.find(model => model.isDefault) ?? candidates[0];
  if (!target) return false;
  const before = JSON.stringify(data);
  Object.assign(data, { model: target.id, providerId: 'dispike' }, reconcileNodeParamsForModel(type, data, target));
  // Source-platform voice ids cannot be used as Dispike voices.
  if (modality === 'audio') Object.assign(data, { voiceId: 'default', speakerVoice: 'default', voiceSource: undefined });
  return JSON.stringify(data) !== before;
}
