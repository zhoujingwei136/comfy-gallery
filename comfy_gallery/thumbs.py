"""缩略图生成与缓存清理。"""
from __future__ import annotations

import hashlib
import os
import re
import threading
import time
from pathlib import Path

from . import index, paths, util
from .deps import Image, ImageOps, PIL_OK
from .state import LOCK as _lock, STATE

_thumb_lock = threading.BoundedSemaphore(4)
_cleanup_lock = threading.Lock()
_THUMB_NAME_RE = re.compile(r"^([0-9a-f]{12})-([0-9a-f]{28})(?:-w(\d+))?\.webp$")


def thumb_file(root: str, name: str, entry: dict, width: int) -> Path:
    raw = f"{root}|{name}|{entry['mtime']}|{entry['size']}|{width}"
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:28]
    # 默认宽度沿用旧文件名以复用已有缓存；其他宽度带后缀，清理时可据此还原宽度。
    suffix = "" if width == paths.THUMB_WIDTH_DEFAULT else f"-w{width}"
    return paths.THUMB_DIR / f"{util.root_tag(root)}-{digest}{suffix}.webp"


def _thumb_width_from_name(filename: str) -> int | None:
    match = _THUMB_NAME_RE.match(filename)
    if not match:
        return None
    if match.group(3) is None:
        return paths.THUMB_WIDTH_DEFAULT
    width = int(match.group(3))
    if paths.THUMB_WIDTH_MIN <= width <= paths.THUMB_WIDTH_MAX:
        return width
    return None


def make_thumb(src: Path, dest: Path, width: int, ws_id: str) -> bool:
    if not PIL_OK:
        return False
    with _thumb_lock:
        if dest.exists() and dest.stat().st_size > 0:
            return True
        try:
            paths.THUMB_DIR.mkdir(parents=True, exist_ok=True)
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im)
                if getattr(im, "is_animated", False):
                    im.seek(0)
                im = im.convert("RGB") if im.mode not in ("RGB", "L") else im
                im.thumbnail((width, width * 6), Image.LANCZOS)
                tmp = dest.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
                im.save(tmp, "WEBP", quality=82, method=4)
                tmp.replace(dest)
        except Exception:
            return False

    # 大量首次浏览时也能周期性触发容量检查
    with _lock:
        STATE["thumbs_since_cleanup"] = STATE.get("thumbs_since_cleanup", 0) + 1
        due = STATE["thumbs_since_cleanup"] >= 40
        if due:
            STATE["thumbs_since_cleanup"] = 0
    if due:
        maybe_auto_cleanup(ws_id)
    return True


def cache_info() -> dict:
    count = 0
    thumb_bytes = 0
    if paths.THUMB_DIR.is_dir():
        for path in paths.THUMB_DIR.glob("*.webp"):
            try:
                st = path.stat()
            except OSError:
                continue
            count += 1
            thumb_bytes += st.st_size
    index_bytes = 0
    if paths.INDEX_DIR.is_dir():
        for path in paths.INDEX_DIR.glob("*.json"):
            try:
                index_bytes += path.stat().st_size
            except OSError:
                continue
    return {
        "dir": str(paths.CACHE_DIR),
        "thumb_dir": str(paths.THUMB_DIR),
        "thumb_count": count,
        "thumb_bytes": thumb_bytes,
        "index_bytes": index_bytes,
        "total_bytes": thumb_bytes + index_bytes,
        "limit_bytes": paths.THUMB_CACHE_MAX,
        "target_bytes": paths.THUMB_CACHE_TARGET,
        "last_cleanup": STATE.get("last_cleanup", 0),
    }


def cleanup_thumbs(ws_id: str | None = None) -> dict:
    """删除孤儿缩略图；超过上限时按最久未访问删除到目标大小。

    缩略图文件名带根目录标签，孤儿清理只处理指定工作区（或所有已注册工作区），
    不会误删其他工作区的缩略图；已注销工作区的缩略图会被直接清理。
    """
    with _cleanup_lock:
        paths.THUMB_DIR.mkdir(parents=True, exist_ok=True)
        targets: dict[str, tuple[str, list[dict]]] = {}
        with _lock:
            ids = [ws_id] if ws_id else list(STATE["order"])
            roots = [
                (wid, STATE["workspaces"][wid]["root"])
                for wid in ids
                if wid in STATE["workspaces"]
            ]
            known_tags = {
                util.root_tag(STATE["workspaces"][wid]["root"])
                for wid in STATE["order"]
                if wid in STATE["workspaces"]
            }
        for wid, root in roots:
            rt = index.runtime(wid)
            with rt["lock"]:
                entries = list(rt["entries"])
                scan_ok = rt.get("scan_ok", False)
            if not scan_ok:
                # 目录暂时不可读时保守跳过，避免误删稍后还能用的缩略图
                continue
            targets[util.root_tag(root)] = (root, entries)

        valid_names: dict[tuple[str, int], set[str]] = {}

        def known_names(tag: str, width: int) -> set[str]:
            key = (tag, width)
            names = valid_names.get(key)
            if names is None:
                root, entries = targets[tag]
                names = {
                    thumb_file(root, e["name"], e, width).name
                    for e in entries
                }
                valid_names[key] = names
            return names

        removed = 0
        freed = 0
        keep: list[tuple[float, int, Path]] = []

        for path in paths.THUMB_DIR.glob("*.webp"):
            try:
                st = path.stat()
            except OSError:
                continue
            # 文件名形如 <根目录标签>-<摘要>.webp 或 <根目录标签>-<摘要>-w<宽>.webp：
            # 未注册工作区的标签直接清理；已注册工作区只删除扫描成功后的孤儿，
            # 并按文件名中的宽度校验对应宽度的缩略图，避免误删非默认宽度缓存。
            tag, sep, _digest = path.name.partition("-")
            if sep and tag in targets:
                width = _thumb_width_from_name(path.name)
                removable = width is None or path.name not in known_names(tag, width)
            else:
                removable = bool(sep) and tag not in known_tags
            if removable:
                try:
                    path.unlink()
                    removed += 1
                    freed += st.st_size
                    continue
                except OSError:
                    pass
            keep.append((max(st.st_atime, st.st_mtime), st.st_size, path))

        total = sum(item[1] for item in keep)
        if total > paths.THUMB_CACHE_MAX:
            keep.sort(key=lambda item: item[0])
            for _used, size, path in keep:
                if total <= paths.THUMB_CACHE_TARGET:
                    break
                try:
                    path.unlink()
                    total -= size
                    removed += 1
                    freed += size
                except OSError:
                    pass

        with _lock:
            STATE["last_cleanup"] = time.time()
            STATE["thumbs_since_cleanup"] = 0
        info = cache_info()
        info.update({"removed": removed, "freed_bytes": freed})
        return info


def maybe_auto_cleanup(ws_id: str) -> None:
    now = time.time()
    if now - STATE.get("last_cleanup", 0) >= paths.CLEAN_INTERVAL:
        try:
            cleanup_thumbs(ws_id)
        except Exception:
            pass
