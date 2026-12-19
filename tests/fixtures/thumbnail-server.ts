import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { createServer } from './server.ts';

export async function thumbnailServer(t: TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opentv-thumbs-'));
  const server = await createServer({
    projectsDir: path.join(root, 'projects'), configPath: path.join(root, 'config.json'),
    templatesPath: path.join(root, 'templates.json'), webDistDir: path.resolve('web/dist-test-local'), enableWatcher: false,
  });
  t.after(async () => {
    await server.close();
    await rm(root, { recursive: true, force: true });
  });
  const { project, canvas } = await server.store.createProject({ name: 'Thumbnails' });
  const dir = path.join(project.rootDir, 'assets/thumbnails');
  const thumb = (file: string, width = 480, headers?: Record<string, string>, signal?: AbortSignal) =>
    server.app.request('/api/projects/' + project.id + '/assets/thumb?w=' + width + '&path=' + encodeURIComponent(file), { headers, signal });
  return { ...server, root, project, canvas, dir, thumb };
}
