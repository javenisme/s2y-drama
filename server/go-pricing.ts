import type { GoPricingRow, PricingPrismEnv } from '../shared/prism-pricing.ts';
export type { GoPricingRow };
export interface GoPricingSnapshot { rows: GoPricingRow[]; imageMicrosBySlug: Record<string,number>; version: string|null; source: 'prism'|'fallback' }
export function resetGoPricingCache(): void {}
/** Dispike does not use the upstream proprietary catalog SDK or its prices. */
export async function goPricingWithMeta(_options?: { environment?: PricingPrismEnv; resourceId?: string }): Promise<GoPricingSnapshot> { return { rows: [], imageMicrosBySlug: {}, version: null, source: 'fallback' }; }
export async function goPricing(): Promise<GoPricingRow[]> { return []; }
