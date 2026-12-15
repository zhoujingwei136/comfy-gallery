"""读取 PNG 的 IHDR 和文本块（prompt / workflow）。"""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

PNG_SIG = b"\x89PNG\r\n\x1a\n"


def _decode_text(raw: bytes) -> str:
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin-1")


def _text_chunk(ctype: bytes, payload: bytes) -> tuple[str, str]:
    if ctype == b"tEXt":
        key, _, val = payload.partition(b"\x00")
        return key.decode("latin-1"), _decode_text(val)
    if ctype == b"zTXt":
        key, _, rest = payload.partition(b"\x00")
        return key.decode("latin-1"), _decode_text(zlib.decompress(rest[1:]))
    # iTXt
    key, _, rest = payload.partition(b"\x00")
    compressed = bool(rest[0]) if rest else False
    rest = rest[2:]
    _lang, _, rest = rest.partition(b"\x00")
    _translated, _, text = rest.partition(b"\x00")
    if compressed:
        text = zlib.decompress(text)
    return key.decode("latin-1"), _decode_text(text)


def read_png(path: Path) -> dict:
    out = {"width": 0, "height": 0, "prompt": None, "workflow": None}
    try:
        with open(path, "rb") as fh:
            if fh.read(8) != PNG_SIG:
                return out
            while True:
                hdr = fh.read(8)
                if len(hdr) < 8:
                    break
                length, ctype = struct.unpack(">I4s", hdr)
                if ctype == b"IHDR" and length >= 8:
                    data = fh.read(length)
                    out["width"], out["height"] = struct.unpack(">II", data[:8])
                    fh.seek(4, 1)
                elif ctype == b"IEND":
                    break
                elif ctype in (b"tEXt", b"zTXt", b"iTXt"):
                    payload = fh.read(length)
                    fh.seek(4, 1)  # CRC
                    try:
                        key, val = _text_chunk(ctype, payload)
                    except Exception:
                        continue
                    if key in ("prompt", "workflow"):
                        out[key] = val
                else:
                    fh.seek(length + 4, 1)
    except (OSError, struct.error):
        pass
    return out
