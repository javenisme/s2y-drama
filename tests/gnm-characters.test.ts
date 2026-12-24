import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProjectStore } from '../server/projects/store.ts';
import { fitCharacter, listCharacters, characterMesh, deleteCharacter } from '../server/gnm/characters.ts';
import { normalizeGnmHead } from '../shared/gnm-head.ts';
import { exportProjectZip, importProjectZip } from '../server/projects/archive.ts';
import { allowedHostedRoute } from '../server/dispike/hosted.ts';

test('custom characters reject unbounded references and allow only scoped hosted routes', () => {
  assert.equal(normalizeGnmHead({ version: 1, preset: 'head-a', characterId: '../other' }), undefined);
  const state = { version: 1, preset: 'head-a', characterId: '12345678-1234-4123-8123-123456789abc', expression: 'happy', intensity: 0.5 };
  assert.deepEqual(normalizeGnmHead(state), state);
  assert.equal(allowedHostedRoute('POST', '/api/projects/proj-a/gnm/characters'), true);
  assert.equal(allowedHostedRoute('GET', '/api/projects/proj-a/gnm/characters/12345678-1234-4123-8123-123456789abc/mesh'), true);
  assert.equal(allowedHostedRoute('POST', '/api/projects/proj-a/gnm/characters/12345678-1234-4123-8123-123456789abc/mesh'), false);
  assert.equal(allowedHostedRoute('GET', '/api/projects/proj-a/gnm/characters/%2e%2e/mesh'), false);
});

