import { buildFallbackPricingConfig, type OpenTvPricingCmsConfig, type PricingPrismEnv } from '../shared/prism-pricing.ts';
export interface GetOpenTvPricingConfigOptions { locale?: string; environment?: PricingPrismEnv; sharedPricingResourceId?: string; desktopPricingResourceId?: string; modelsResourceId?: string }
export function resetPricingCmsCache(): void {}
/** Retained for upstream local compatibility only. Hosted pricing comes from Dispike, never this catalog. */
export async function getOpenTvPricingConfig(options?: GetOpenTvPricingConfigOptions): Promise<OpenTvPricingCmsConfig> { return buildFallbackPricingConfig('off', options?.locale ?? 'en'); }
