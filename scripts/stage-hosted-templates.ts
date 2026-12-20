import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_PRISM_OPENTV_RESOURCE_ID, mapPrismPublicationToTemplates, parsePrismTemplatePublication } from '../shared/prism-templates.ts';
import { readBoundedResponse } from '../server/projects/prism-templates.ts';

// Stages a candidate ONLY. Review, bundle checks, tests and a release are required to promote it.
const sourceUrl = `https://r.open-design.ai/resources/${DEFAULT_PRISM_OPENTV_RESOURCE_ID}/channels/default/main.json`;
const bytes = await readBoundedResponse(await fetch(sourceUrl, { redirect: 'error', signal: AbortSignal.timeout(30_000) }), 16 * 1024 * 1024);
const publication = parsePrismTemplatePublication(JSON.parse(bytes.toString('utf8')), 'prod', DEFAULT_PRISM_OPENTV_RESOURCE_ID);
const zh = publication.content['zh-CN'];
const en = publication.content.en ?? publication.content['en-US'];
if (!zh || !en) throw new Error('Both Chinese and English publications are required');
publication.content = Object.fromEntries([['zh-CN', zh], ['en', en]].map(([locale, page]) => {
  const p = page as typeof zh;
  return [locale as string, { ...p, templates: p.templates.filter(card => card.isVisible !== false) }];
}));
const templates = mapPrismPublicationToTemplates(publication, 'zh-CN');
const english = mapPrismPublicationToTemplates(publication, 'en-US');
if (!templates.length || templates.length !== english.length || templates.some(t => !english.some(e => e.id === t.id))) throw new Error('Visible locale sets must match');
for (const template of templates) {
  if (template.workflowMode === 'canvas' && (!template.bundleSha256 || !template.bundleBytes || !template.bundleUrl)) throw new Error(`Missing bundle lock: ${template.id}`);
}
const output = path.resolve('.verify/template-candidate');
await mkdir(output, { recursive: true });
const data = JSON.stringify(publication) + '\n';
const lock = { sourceUrl, publicationId: publication.publicationId, version: publication.version, sha256: createHash('sha256').update(data).digest('hex'), visibleCount: templates.length, canvasCount: templates.filter(t => t.workflowMode === 'canvas').length, referenceCount: templates.filter(t => t.workflowMode === 'agent-remix').length };
await writeFile(path.join(output, 'dispike-publication.json'), data);
await writeFile(path.join(output, 'dispike-publication.lock.json'), JSON.stringify(lock, null, 2) + '\n');
console.log(JSON.stringify({ staged: output, ...lock, promoted: false }));