test('real photo fitting saves validated identity, survives reopening, deletes source, and removes all derived assets', { skip: !process.env.GNM_TEST_PHOTO }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-characters-'));
  try {
    let store = new ProjectStore(root);
    const { project } = await store.createProject({ name: 'Character integration' });
    const photo = new File([await readFile(process.env.GNM_TEST_PHOTO!)], 'portrait.jpg', { type: 'image/jpeg' });
    const character = await fitCharacter(store, project.id, photo, 'Synthetic actor', new AbortController().signal);
    assert.equal(character.sourceDeleted, true);
    assert.ok((await characterMesh(store, project.id, character.id)).byteLength > 1_000_000);
    const files = await readdir(path.join(project.rootDir, 'assets', 'gnm-characters', character.id));
    assert.deepEqual(files.sort(), ['character.json', 'head.bin', 'openxr.bin', 'openxr.json', 'parameters.json']);
    assert.deepEqual(await readdir(path.join(project.rootDir, 'assets', 'gnm-characters')), [character.id]);
    store = new ProjectStore(root);
    assert.deepEqual(await listCharacters(store, project.id), [character]);
    const { project: second } = await store.createProject({ name: 'Other project' });
    await assert.rejects(characterMesh(store, second.id, character.id));
    await assert.rejects(characterMesh(store, project.id, '../escape'));
    const params = JSON.parse(await readFile(path.join(project.rootDir, 'assets', 'gnm-characters', character.id, 'parameters.json'), 'utf8'));
    assert.equal(params.identity.length, 253);
    assert.equal(character.capturedWeights.length, 68);
    assert.ok(character.capturedWeights.every(n => Number.isFinite(n) && n >= 0 && n <= 1));
    await store.addNode(project.id, project.activeCanvasId, { type: 'stage3d', data: { label: 'Portable character', stage3d: { cameras: [], actors: [{ id: 'actor', label: 'Actor', color: '#22d3ee', position: [0,0,0], gnmHead: { version: 1, preset: 'head-a', characterId: character.id, expression: 'neutral', intensity: 1 } }] } } });
    for (const mode of ['full', 'lightweight'] as const) {
      const archive = await exportProjectZip(store, project.id, { mode });
      const restored = await importProjectZip(store, archive.buffer, { fromTemplate: true });
      assert.equal((await characterMesh(store, restored.project.id, character.id)).byteLength, (await characterMesh(store, project.id, character.id)).byteLength);
      assert.deepEqual((await listCharacters(store, restored.project.id))[0].capturedWeights, character.capturedWeights);
      assert.equal(restored.missingAssets?.length ?? 0, 0);
    }
    await deleteCharacter(store, project.id, character.id);
    assert.deepEqual(await listCharacters(store, project.id), []);
    await assert.rejects(characterMesh(store, project.id, character.id));
    await assert.rejects(fitCharacter(store, project.id, new File(['bad'], 'bad.png', { type: 'image/png' }), '', new AbortController().signal));
    const controller = new AbortController(); controller.abort();
    await assert.rejects(fitCharacter(store, project.id, photo, '', controller.signal));
    assert.deepEqual(await listCharacters(store, project.id), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('failed worker and orphan cleanup leave no photo or saveable character', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-failure-'));
  const previous = process.env.GNM_PYTHON;
  try {
    const store = new ProjectStore(root);
    const { project } = await store.createProject({ name: 'Worker failure' });
    process.env.GNM_PYTHON = '/definitely-missing-gnm-python';
    const photo = new File([new Uint8Array(64)], 'portrait.png', { type: 'image/png' });
    await assert.rejects(fitCharacter(store, project.id, photo, 'Should not exist', new AbortController().signal));
    assert.deepEqual(await listCharacters(store, project.id), []);
    assert.deepEqual(await readdir(path.join(project.rootDir, 'assets', 'gnm-characters')), []);
    const orphan = path.join(store.projectsRoot, '.gnm-fitting', '.fit-2147483647-orphan');
    await mkdir(orphan); await writeFile(path.join(orphan, 'source'), 'sensitive');
    await listCharacters(store, project.id);
    assert.deepEqual(await readdir(path.join(project.rootDir, 'assets', 'gnm-characters')), []);
  } finally {
    if (previous === undefined) delete process.env.GNM_PYTHON; else process.env.GNM_PYTHON = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('active fitting is bounded globally and cancellation reaps worker and source', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-cancel-'));
  const previous = process.env.GNM_PYTHON;
  try {
    const worker = path.join(root, 'worker');
    await writeFile(worker, '#!/bin/sh\nexec sleep 30\n', { mode: 0o700 });
    process.env.GNM_PYTHON = worker;
    const store = new ProjectStore(root);
    const { project } = await store.createProject({ name: 'Cancellation' });
    const photo = new File([new Uint8Array(64)], 'portrait.png', { type: 'image/png' });
    const controller = new AbortController();
    const started = Date.now();
    const first = fitCharacter(store, project.id, photo, '', controller.signal);
    const rejected = assert.rejects(first);
    await new Promise(resolve => setTimeout(resolve, 60));
    await assert.rejects(fitCharacter(store, project.id, photo, '', new AbortController().signal), /busy/);
    controller.abort();
    await rejected;
    assert.ok(Date.now() - started < 3000);
    assert.deepEqual(await readdir(path.join(project.rootDir, 'assets', 'gnm-characters')), []);
  } finally {
    if (previous === undefined) delete process.env.GNM_PYTHON; else process.env.GNM_PYTHON = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('imported character files cannot force unbounded reads or follow symlinks', async () => {
  const { truncate, symlink } = await import('node:fs/promises');
  const root = await mkdtemp(path.join(os.tmpdir(), 'gnm-import-'));
  try {
    const store = new ProjectStore(root);
    const { project } = await store.createProject({ name: 'Untrusted import' });
    const id = '12345678-1234-4123-8123-123456789abc';
    const folder = path.join(project.rootDir, 'assets', 'gnm-characters', id);
    await mkdir(folder, { recursive: true });
    const meta = { version: 1, id, name: 'Imported', model: 'gnm-head-v4', sourceDeleted: true, sha256: 'a'.repeat(64), openxrSha256: 'b'.repeat(64) };
    await writeFile(path.join(folder, 'character.json'), JSON.stringify(meta));
    await writeFile(path.join(folder, 'head.bin'), '');
    await truncate(path.join(folder, 'head.bin'), 1_500_000_000);
    await assert.rejects(characterMesh(store, project.id, id), /size or type/);
    await rm(path.join(folder, 'head.bin'));
    const outside = path.join(root, 'outside'); await writeFile(outside, 'private');
    await symlink(outside, path.join(folder, 'head.bin'));
    await assert.rejects(characterMesh(store, project.id, id), /size or type/);
    await writeFile(path.join(folder, 'character.json'), 'x'.repeat(65537));
    assert.deepEqual(await listCharacters(store, project.id), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
