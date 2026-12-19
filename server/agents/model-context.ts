import type { ModelDescriptor } from '../../shared/types.ts';
export function nativeModelSummary(m: ModelDescriptor) {
  return {
    id: m.id,
    displayName: m.displayName,
    modality: m.modality,
    providerId: m.providerId,
    available: true,
    costTier: m.costTier,
    priceLabel: m.priceLabel,
    categories: m.categories,
    ...(m.modality === 'video' || m.modality === 'image' ? {
      supportedModes: m.supportedModes,
      maxInputImages: m.capabilities?.maxInputImages,
      supportsReferenceImages: m.supportsReferenceImages,
    } : {}),
    ...(m.modality === 'video' ? {
      durations: m.capabilities?.durations,
      supportsAudioOutput: m.supportsAudioOutput,
      supportsFirstLastFrame: m.supportsFirstLastFrame,
    } : {}),
    ...(m.capabilities?.voices?.length || m.capabilities?.defaultVoice || m.capabilities?.voiceRequired ? { capabilities: m.capabilities } : {}),
  };
}
