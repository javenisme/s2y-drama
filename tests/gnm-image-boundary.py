"""Run with the same Python environment as GNM. No vulnerable operations executed."""
import importlib
import io
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0, '/app/scripts' if Path('/app/scripts/gnm_image.py').exists() else str(Path(__file__).resolve().parents[1] / 'scripts'))
from gnm_image import load_rgb
from PIL import Image

class Boundary(unittest.TestCase):
    def test_vulnerable_modules_cannot_load(self):
        for name in ('PIL.ImageMath', 'PIL._imagingmath'):
            with self.assertRaises(ModuleNotFoundError):
                importlib.import_module(name)

    def test_tiff_even_with_jpeg_extension_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            file = Path(d) / 'safe.jpg'
            Image.new('I', (2, 2)).save(file, format='TIFF')
            with self.assertRaises(ValueError): load_rgb(file)
            data = file.read_bytes()
            file.write_bytes(b'\x89PNG\r\n\x1a\n' + data)
            with self.assertRaises((ValueError, OSError)): load_rgb(file)

    def test_allowed_formats_reach_rgb_without_math(self):
        with tempfile.TemporaryDirectory() as d:
            for fmt in ('PNG', 'JPEG'):
                file = Path(d) / 'source'
                Image.new('RGB', (12, 16), 'red').save(file, format=fmt)
                array = load_rgb(file)
                self.assertEqual(array.shape, (16, 12, 3))
                self.assertEqual(str(array.dtype), 'uint8')
        self.test_vulnerable_modules_cannot_load()

if __name__ == '__main__': unittest.main()
