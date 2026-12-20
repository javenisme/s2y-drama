import type { CanvasDocument } from '../../shared/types.ts';

/** Existing imported preview URLs may be preserved, never introduced or changed by a canvas edit.
 * This is validation-only: it does not download media or modify the submitted body. */
export function preservedTemplatePreviewBody(body: unknown, previous: CanvasDocument): unknown {
  const copy = structuredClone(body) as { nodes?: CanvasDocument['nodes'] };
  if (!Array.isArray(copy?.nodes)) return copy;
  for (const node of copy.nodes) {
    if (!node || typeof node !== 'object') continue;
    const old = previous.nodes.find(item => item.id === node.id);
    if (!old || !node.data) continue;
    for (const key of ['inputAssets', 'outputAssets'] as const) {
      if (!Array.isArray(node.data[key])) continue;
      for (const asset of node.data[key]!) {
        if (!asset || typeof asset !== 'object') continue;
        const saved = old.data[key]?.find(item => item.id === asset.id);
        if (!saved?.url || asset.url !== saved.url || asset.relativePath !== saved.relativePath || asset.sourceProjectId !== saved.sourceProjectId || asset.kind !== saved.kind) continue;
        // Keep only HTTPS upstream previews. No local/data/blob URLs are exempted.
        try { const url = new URL(saved.url); if (url.protocol === 'https:' && !url.username && !url.password) delete asset.url; } catch { /* normal validator rejects malformed URLs */ }
      }
    }
  }
  return copy;
}
