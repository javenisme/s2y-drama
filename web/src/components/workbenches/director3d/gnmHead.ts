import { apiFetch, watchApiSession } from '../../../api/transport';
import * as THREE from 'three';
import { useEffect, useState } from 'react';
import type { Stage3DActor } from '@shared/types';
import { decodeGnmHead, decodeGnmOpenXR, GNM_HEAD_PRESETS, GNM_EXPRESSIONS, normalizeGnmHead, type GnmHeadState } from '@shared/gnm-head';

type HeadData = ReturnType<typeof decodeGnmHead>;
const loaded = new Map<string, HeadData>();
const openxrLoaded = new Map<string, Float32Array[]>();
const pending = new Map<string, Promise<void>>();

export function useGnmHeads(actors: Stage3DActor[] = [], projectId?: string) {
  const key = [...new Set(actors.map(a => headKey(a.gnmHead)).filter(Boolean))].sort().join(',');
  const scopeKey = `${projectId ?? ''}:${key}`;
  const [result, setResult] = useState({ key: '', error: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const privateIds = actors.map(a => normalizeGnmHead(a.gnmHead)?.characterId).filter((id): id is string => !!id);
    const off = watchApiSession(() => { cancelled = true; privateIds.forEach(id => { loaded.delete(id); openxrLoaded.delete(id); }); setResult({ key: '', error: true }); });
    const presets = key ? key.split(',') : [];
    void Promise.all(presets.map(async preset => {
      if (Object.hasOwn(GNM_HEAD_PRESETS, preset)) return loadGnmHead(preset as GnmHeadState['preset']);
      if (!projectId) throw new Error('Project unavailable');
      const response = await apiFetch(`/projects/${encodeURIComponent(projectId)}/gnm/characters/${preset}/mesh`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Character unavailable');
      const data = decodeGnmHead(await response.arrayBuffer());
      const performance = await apiFetch(`/projects/${encodeURIComponent(projectId)}/gnm/characters/${preset}/openxr`, { cache: 'no-store' });
      if (!performance.ok) throw new Error('Performance asset unavailable');
      const expressions = decodeGnmOpenXR(await performance.arrayBuffer());
      if (!cancelled) { loaded.set(preset, data); openxrLoaded.set(preset, expressions); }
    })).then(() => {
      if (!cancelled) setResult({ key: scopeKey, error: false });
    }, () => {
      if (!cancelled) setResult({ key: scopeKey, error: true });
    });
    return () => { cancelled = true; off?.(); privateIds.forEach(id => { loaded.delete(id); openxrLoaded.delete(id); }); };
  }, [scopeKey, attempt]);
  return {
    ready: !key || (result.key === scopeKey && !result.error),
    error: result.key === scopeKey && result.error,
    retry: () => { setResult({ key: '', error: false }); setAttempt(a => a + 1); },
  };
}

export function loadGnmHead(preset: GnmHeadState['preset']): Promise<void> {
  if (loaded.has(preset)) return Promise.resolve();
  const existing = pending.get(preset);
  if (existing) return existing;
  const request = (async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}gnm/${GNM_HEAD_PRESETS[preset]}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('GNM head unavailable');
    const buffer = await response.arrayBuffer();
    loaded.set(preset, decodeGnmHead(buffer));
  })().finally(() => pending.delete(preset));
  pending.set(preset, request);
  return request;
}

/** Each rig owns its geometry/material; only immutable CPU arrays are cached. */
export function createGnmHead(raw: unknown): THREE.Mesh | undefined {
  const state = normalizeGnmHead(raw);
  if (!state) return undefined;
  const data = loaded.get(state.characterId ?? state.preset);
  if (!data) return undefined;
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions[0], 3));
  geometry.computeVertexNormals();
  const targets = [...data.positions.slice(1), ...(state.characterId ? openxrLoaded.get(state.characterId) ?? [] : [])];
  geometry.morphAttributes.position = targets.map((positions, i) => {
    const target = new THREE.BufferAttribute(positions, 3);
    target.name = GNM_EXPRESSIONS[i + 1];
    return target;
  });
  // Supply per-expression normals so lighting follows the expression, too.
  geometry.morphAttributes.normal = targets.map(positions => {
    const target = new THREE.BufferGeometry();
    target.setIndex(new THREE.BufferAttribute(data.indices, 1));
    target.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    target.computeVertexNormals();
    const normals = target.getAttribute('normal') as THREE.BufferAttribute;
    target.dispose();
    return normals;
  });
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#bdb8b0', roughness: 0.82, side: THREE.DoubleSide }));
  mesh.name = `gnm-${state.preset}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  updateGnmExpression(mesh, state);
  return mesh;
}

export function updateGnmExpression(mesh: THREE.Mesh | undefined, raw: unknown): void {
  const state = normalizeGnmHead(raw);
  if (!state || !mesh?.morphTargetInfluences) return;
  mesh.morphTargetInfluences.fill(0);
  if (state.openxrWeights) { state.openxrWeights.forEach((weight, i) => { if (i + 3 < mesh.morphTargetInfluences!.length) mesh.morphTargetInfluences![i + 3] = weight; }); return; }
  const index = GNM_EXPRESSIONS.indexOf(state.expression) - 1;
  if (index >= 0) mesh.morphTargetInfluences[index] = state.intensity;
}

export function headKey(raw: unknown): string | undefined {
  const state = normalizeGnmHead(raw);
  return state?.characterId ?? state?.preset;
}

export function applyGnmPerformance(mesh: THREE.Mesh | undefined, weights: number[]): void {
  if (!mesh?.morphTargetInfluences || weights.length !== 68 || !weights.every(n => Number.isFinite(n) && n >= 0 && n <= 1) || mesh.morphTargetInfluences.length !== 71) return;
  mesh.morphTargetInfluences.fill(0);
  weights.forEach((weight, i) => { mesh.morphTargetInfluences![i + 3] = weight; });
}
