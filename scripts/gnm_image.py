"""Restricted image boundary shared by the isolated GNM workers.

CVE-2026-137940 has no patched PyPI release in the reviewed advisory.
Do not load its ImageMath extension in a worker handling uploaded content.
This is path isolation, not a waiver of the dependency advisory.
"""
import sys
from pathlib import Path

for module in ('PIL.ImageMath', 'PIL._imagingmath'):
    if sys.modules.get(module) is not None:
        raise RuntimeError('Unsafe image processing module already loaded')
    sys.modules[module] = None  # Python imports fail closed, including transitive imports.

import numpy as np
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 16_000_000


def load_rgb(source: Path) -> np.ndarray:
    with source.open('rb') as stream:
        header = stream.read(16)
    if not (header.startswith(b'\xff\xd8\xff') or header.startswith(b'\x89PNG\r\n\x1a\n')):
        raise ValueError('Only JPEG/PNG signatures allowed')
    with Image.open(source, formats=('JPEG', 'PNG')) as original:
        if original.width * original.height > 16_000_000:
            raise ValueError('Image too large')
        image = ImageOps.exif_transpose(original).convert('RGB')
        image.thumbnail((1600, 1600))
        return np.asarray(image)
