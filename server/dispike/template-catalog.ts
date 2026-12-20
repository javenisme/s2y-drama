import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PrismTemplateCatalogOptions } from '../projects/prism-templates.ts';

// Review and ship the lock and publication together. Upstream refresh cannot change a release.
export function hostedTemplateCatalogOptions(cacheDir: string): PrismTemplateCatalogOptions {
  const lock = JSON.parse(readFileSync(new URL('../../templates/dispike-publication.lock.json', import.meta.url), 'utf8')) as { sha256: string };
  return {
    env: 'prod', cacheDir,
    pinnedPublication: {
      file: fileURLToPath(new URL('../../templates/dispike-publication.json', import.meta.url)),
      sha256: lock.sha256,
    },
  };
}
