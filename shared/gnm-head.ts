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
}
export function normalizeGnmHead(value: unknown): GnmHeadState | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || typeof v.preset !== 'string' || !Object.hasOwn(GNM_HEAD_PRESETS, v.preset)) return undefined;
  return {
    version: 1,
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
