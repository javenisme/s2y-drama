"""Bake a small, reproducible GNM Head palette for the browser director.

Run with Python 3.12+ and google-gnm installed. No user images are processed.
The browser receives meshes only, never the full statistical model weights.
"""
import hashlib
import json
import subprocess
from pathlib import Path

import numpy as np
from gnm.shape import gnm_numpy, semantic_sampler

SOURCE_COMMIT = '69a73d4e70c0daacdb2af9e71cc8e52260868781'
source_root = Path(gnm_numpy.__file__).resolve().parents[2]
actual_commit = subprocess.check_output(['git', '-C', str(source_root), 'rev-parse', 'HEAD'], text=True).strip()
if actual_commit != SOURCE_COMMIT:
    raise RuntimeError('Review and pin the GNM source before regenerating browser assets')

OUT = Path(__file__).resolve().parents[1] / 'web/public/gnm'
OUT.mkdir(parents=True, exist_ok=True)
model = gnm_numpy.GNM.from_remote(
    version=gnm_numpy.GNMMajorVersion.V4, variant=gnm_numpy.GNMVariant.HEAD)
sampler = semantic_sampler.ExpressionSampler()
expressions = [np.zeros(model.expression_dim)] + [
    sampler.sample_expression(label, num_samples=1, rng=np.random.default_rng(24))[0]
    for label in [semantic_sampler.Expression.HAPPY,
                  semantic_sampler.Expression.SURPRISE,
                  semantic_sampler.Expression.WINK_LEFT]]
manifest = {'format': 'dispike-gnm-head-v1', 'model': 'GNM Head v4',
            'sourceCommit': SOURCE_COMMIT,
            'license': 'Apache-2.0', 'expressions': ['neutral', 'happy', 'surprise', 'wink'],
            'vertices': int(model.template_vertex_positions.shape[0]),
            'triangles': int(model.triangles.shape[0]), 'presets': {}}
for preset, seed in [('head-a', 0), ('head-b', 17), ('head-c', 42)]:
    identity = np.zeros(model.identity_dim) if seed == 0 else np.random.default_rng(seed).normal(0, 0.6, model.identity_dim)
    meshes = []
    for expression in expressions:
        vertices = model(identity=identity, expression=expression)
        # GNM is meter-scale, +Z facing. Drama is +X facing; put neck at pivot.
        vertices = np.stack([vertices[:, 2], vertices[:, 1] - 0.11, -vertices[:, 0]], axis=-1)
        assert np.isfinite(vertices).all()
        meshes.append(vertices.astype('<f4').tobytes())
    assert model.triangles.max() < 65536
    binary = b''.join(meshes) + model.triangles.astype('<u2').tobytes()
    digest = hashlib.sha256(binary).hexdigest()
    name = f'{preset}-{digest[:12]}.bin'
    (OUT / name).write_bytes(binary)
    manifest['presets'][preset] = {'file': name, 'sha256': digest,
                                  'bytes': len(binary), 'seed': seed,
                                  'identity': identity.tolist()}
(OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({k: {'file': v['file'], 'bytes': v['bytes']} for k, v in manifest['presets'].items()}))
