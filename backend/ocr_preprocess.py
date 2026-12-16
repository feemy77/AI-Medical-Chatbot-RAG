"""Bounded, in-memory preprocessing for local OCR; no file or report logging."""
import io
import warnings
from PIL import Image, ImageEnhance, ImageOps, UnidentifiedImageError

MAX_PIXELS = 20_000_000

def preprocess_ocr_image(raw: bytes) -> bytes:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as original:
                if original.format not in ('JPEG', 'PNG'):
                    raise ValueError('Unsupported image format')
                width, height = original.size
                if not width or not height or width * height > MAX_PIXELS:
                    raise ValueError('Image dimensions exceed the limit')
                image = ImageOps.exif_transpose(original).convert('L')
                # Preserve all pixels and layout; do not remove colored markings or
                # threshold aggressively, as this can erase decimal points.
                image = ImageOps.autocontrast(image, cutoff=1)
                image = ImageEnhance.Contrast(image).enhance(1.15)
                longest = max(image.size)
                scale = min(2.0, 2200 / longest) if longest < 1600 else min(1.0, 2600 / longest)
                if scale != 1:
                    image = image.resize((max(1,round(image.width*scale)),max(1,round(image.height*scale))), Image.Resampling.LANCZOS)
                output = io.BytesIO()
                image.save(output, format='PNG', optimize=True)
                return output.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning) as error:
        raise ValueError('Invalid or oversized image') from error
