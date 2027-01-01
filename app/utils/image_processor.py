"""Image resizing, format conversion, EXIF normalization, and quality settings helpers."""

import io
import logging
import math
from typing import Any, Dict, Optional, Tuple

from PIL import Image, ImageOps

logger = logging.getLogger("image_processor")

SUPPORTED_IMAGE_FORMATS = {
    "image/webp": "WEBP",
    "image/jpeg": "JPEG",
    "image/png": "PNG",
    "image/avif": "AVIF",
}

MIN_IMAGE_WIDTH = 100
MAX_IMAGE_WIDTH = 4000
MIN_IMAGE_QUALITY = 10
MAX_IMAGE_QUALITY = 100
THUMB_MAX_WIDTH = 320
THUMB_QUALITY = 78
_MAX_IMAGE_PIXELS = 40_000_000
Image.init()
_AVIF_SUPPORTED = "AVIF" in Image.SAVE
# Untrusted bytes only reach these decoders, not every format Pillow can parse.
SAFE_INPUT_FORMATS = tuple(
    fmt for fmt in ("JPEG", "PNG", "WEBP", "GIF", "AVIF") if fmt in Image.OPEN
)


def process_image(
    image_data: bytes,
    target_width: int = 800,
    target_format: str = "image/webp",
    quality: int = 85,
) -> Tuple[bytes, str]:
    """
    Resize, normalize orientation, convert color mode, and encode an image.

    Raises ``ValueError`` when ``image_data`` is invalid or ``target_format`` is unsupported.
    """
    if not image_data:
        raise ValueError("Image data is empty")

    if target_format not in SUPPORTED_IMAGE_FORMATS:
        raise ValueError(f"Unsupported image format: {target_format}")

    pil_format = SUPPORTED_IMAGE_FORMATS[target_format]
    if pil_format == "AVIF" and not _AVIF_SUPPORTED:
        pil_format = "WEBP"
        target_format = "image/webp"
    clamped_width = max(16, min(4096, int(target_width)))
    clamped_quality = max(10, min(100, int(quality)))

    try:
        with Image.open(io.BytesIO(image_data), formats=SAFE_INPUT_FORMATS) as raw_img:
            if raw_img.width * raw_img.height > _MAX_IMAGE_PIXELS:
                raise ValueError("Image dimensions exceed maximum allowed size")
            img = ImageOps.exif_transpose(raw_img)
            img.load()
    except ValueError:
        raise
    except Exception as exc:
        logger.error("Image decode failed: %s", exc)
        raise ValueError("Invalid or corrupted image file") from exc

    if img.width > clamped_width:
        ratio = clamped_width / img.width
        new_height = max(1, int(round(img.height * ratio)))
        img = img.resize((clamped_width, new_height), Image.Resampling.LANCZOS)

    if pil_format == "JPEG":
        if img.mode in ("RGBA", "LA") or (
            img.mode == "P" and "transparency" in img.info
        ):
            rgba = img.convert("RGBA")
            background = Image.new("RGB", rgba.size, (9, 9, 11))
            background.paste(rgba, mask=rgba.split()[3])
            img = background
        elif img.mode != "RGB":
            img = img.convert("RGB")
    elif img.mode not in ("RGB", "RGBA"):
        has_alpha = "A" in img.getbands() or (
            img.mode == "P" and "transparency" in img.info
        )
        img = img.convert("RGBA" if has_alpha else "RGB")

    out = io.BytesIO()
    if pil_format == "PNG":
        img.save(out, format="PNG", optimize=True)
    elif pil_format == "JPEG":
        img.save(out, format="JPEG", quality=clamped_quality, optimize=True)
    else:
        img.save(out, format=pil_format, quality=clamped_quality)

    return out.getvalue(), target_format


def get_image_dimensions(image_data: bytes) -> Tuple[Optional[int], Optional[int]]:
    """Return ``(width, height)`` of an encoded image, or ``(None, None)`` on error."""
    if not image_data:
        return None, None
    try:
        with Image.open(io.BytesIO(image_data), formats=SAFE_INPUT_FORMATS) as img:
            return int(img.width), int(img.height)
    except Exception:
        return None, None


def generate_thumbnail(
    image_data: bytes,
    max_width: int = THUMB_MAX_WIDTH,
    quality: int = THUMB_QUALITY,
) -> Tuple[bytes, str]:
    """Generate a compact WebP thumbnail (max ``max_width`` px wide) from cover bytes."""
    return process_image(
        image_data,
        target_width=max_width,
        target_format="image/webp",
        quality=quality,
    )


def get_default_image_settings(config: Dict[str, Any]) -> Tuple[int, str, int]:
    """Extract normalized ``(width, mime_format, quality_percent)`` from app config."""
    img_settings = config.get("appSettings", {}).get("imageSettings", {})
    if not isinstance(img_settings, dict):
        img_settings = {}

    try:
        width = max(
            MIN_IMAGE_WIDTH, min(MAX_IMAGE_WIDTH, int(img_settings.get("width", 800)))
        )
    except (TypeError, ValueError):
        width = 800

    target_format = img_settings.get("format", "image/webp")
    if target_format not in SUPPORTED_IMAGE_FORMATS:
        target_format = "image/webp"

    quality_raw = img_settings.get("quality", 0.85)
    try:
        quality_num = float(quality_raw)
        if not math.isfinite(quality_num):
            quality_num = 0.85
    except (TypeError, ValueError):
        quality_num = 0.85

    if 0 < quality_num < 1.0:
        quality = int(round(quality_num * 100))
    else:
        quality = int(round(quality_num))

    quality = max(MIN_IMAGE_QUALITY, min(MAX_IMAGE_QUALITY, quality))
    return width, target_format, quality
