import type { ModelDescriptor, ModelModality } from '../../shared/types.ts';

export const DEFAULTS = { text: 'deepseek-v4-pro-260425', image: 'seedream-5-0-260128', video: 'dreamina-seedance-2-5-260628', audio: 'dola-seed-audio-1-5-261128' };
const specs: Array<[string, ModelModality, string]> = [
  [DEFAULTS.text, 'text', 'DeepSeek V4 Pro'],
  ['deepseek-v4-1-flash-261017', 'text', 'DeepSeek V4.1 Flash'],
  [DEFAULTS.image, 'image', 'Seedream 5.0'],
  ['seedream-5-5-261028', 'image', 'Seedream 5.5'],
  [DEFAULTS.video, 'video', 'Seedance 2.5'],
  ['dreamina-seedance-2-0-260128', 'video', 'Seedance 2.0'],
  ['dreamina-seedance-2-0-fast-260128', 'video', 'Seedance 2.0 Fast'],
  ['seedance-1-0-pro-250528', 'video', 'Seedance 1.0 Pro'],
  [DEFAULTS.audio, 'audio', 'Seed Audio 1.5'],
  ['dola-seed-tts-3.0', 'audio', 'Seed TTS 3.0'],
];

export function videoHasGeneratedAudio(id: string): boolean {
  return id.startsWith('dreamina-seedance-2-');
}

function textName(id: string): string {
  return id.replace(/^(?:xcity|gemini)\//i, '').replace(/-\d{6}$/, '')
    .replace(/^gpt-/i, 'GPT ').replace(/^gemini-/i, 'Gemini ').replace(/^claude-/i, 'Claude ')
    .replace(/^deepseek-/i, 'DeepSeek ').replace(/^glm-/i, 'GLM ').replace(/^seed-/i, 'Seed ')
    .replace(/(\d)-(\d)(?=-|$)/g, '$1.$2').replace(/-/g, ' ')
    .replace(/\b(astra|sol|terra|carbon|neon|hydrogen|argon|flash|pro|lite|mini|opus|sonnet|haiku|fable|code|preview|fast)\b/gi, word => word[0].toUpperCase() + word.slice(1).toLowerCase());
}

function textCompatible(id: string, mode: unknown): boolean {
  if (/(?:image|banana|speech|tts|asr|seedance|wand|veo|magi)/i.test(id)) return false;
  if (mode !== undefined && mode !== 'chat' && mode !== 'completion') return false;
  return mode === 'chat' || mode === 'completion' || /^(?:xcity\/)?(?:deepseek[-.]|claude-|gpt-[56]|gemini-[34]|glm[-.]|seed-[12]-)/i.test(id);
}

function descriptor(id: string, modality: ModelModality, name: string): ModelDescriptor {
  return {
    id, name, displayName: name, modality, providerId: 'dispike', providerKind: 'openai-compatible',
    categories: modality === 'text' ? ['TEXT'] : modality === 'image' ? ['TEXT-TO-IMAGE', 'IMAGE-TO-IMAGE'] : modality === 'video' ? ['TEXT-TO-VIDEO', 'IMAGE-TO-VIDEO'] : ['TEXT-TO-SPEECH'],
    supportedModes: modality === 'image' ? ['text-to-image', 'image-to-image'] : modality === 'video' ? ['text-to-video', 'image-to-video'] : modality === 'audio' ? ['text-to-speech'] : undefined,
    costTier: 'standard', priceLabel: 'Dispike Credits · 按实际用量计费', available: true,
    isDefault: id === DEFAULTS[modality], supportsReferenceImages: modality === 'image',
    ...(modality === 'video' ? { supportsAudioOutput: videoHasGeneratedAudio(id) } : {}),
    capabilities: modality === 'video' ? { durations: [5, 10], defaultDuration: 5, aspectRatios: ['16:9', '9:16', '1:1'], resolutions: ['720p', '1080p'], defaultResolution: '720p' } :
      modality === 'audio' ? { acceptsVoiceId: false, voices: ['default'], defaultVoice: 'default', maxTextLength: 3000 } :
      modality === 'image' ? { aspectRatios: ['1:1', '16:9', '9:16'], maxInputImages: 8 } : undefined,
  };
}

/** Account permissions remain authoritative. Media appears only after its request profile is implemented. */
export function dispikeCatalog(ids: Set<string>, liveModels: readonly unknown[] = []): ModelDescriptor[] {
  const result = specs.filter(([id]) => ids.has(id)).map(([id, modality, name]) => descriptor(id, modality, name));
  const seen = new Set(result.map(model => model.id));
  const metadata = new Map<string, unknown>();
  for (const row of liveModels) {
    if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string' && !metadata.has(row.id)) {
      metadata.set(row.id, 'mode' in row ? row.mode : undefined);
    }
  }
  for (const id of ids) {
    if (seen.has(id) || id.length > 160 || !/^[\w./:-]+$/.test(id) || id.includes('..')) continue;
    if (!textCompatible(id, metadata.get(id))) continue;
    result.push(descriptor(id, 'text', textName(id)));
    seen.add(id);
  }
  return result;
}
