"""Build-time model staging: production photo processing must be offline."""
import hashlib
import json
import os
import numpy as np
from gnm.shape.conversion.openxr import openxr_conversion
from pathlib import Path
from gnm.shape import gnm_numpy
from gnm.prediction.models import catalog
from gnm.prediction.predictors import gmr, landmarks
version, variant = gnm_numpy.GNMMajorVersion.V4, gnm_numpy.GNMVariant.HEAD
landmarks.LandmarkModel.from_remote(version=version, variant=variant, preset=catalog.LandmarkModelPreset.EDGE_XXS)
gmr.GMRModel.from_remote(version=version, variant=variant, preset=catalog.GMRModelPreset.VIT_LARGE)
gnm_numpy.GNM.from_remote(version=version, variant=variant)
gnm_numpy.GNM.from_remote(version=version, variant=gnm_numpy.GNMVariant.OPENXR_HEAD)
openxr_conversion.OpenXRConversion(version).pca_to_openxr(np.zeros(383, dtype=np.float32))
root = Path(os.environ['GNM_CACHE_DIR'])
manifest = {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob('*') if p.is_file()}
(root / 'asset-sha256.json').write_text(json.dumps(manifest, indent=2))
