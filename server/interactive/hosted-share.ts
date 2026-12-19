import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectStore } from '../projects/store.ts';
import { mimeTypeFromFilename } from '../projects/store.ts';
import { InteractiveStoryService, interactiveDirectory, storyIdSchema } from './service.ts';
import { buildInteractiveShareBundle, stageInteractiveShareBundle } from './share-bundle.ts';

const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
type Publication = { token: string; publishedAt: number; title: string; bytes: number; files: number };
const locks = new Set<string>();
let building = 0;

/** Cloud adapter: only sanitized immutable playback snapshots leave the private project. */
export class HostedInteractiveShares {
  readonly root: string;
  constructor(root: string) { this.root = root; }
  async state(store: ProjectStore, projectId: string, storyId: string) {
    storyIdSchema.parse(storyId);
    const projectRoot = await store.resolveProjectRoot(projectId);
    const dir = await interactiveDirectory(projectRoot, true);
    return path.join(dir, `${storyId}.share.json`);
  }
  async get(store: ProjectStore, projectId: string, storyId: string): Promise<Publication | null> {
    // Check the story still belongs to this accessible project, including after deletion.
    await new InteractiveStoryService(store).getStory(projectId, storyId);
    const file = await this.state(store, projectId, storyId);
    try {
      const saved = JSON.parse(await readFile(file, 'utf8')) as Publication;
      return tokenPattern.test(saved.token) ? saved : null;
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  async publish(store: ProjectStore, projectId: string, storyId: string, allowPlaceholders = false) {
    const state = await this.state(store, projectId, storyId);
    if (locks.has(state) || building >= 2) throw Object.assign(new Error('分享正在处理中，请稍后再试。'), { status: 429 });
    locks.add(state); building++;
    const token = randomBytes(32).toString('base64url');
    const staging = path.join(this.root, `.${token}`);
    const destination = path.join(this.root, token);
    try {
      const previous = await this.get(store, projectId, storyId);
      const { story } = await new InteractiveStoryService(store).getStory(projectId, storyId);
      if (story.nodes.length > 200) throw Object.assign(new Error('分享最多支持200个节点。'), { status: 413 });
      const bundle = await buildInteractiveShareBundle(store, story, { allowPlaceholders, optimizeMedia: false });
      // Public playback cannot depend on a private account URL or arbitrary third-party URL.
      if (story.nodes.some(node => [node.media.url, node.media.posterUrl, node.media.audioUrl].some(url => url?.startsWith('https://'))) || story.coverUrl?.startsWith('https://')) {
        throw Object.assign(new Error('请先将外部素材保存到当前项目再分享。'), { status: 400 });
      }
      await mkdir(staging, { recursive: true, mode: 0o700 });
      await stageInteractiveShareBundle(staging, bundle.files);
      await writeFile(path.join(staging, '.owner.json'), JSON.stringify({ state, story: path.join(path.dirname(state), `${storyId}.json`) }), { mode: 0o600 });
      await rename(staging, destination);
      const publication: Publication = { token, title: bundle.title, publishedAt: Date.now(), bytes: bundle.totalBytes, files: bundle.fileCount };
      const pending = `${state}.${token}.tmp`;
      try { await writeFile(pending, JSON.stringify(publication), { mode: 0o600 }); await rename(pending, state); }
      catch (error) { await rm(pending, { force: true }); await rm(destination, { recursive: true, force: true }); throw error; }
      if (previous) await rm(path.join(this.root, previous.token), { recursive: true, force: true });
      return publication;
    } finally { building--; locks.delete(state); await rm(staging, { recursive: true, force: true }); }
  }
  async revoke(store: ProjectStore, projectId: string, storyId: string) {
    const file = await this.state(store, projectId, storyId);
    if (locks.has(file)) throw Object.assign(new Error('分享正在处理中，请稍后再试。'), { status: 429 });
    locks.add(file);
    try {
      const previous = await this.get(store, projectId, storyId);
      if (previous) await rm(path.join(this.root, previous.token), { recursive: true, force: true });
      await rm(file, { force: true });
    } finally { locks.delete(file); }
  }
  async file(token: string, relative: string) {
    if (!tokenPattern.test(token) || !(relative === 'index.html' || /^assets\/[a-f0-9]{64}\.[a-z0-9]+$/.test(relative))) return null;
    try {
      const owner = JSON.parse(await readFile(path.join(this.root, token, '.owner.json'), 'utf8'));
      const current = JSON.parse(await readFile(owner.state, 'utf8'));
      if (current.token !== token || !(await stat(owner.story)).isFile()) return null;
      const bytes = await readFile(path.join(this.root, token, relative));
      return { bytes, type: relative === 'index.html' ? 'text/html; charset=utf-8' : mimeTypeFromFilename(relative) };
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
}
