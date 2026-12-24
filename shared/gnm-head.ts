/** Small baked GNM v4 palette. Full weights and fitting stay outside the browser. */
export const GNM_HEAD_PRESETS = {
  'head-a': 'head-a-0a4951d0c754.bin',
  'head-b': 'head-b-917ba45787fa.bin',
  'head-c': 'head-c-8e187d3499be.bin',
} as const;
export const GNM_EXPRESSIONS = ['neutral', 'happy', 'surprise', 'wink'] as const;
export interface GnmHeadState {
  version: 1;
  preset: keyof typeof GNM_HEAD_PRESETS;
  expression: typeof GNM_EXPRESSIONS[number];
  intensity: number;
  characterId?: string;
  openxrWeights?: number[];
  performance?: GnmPerformance;
}
export function normalizeGnmHead(value: unknown): GnmHeadState | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const characterId = typeof v.characterId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v.characterId) ? v.characterId : undefined;
  if (v.characterId !== undefined && !characterId) return undefined;
  if (v.version !== 1 || typeof v.preset !== 'string' || !Object.hasOwn(GNM_HEAD_PRESETS, v.preset)) return undefined;
  return {
    version: 1,
    ...(characterId ? { characterId } : {}),
    ...(characterId && Array.isArray(v.openxrWeights) && v.openxrWeights.length === 68 && v.openxrWeights.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) ? { openxrWeights: [...v.openxrWeights] as number[] } : {}),
    ...(characterId && v.performance ? (() => { try { return { performance: parseGnmPerformance(v.performance) }; } catch { return {}; } })() : {}),
    preset: v.preset as GnmHeadState['preset'],
    expression: GNM_EXPRESSIONS.includes(v.expression as GnmHeadState['expression'])
      ? v.expression as GnmHeadState['expression'] : 'neutral',
    intensity: typeof v.intensity === 'number' && Number.isFinite(v.intensity)
      ? Math.max(0, Math.min(1, v.intensity)) : 1,
  };
}
export const GNM_VERTEX_COUNT = 17821;
export const GNM_TRIANGLE_COUNT = 35324;
export function decodeGnmHead(buffer: ArrayBuffer) {
  const coordinates = GNM_VERTEX_COUNT * 3;
  const expected = coordinates * 4 * GNM_EXPRESSIONS.length + GNM_TRIANGLE_COUNT * 3 * 2;
  if (buffer.byteLength !== expected) throw new Error('Invalid GNM head size');
  const positions = GNM_EXPRESSIONS.map((_, i) => new Float32Array(buffer, i * coordinates * 4, coordinates));
  if (positions.some(p => p.some(v => !Number.isFinite(v) || Math.abs(v) > 2))) throw new Error('Invalid GNM coordinates');
  const indices = new Uint16Array(buffer, coordinates * 4 * GNM_EXPRESSIONS.length);
  if (indices.some(i => i >= GNM_VERTEX_COUNT)) throw new Error('Invalid GNM topology');
  return { positions, indices };
}

export const GNM_OPENXR_NAMES = ["brow_lowerer_l", "brow_lowerer_r", "cheek_puff_l", "cheek_puff_r", "cheek_raiser_l", "cheek_raiser_r", "cheek_suck_l", "cheek_suck_r", "chin_raiser_b", "chin_raiser_t", "dimpler_l", "dimpler_r", "eyes_closed_l", "eyes_closed_r", "eyes_look_down_l", "eyes_look_down_r", "eyes_look_left_l", "eyes_look_left_r", "eyes_look_right_l", "eyes_look_right_r", "eyes_look_up_l", "eyes_look_up_r", "inner_brow_raiser_l", "inner_brow_raiser_r", "jaw_drop", "jaw_sideways_left", "jaw_sideways_right", "jaw_thrust", "lid_tightener_l", "lid_tightener_r", "lip_corner_depressor_l", "lip_corner_depressor_r", "lip_corner_puller_l", "lip_corner_puller_r", "lip_funneler_lb", "lip_funneler_lt", "lip_funneler_rb", "lip_funneler_rt", "lip_pressor_l", "lip_pressor_r", "lip_pucker_l", "lip_pucker_r", "lip_stretcher_l", "lip_stretcher_r", "lip_suck_lb", "lip_suck_lt", "lip_suck_rb", "lip_suck_rt", "lip_tightener_l", "lip_tightener_r", "lips_toward", "lower_lip_depressor_l", "lower_lip_depressor_r", "mouth_left", "mouth_right", "nose_wrinkler_l", "nose_wrinkler_r", "outer_brow_raiser_l", "outer_brow_raiser_r", "upper_lid_raiser_l", "upper_lid_raiser_r", "upper_lip_raiser_l", "upper_lip_raiser_r", "tongue_out", "tongue_left", "tongue_right", "tongue_up", "tongue_down"] as const;

export function decodeGnmOpenXR(buffer: ArrayBuffer): Float32Array[] {
  const coordinates = GNM_VERTEX_COUNT * 3;
  if (buffer.byteLength !== coordinates * 4 * GNM_OPENXR_NAMES.length) throw new Error('Invalid OpenXR size');
  const values = new Float32Array(buffer);
  if (values.some(v => !Number.isFinite(v) || Math.abs(v) > 2)) throw new Error('Invalid OpenXR coordinates');
  return GNM_OPENXR_NAMES.map((_, i) => new Float32Array(buffer, i * coordinates * 4, coordinates));
}
export interface GnmPerformance { version: 1; frames: Array<{ time: number; weights: number[] }> }
/** Visual interpolation between actual captured samples; never creates source frames. */
export function gnmPerformanceWeightsAt(clip: GnmPerformance, time: number): number[] {
  const frames = clip.frames;
  const next = frames.findIndex(f => f.time > time);
  if (next === 0) return [...frames[0].weights];
  if (next < 0) return [...frames[frames.length - 1].weights];
  const a = frames[next - 1], b = frames[next];
  const fraction = Math.max(0, Math.min(1, (time - a.time) / (b.time - a.time)));
  return a.weights.map((weight, i) => weight + (b.weights[i] - weight) * fraction);
}
export function parseGnmPerformance(value: unknown): GnmPerformance {
  if (!value || typeof value !== 'object') throw new Error('Invalid performance');
  const v = value as Record<string, unknown>;
  if (v.names !== undefined && JSON.stringify(v.names) !== JSON.stringify(GNM_OPENXR_NAMES)) throw new Error('OpenXR channel order mismatch');
  if (v.version !== 1 || !Array.isArray(v.frames) || !v.frames.length || v.frames.length > 1800) throw new Error('Invalid performance frames');
  let previous = -1;
  const frames = v.frames.map(frame => {
    if (!frame || typeof frame.time !== 'number' || !Number.isFinite(frame.time) || frame.time < 0 || frame.time > 60 || frame.time <= previous || !Array.isArray(frame.weights) || frame.weights.length !== 68 || !frame.weights.every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) throw new Error('Invalid performance frame');
    previous = frame.time;
    return { time: frame.time, weights: [...frame.weights] as number[] };
  });
  if (frames[0].time !== 0) throw new Error('Performance must start at zero');
  return { version: 1, frames };
}

/** Project exports carry derived files only; raw photos live outside project roots. */
export function gnmCharacterPaths(raw: unknown): string[] {
  const id = normalizeGnmHead(raw)?.characterId;
  return id ? ['character.json', 'head.bin', 'openxr.bin', 'openxr.json', 'parameters.json'].map(file => `assets/gnm-characters/${id}/${file}`) : [];
}
