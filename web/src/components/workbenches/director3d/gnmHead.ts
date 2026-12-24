import * as THREE from 'three';
import { useEffect, useState } from 'react';
import type { Stage3DActor } from '@shared/types';
import { decodeGnmHead, GNM_HEAD_PRESETS, GNM_EXPRESSIONS, normalizeGnmHead, type GnmHeadState } from '@shared/gnm-head';

type HeadData = ReturnType<typeof decodeGnmHead>;
const loaded = new Map<string, HeadData>();
const pending = new Map<string, Promise<void>>();

export function useGnmHeads(actors: Stage3DActor[] = []) {
  const key = [...new Set(actors.map(a => normalizeGnmHead(a.gnmHead)?.preset).filter(Boolean))].sort().join(',');
  const [result, setResult] = useState({ key: '', error: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const presets = key ? key.split(',') as GnmHeadState['preset'][] : [];
    void Promise.all(presets.map(loadGnmHead)).then(() => {
      if (!cancelled) setResult({ key, error: false });
    }, () => {
      if (!cancelled) setResult({ key, error: true });
    });
    return () => { cancelled = true; };
  }, [key, attempt]);
  return {
    ready: !key || (result.key === key && !result.error),
    error: result.key === key && result.error,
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
  const data = loaded.get(state.preset);
  if (!data) return undefined;
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions[0], 3));
  geometry.computeVertexNormals();
  geometry.morphAttributes.position = data.positions.slice(1).map((positions, i) => {
    const target = new THREE.BufferAttribute(positions, 3);
    target.name = GNM_EXPRESSIONS[i + 1];
    return target;
  });
  // Supply per-expression normals so lighting follows the expression, too.
  geometry.morphAttributes.normal = data.positions.slice(1).map(positions => {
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
  const index = GNM_EXPRESSIONS.indexOf(state.expression) - 1;
  if (index >= 0) mesh.morphTargetInfluences[index] = state.intensity;
}
