"""Extract authorized, silent facial performance from a short local MP4.

Reuse Google's GMR and PCA->OpenXR mapper; do not transfer source identity.
No audio is decoded or used. Never follow media URLs or infer missing faces.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import urllib.request
import numpy as np
from gnm_image import load_rgb

source, output = Path(sys.argv[1]), Path(sys.argv[2])
with source.open('rb') as stream:
    if stream.read(12)[4:8] != b'ftyp':
        raise ValueError('MP4 required')
probe = subprocess.run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-f', 'mov', '-select_streams', 'v:0', '-show_entries',
    'format=duration:stream=width,height', '-of', 'json', str(source)],
    capture_output=True, check=True, timeout=10)
info = json.loads(probe.stdout)
duration = float(info['format']['duration'])
video = info['streams'][0]
if not np.isfinite(duration) or not 0.2 <= duration <= 10 or not (0 < video['width'] <= 1920 and 0 < video['height'] <= 1920 and video['width'] * video['height'] <= 1920 * 1080):
    raise ValueError('Use a single-face MP4 up to 10 seconds and 1080p')
subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '2',
    '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-i', str(source),
    '-map', '0:v:0', '-an', '-sn', '-dn', '-t', '10',
    '-vf', 'fps=5,scale=640:640:force_original_aspect_ratio=decrease',
    '-frames:v', '50', '-threads', '2', str(output / 'frame-%03d.png')],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=30)
frames = sorted(output.glob('frame-*.png'))
if not 2 <= len(frames) <= 50:
    raise ValueError('Not enough facial frames')
if os.environ.get('GNM_OFFLINE') == '1':
    def offline(*args, **kwargs):
        raise RuntimeError('Runtime downloads disabled')
    urllib.request.urlopen = offline
from gnm.shape import gnm_numpy
from gnm.shape.conversion.openxr import openxr_conversion
from gnm.prediction.models import catalog
from gnm.prediction.predictors import gmr, landmarks
from gnm.prediction.predictors.detectors import iterative_detector

version, variant = gnm_numpy.GNMMajorVersion.V4, gnm_numpy.GNMVariant.HEAD
lm = landmarks.LandmarkModel.from_remote(version=version, variant=variant, preset=catalog.LandmarkModelPreset.EDGE_XXS)
detector = iterative_detector.IterativeDetector(model=lm)
predictor = gmr.GMRModel.from_remote(version=version, variant=variant, preset=catalog.GMRModelPreset.VIT_LARGE)
model = gnm_numpy.GNM.from_remote(version=version, variant=variant)
openxr_model = gnm_numpy.GNM.from_remote(version=version, variant=gnm_numpy.GNMVariant.OPENXR_HEAD)
converter = openxr_conversion.OpenXRConversion(version, pca_gnm=model, openxr_gnm=openxr_model)
normalize = lambda name: name.replace('_', '').lower()
result = []
for i, frame in enumerate(frames):
    pixels = load_rgb(frame)
    boxes = detector.predict_from_image(pixels)
    if len(boxes) != 1:
        raise ValueError('Exactly one visible face required in every sampled frame')
    prediction = predictor.predict_from_rois([pixels], [predictor.roi_from_box(boxes[0])])
    weights = converter.pca_to_openxr(prediction.expression[0])
    names = converter.output_expression_names
    if names is None or len(names) != 68:
        raise ValueError('Missing channel mapping')
    indices = {normalize(name): j for j, name in enumerate(names)}
    weights = np.asarray([weights[indices[normalize(name)]] for name in openxr_model.expression_names])
    if not np.isfinite(weights).all():
        raise ValueError('Invalid performance')
    result.append({'time': i / 5, 'weights': np.clip(weights, 0, 1).tolist()})
(output / 'performance.json').write_text(json.dumps({'version': 1, 'names': list(openxr_model.expression_names), 'frames': result}))
