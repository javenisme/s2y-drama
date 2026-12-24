"""GNM v4 photo fit. Source is owned/deleted by the calling job, never logged.
Uses google-gnm Apache-2.0 at 69a73d4e70c0daacdb2af9e71cc8e52260868781.
Exports the same meter-scale browser format as export-gnm-heads.py.
"""
import json
import sys
import os
import urllib.request
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps

if os.environ.get('GNM_OFFLINE') == '1':
    def offline(*args, **kwargs):
        raise RuntimeError('Model cache unavailable; runtime downloads disabled')
    urllib.request.urlopen = offline

Image.MAX_IMAGE_PIXELS = 16_000_000
source, output = Path(sys.argv[1]), Path(sys.argv[2])
with source.open('rb') as stream:
    header = stream.read(16)
if not (header.startswith(b'\xff\xd8\xff') or header.startswith(b'\x89PNG\r\n\x1a\n')):
    raise ValueError('Only JPEG/PNG signatures allowed')
with Image.open(source) as original:
    if original.format not in ('JPEG', 'PNG') or original.width * original.height > 16_000_000:
        raise ValueError('Unsupported image')
    image = ImageOps.exif_transpose(original).convert('RGB')
    image.thumbnail((1600, 1600))
    pixels = np.asarray(image)
from gnm.shape import gnm_numpy, semantic_sampler
from gnm.prediction.models import catalog
from gnm.prediction.predictors import gmr, landmarks
from gnm.prediction.predictors.detectors import iterative_detector

version, variant = gnm_numpy.GNMMajorVersion.V4, gnm_numpy.GNMVariant.HEAD
lm = landmarks.LandmarkModel.from_remote(version=version, variant=variant, preset=catalog.LandmarkModelPreset.EDGE_XXS)
boxes = iterative_detector.IterativeDetector(model=lm).predict_from_image(pixels)
if len(boxes) != 1:
    raise ValueError('Exactly one face required')
predictor = gmr.GMRModel.from_remote(version=version, variant=variant, preset=catalog.GMRModelPreset.VIT_LARGE)
prediction = predictor.predict_from_rois([pixels], [predictor.roi_from_box(boxes[0])])
model = gnm_numpy.GNM.from_remote(version=version, variant=variant)
identity = prediction.identity[0]
sampler = semantic_sampler.ExpressionSampler()
expressions = [np.zeros(model.expression_dim)] + [sampler.sample_expression(label, num_samples=1, rng=np.random.default_rng(24))[0] for label in [semantic_sampler.Expression.HAPPY, semantic_sampler.Expression.SURPRISE, semantic_sampler.Expression.WINK_LEFT]]
meshes = []
for expression in expressions:
    v = model(identity=identity, expression=expression)
    v = np.stack([v[:, 2], v[:, 1] - 0.11, -v[:, 0]], axis=-1)
    if v.shape != (17821, 3) or not np.isfinite(v).all() or np.abs(v).max() > 2:
        raise ValueError('Invalid fitted mesh')
    meshes.append(v.astype('<f4').tobytes())
(output / 'head.bin').write_bytes(b''.join(meshes) + model.triangles.astype('<u2').tobytes())
(output / 'parameters.json').write_text(json.dumps({'version': 1, 'model': 'gnm-head-v4', 'sourceCommit': '69a73d4e70c0daacdb2af9e71cc8e52260868781', 'identity': identity.tolist(), 'expression': prediction.expression[0].tolist()}))
# Reuse Google's OpenXR -> PCA conversion, preserving the fitted HEAD identity.
# OPENXR_HEAD has 126 identity coefficients, so copying HEAD's 253 coefficients
# into that model would be incorrect. Only its expression basis is transferred.
from gnm.shape.conversion.openxr import openxr_conversion
openxr_model = gnm_numpy.GNM.from_remote(version=version, variant=gnm_numpy.GNMVariant.OPENXR_HEAD)
converter = openxr_conversion.OpenXRConversion(version, pca_gnm=model, openxr_gnm=openxr_model)
basis = converter.openxr_to_pca(np.eye(openxr_model.expression_dim, dtype=np.float32))
with (output / 'openxr.bin').open('wb') as f:
    for expression in basis:
        v = model(identity=identity, expression=expression)
        v = np.stack([v[:, 2], v[:, 1] - 0.11, -v[:, 0]], axis=-1)
        if v.shape != (17821, 3) or not np.isfinite(v).all() or np.abs(v).max() > 2:
            raise ValueError('Invalid OpenXR mesh')
        f.write(v.astype('<f4').tobytes())
(output / 'openxr.json').write_text(json.dumps({'version': 1, 'names': list(openxr_model.expression_names)}))
# Capture the source photograph's performance in the same canonical 68-channel order.
captured = converter.pca_to_openxr(prediction.expression[0])
mapper_names = converter.output_expression_names
normalize_name = lambda name: name.replace('_', '').lower()
if mapper_names is None or len(mapper_names) != 68:
    raise ValueError('OpenXR mapper channel metadata missing')
indices = {normalize_name(name): i for i, name in enumerate(mapper_names)}
captured = np.asarray([captured[indices[normalize_name(name)]] for name in openxr_model.expression_names])
if not np.isfinite(captured).all():
    raise ValueError('Invalid captured expression')
parameters = json.loads((output / 'parameters.json').read_text())
parameters['capturedOpenXR'] = np.clip(captured, 0, 1).tolist()
(output / 'parameters.json').write_text(json.dumps(parameters))
