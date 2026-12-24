import { randomUUID, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, rename, writeFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnManaged, stopChild } from '../child-processes.ts';
import { parseGnmPerformance, decodeGnmHead, decodeGnmOpenXR, GNM_OPENXR_NAMES, GNM_VERTEX_COUNT, GNM_TRIANGLE_COUNT, GNM_EXPRESSIONS } from '../../shared/gnm-head.ts';
import type { ProjectStore } from '../projects/store.ts';

export interface GnmCharacter { version: 1; id: string; name: string; createdAt: string; sha256: string; model: 'gnm-head-v4'; sourceDeleted: true; openxrSha256: string; capturedWeights: number[] }
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
let fitting = false; // One CPU model process per service, including across account runtimes.
const script = fileURLToPath(new URL('../../scripts/fit-gnm-character.py', import.meta.url));
async function boundedFile(base: string, file: string, limit: number, exact = false) {
  const target = path.join(base, file);
  const info = await lstat(target);
  if (!info.isFile() || info.isSymbolicLink() || info.size > limit || (exact && info.size !== limit)) throw new Error('Invalid GNM file size or type');
  return readFile(target);
}
async function characterMetadata(base: string, expectedId: string): Promise<GnmCharacter> {
  const value = JSON.parse((await boundedFile(base, 'character.json', 64 * 1024)).toString('utf8'));
  if (value.version !== 1 || value.id !== expectedId || typeof value.name !== 'string' || value.name.length > 80 || !/^[a-f0-9]{64}$/.test(value.sha256) || !/^[a-f0-9]{64}$/.test(value.openxrSha256) || value.model !== 'gnm-head-v4' || value.sourceDeleted !== true) throw new Error('Invalid character metadata');
  if (value.capturedWeights !== undefined && (!Array.isArray(value.capturedWeights) || value.capturedWeights.length !== 68 || !value.capturedWeights.every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1))) throw new Error('Invalid captured expression');
  return value;
}
export function gnmAvailable() { return Boolean(process.env.GNM_PYTHON); }
async function root(store: ProjectStore, projectId: string) {
  const project = await store.getProject(projectId);
  await store.resolveAssetAbsolutePath(projectId, 'assets');
  const directory = path.join(project.rootDir, 'assets', 'gnm-characters');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if ((await lstat(directory)).isSymbolicLink()) throw new Error('Invalid character directory');
  return directory;
}
async function temporaryRoot(store: ProjectStore) {
  // Keep source photographs outside project roots, including while exporting bundles.
  const directory = path.join(store.projectsRoot, '.gnm-fitting');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if ((await lstat(directory)).isSymbolicLink()) throw new Error('Invalid fitting directory');
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const owner = /^\.fit-(\d+)-/.exec(entry.name);
    if (!owner || !entry.isDirectory()) continue;
    if (Date.now() - (await lstat(path.join(directory, entry.name))).mtimeMs > 600_000) { await rm(path.join(directory, entry.name), { recursive: true, force: true }); continue; }
    try { process.kill(Number(owner[1]), 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') await rm(path.join(directory, entry.name), { recursive: true, force: true });
    }
  }
  return directory;
}
async function directory(store: ProjectStore, projectId: string, id: string) {
  if (!idPattern.test(id)) throw new Error('Invalid character ID');
  const result = path.join(await root(store, projectId), id);
  if (!(await lstat(result)).isDirectory() || (await lstat(result)).isSymbolicLink()) throw new Error('Invalid character directory');
  return result;
}
export async function listCharacters(store: ProjectStore, projectId: string): Promise<GnmCharacter[]> {
  const base = await root(store, projectId);
  await temporaryRoot(store);
  const result: GnmCharacter[] = [];
  for (const entry of await readdir(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !idPattern.test(entry.name)) continue;
    try { result.push(await characterMetadata(await directory(store, projectId, entry.name), entry.name)); if (result.length >= 30) break; } catch { /* incomplete results are never exposed */ }
  }
  return result;
}
export async function characterMesh(store: ProjectStore, projectId: string, id: string) {
  const base = await directory(store, projectId, id);
  const meta = await characterMetadata(base, id);
  const bytes = await boundedFile(base, 'head.bin', GNM_VERTEX_COUNT * 3 * 4 * GNM_EXPRESSIONS.length + GNM_TRIANGLE_COUNT * 3 * 2, true);
  if (createHash('sha256').update(bytes).digest('hex') !== meta.sha256) throw new Error('Character asset corrupted');
  decodeGnmHead(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return bytes;
}
export async function characterOpenXR(store: ProjectStore, projectId: string, id: string) {
  const base = await directory(store, projectId, id);
  const meta = await characterMetadata(base, id);
  const bytes = await boundedFile(base, 'openxr.bin', GNM_VERTEX_COUNT * 3 * 4 * GNM_OPENXR_NAMES.length, true);
  if (createHash('sha256').update(bytes).digest('hex') !== meta.openxrSha256) throw new Error('Performance asset corrupted');
  decodeGnmOpenXR(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return bytes;
}
export async function deleteCharacter(store: ProjectStore, projectId: string, id: string) {
  await rm(await directory(store, projectId, id), { recursive: true });
}
export async function extractPerformance(store: ProjectStore, projectId: string, video: File, signal: AbortSignal) {
  if (!gnmAvailable()) throw new Error('Performance extraction is unavailable');
  if (video.type !== 'video/mp4' || video.size < 32 || video.size > 25 * 1024 * 1024) throw new Error('Use MP4 up to 25 MB');
  await store.getProject(projectId);
  signal.throwIfAborted();
  if (fitting) throw new Error('Fitting is busy; retry shortly');
  fitting = true;
  let temp: string | undefined;
  try {
    temp = await mkdtemp(path.join(await temporaryRoot(store), `.fit-${process.pid}-`));
    const input = path.join(temp, 'source.mp4');
    await writeFile(input, new Uint8Array(await video.arrayBuffer()), { mode: 0o600 });
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const worker = fileURLToPath(new URL('../../scripts/extract-gnm-performance.py', import.meta.url));
      const child = spawnManaged(process.env.GNM_PYTHON!, [worker, input, temp!], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, OMP_NUM_THREADS: '2', TF_NUM_INTRAOP_THREADS: '2', TF_NUM_INTEROP_THREADS: '2' } });
      child.stderr?.resume();
      const abort = () => { void stopChild(child); };
      signal.addEventListener('abort', abort, { once: true });
      const timeout = setTimeout(abort, 120_000);
      child.once('error', () => { clearTimeout(timeout); signal.removeEventListener('abort', abort); reject(new Error('Performance runtime unavailable')); });
      child.once('close', code => { clearTimeout(timeout); signal.removeEventListener('abort', abort); code === 0 ? resolve() : reject(new Error('Performance extraction failed; use one clear face throughout a short MP4')); });
      if (signal.aborted) abort();
    });
    signal.throwIfAborted();
    const result = parseGnmPerformance(JSON.parse((await boundedFile(temp, 'performance.json', 256 * 1024)).toString('utf8')));
    if (result.frames.length > 50 || result.frames.at(-1)!.time > 10) throw new Error('Invalid extracted performance');
    await store.getProject(projectId);
    return result;
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true });
    fitting = false;
  }
}
export async function fitCharacter(store: ProjectStore, projectId: string, photo: File, name: string, signal: AbortSignal): Promise<GnmCharacter> {
  if (!gnmAvailable()) throw new Error('Photo fitting is unavailable');
  if (fitting) throw new Error('Photo fitting is busy; retry shortly');
  if (!['image/jpeg', 'image/png'].includes(photo.type) || photo.size < 32 || photo.size > 8 * 1024 * 1024) throw new Error('Use a JPEG or PNG up to 8 MB');
  const base = await root(store, projectId);
  if ((await listCharacters(store, projectId)).length >= 30) throw new Error('Character library limit reached');
  signal.throwIfAborted();
  if (fitting) throw new Error('Photo fitting is busy; retry shortly');
  fitting = true;
  let temp: string | undefined;
  try {
    temp = await mkdtemp(path.join(await temporaryRoot(store), `.fit-${process.pid}-`));
    const input = path.join(temp, 'source');
    await writeFile(input, new Uint8Array(await photo.arrayBuffer()), { mode: 0o600 });
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const child = spawnManaged(process.env.GNM_PYTHON!, [script, input, temp!], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, OMP_NUM_THREADS: '2', TF_NUM_INTRAOP_THREADS: '2', TF_NUM_INTEROP_THREADS: '2' } });
      // Drain stderr without retaining photographs, paths, model logs or stack traces.
      child.stderr?.resume();
      const abort = () => { void stopChild(child); };
      signal.addEventListener('abort', abort, { once: true });
      const timeout = setTimeout(abort, 120_000);
      child.once('error', () => { clearTimeout(timeout); signal.removeEventListener('abort', abort); reject(new Error('Fitting runtime unavailable')); });
      child.once('close', code => { clearTimeout(timeout); signal.removeEventListener('abort', abort); code === 0 ? resolve() : reject(new Error('Photo fitting failed; use a clear single face')); });
      if (signal.aborted) abort();
    });
    signal.throwIfAborted();
    const bytes = await readFile(path.join(temp, 'head.bin'));
    decodeGnmHead(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const parameters = JSON.parse(await readFile(path.join(temp, 'parameters.json'), 'utf8'));
    if (parameters.version !== 1 || parameters.identity?.length !== 253 || parameters.expression?.length !== 383 || ![...parameters.identity, ...parameters.expression].every(Number.isFinite)) throw new Error('Invalid fitted parameters');
    if (!Array.isArray(parameters.capturedOpenXR) || parameters.capturedOpenXR.length !== 68 || !parameters.capturedOpenXR.every((v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) throw new Error('Invalid captured expression');
    const openxr = await readFile(path.join(temp, 'openxr.bin'));
    decodeGnmOpenXR(openxr.buffer.slice(openxr.byteOffset, openxr.byteOffset + openxr.byteLength));
    const names = JSON.parse(await readFile(path.join(temp, 'openxr.json'), 'utf8')).names;
    if (JSON.stringify(names) !== JSON.stringify(GNM_OPENXR_NAMES)) throw new Error('OpenXR channel order mismatch');
    await rm(input, { force: true });
    const character: GnmCharacter = { version: 1, id: randomUUID(), name: name.trim().slice(0, 80) || 'Character', createdAt: new Date().toISOString(), sha256: createHash('sha256').update(bytes).digest('hex'), model: 'gnm-head-v4', sourceDeleted: true, capturedWeights: parameters.capturedOpenXR, openxrSha256: createHash('sha256').update(openxr).digest('hex') };
    await writeFile(path.join(temp, 'character.json'), JSON.stringify(character), { mode: 0o600 });
    signal.throwIfAborted();
    // Recheck project existence before committing after a long operation.
    await store.getProject(projectId);
    await rename(temp, path.join(base, character.id));
    temp = undefined;
    return character;
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true });
    fitting = false;
  }
}
