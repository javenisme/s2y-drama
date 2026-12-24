"""Verify the exact upstream fix before executing its tiny arithmetic regression.

Upstream: Pillow PR10641, MIT-CMU. No local version rewriting or CVE waiver.
This standalone check deliberately does not import the worker's module blocker.
"""
import hashlib
import importlib.metadata
import json
from pathlib import Path

COMMIT = 'f1d7ae17507a9131ee5f7599dd045a6ef4d40e08'
dist = importlib.metadata.distribution('pillow')
provenance = json.loads(dist.read_text('direct_url.json') or '{}')
assert dist.version == '13.1.0.dev0', 'Require the unchanged upstream source version'
assert provenance.get('url') == 'https://github.com/python-pillow/Pillow.git'
assert provenance.get('vcs_info', {}).get('commit_id') == COMMIT
assert provenance['vcs_info'].get('requested_revision') == COMMIT
# Only the fixed, provenance-checked build reaches the regression operations.
from PIL import Image, ImageMath, _imagingmath
minimum = Image.new('I', (1, 1), -(2**31))
negative = Image.new('I', (1, 1), -1)
division = ImageMath.lambda_eval(lambda args: args['a'] / args['b'], a=minimum, b=negative).getpixel((0, 0))
modulo = ImageMath.lambda_eval(lambda args: args['a'] % args['b'], a=minimum, b=negative).getpixel((0, 0))
assert division == -(2**31) and modulo == 0
extension = Path(_imagingmath.__file__)
print(json.dumps({'package': 'pillow', 'version': dist.version, 'upstreamCommit': COMMIT,
    'sourceUrl': provenance['url'], 'nativeExtensionSha256': hashlib.sha256(extension.read_bytes()).hexdigest(),
    'int32MinDivideNegativeOne': division, 'int32MinModuloNegativeOne': modulo,
    'regressionPassed': True, 'localVersionRewritten': False}))
