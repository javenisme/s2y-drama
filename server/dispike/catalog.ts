import type { ModelDescriptor, ModelModality } from '../../shared/types.ts';

export const DEFAULTS = { text: 'deepseek-v4-pro-260425', image: 'seedream-5-0-260128', video: 'dreamina-seedance-2-5-260628', audio: 'dola-seed-audio-1-5-261128' };
const specs: Array<[string, ModelModality, string]> = [
  [DEFAULTS.text, 'text', 'DeepSeek V4 Pro'],
  ['deepseek-v4-1-flash-261017', 'text', 'DeepSeek V4.1 Flash'],
  [DEFAULTS.image, 'image', 'Seedream 5.0'],
  ['seedream-5-5-261028', 'image', 'Seedream 5.5'],
  [DEFAULTS.video, 'video', 'Seedance 2.5'],
  ['dreamina-seedance-2-0-260128', 'video', 'Seedance 2.0'],
  [DEFAULTS.audio, 'audio', 'Seed Audio 1.5'],
  ['dola-seed-tts-3.0', 'audio', 'Seed TTS 3.0'],
];

/** Offer only implemented adapters, intersected with the account's live model list. Never infer prices. */
export function dispikeCatalog(ids: Set<string>): ModelDescriptor[] {
  return specs.filter(([id]) => ids.has(id)).map(([id, modality, name]) => ({
    id, name, displayName: name, modality, providerId: 'dispike', providerKind: 'openai-compatible',
    categories: modality === 'text' ? ['TEXT'] : modality === 'image' ? ['TEXT-TO-IMAGE', 'IMAGE-TO-IMAGE'] : modality === 'video' ? ['TEXT-TO-VIDEO', 'IMAGE-TO-VIDEO'] : ['TEXT-TO-SPEECH'],
    supportedModes: modality === 'image' ? ['text-to-image', 'image-to-image'] : modality === 'video' ? ['text-to-video', 'image-to-video'] : modality === 'audio' ? ['text-to-speech'] : undefined,
    costTier: 'standard', priceLabel: 'Dispike Credits · 按实际用量计费', available: true,
    isDefault: id === DEFAULTS[modality], supportsReferenceImages: modality === 'image',
    capabilities: modality === 'video' ? { durations: [5, 10], defaultDuration: 5, aspectRatios: ['16:9', '9:16', '1:1'], resolutions: ['720p', '1080p'], defaultResolution: '720p' } :
      modality === 'audio' ? { acceptsVoiceId: false, voices: ['default'], defaultVoice: 'default', maxTextLength: 3000 } :
      modality === 'image' ? { aspectRatios: ['1:1', '16:9', '9:16'], maxInputImages: 8 } : undefined,
  }));
}
