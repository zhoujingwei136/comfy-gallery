"""可选第三方依赖的检测。"""
from __future__ import annotations

try:
    from PIL import Image, ImageOps

    PIL_OK = True
except Exception:  # pragma: no cover - Pillow 为可选依赖
    Image = None  # type: ignore[assignment]
    ImageOps = None  # type: ignore[assignment]
    PIL_OK = False
