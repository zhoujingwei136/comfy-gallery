"""图片目录扫描、元数据索引与工作区运行时状态。"""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

from . import comfy_meta, paths, png, workspace
from .deps import Image, PIL_OK
from .state import LOCK as _lock, STATE

_index_flush_lock = threading.Lock()


def _empty_runtime() -> dict:
    return {
        "entries": [],
        "by_name": {},
        "cache": {},
        "loaded": False,
        "dirty": False,
        "last_scan": 0.0,
        "scan_ok": False,
        "lock": threading.RLock(),
        "scan_lock": threading.Lock(),
    }


def _load_index_cache(ws_id: str) -> dict:
    try:
        raw = json.loads(paths.index_file(ws_id).read_text("utf-8"))
        entries = raw.get("entries")
        return entries if isinstance(entries, dict) else {}
    except Exception:
        return {}


def _write_index_cache(ws_id: str, cache: dict) -> bool:
    try:
        paths.INDEX_DIR.mkdir(parents=True, exist_ok=True)
        tmp = paths.INDEX_DIR / f"{ws_id}.{os.getpid()}.{threading.get_ident()}.tmp"
        tmp.write_text(
            json.dumps({"entries": cache}, ensure_ascii=False),
            "utf-8",
        )
        tmp.replace(paths.index_file(ws_id))
        return True
    except Exception:
        return False


def runtime(ws_id: str) -> dict:
    """按需加载某个工作区的运行时状态；索引缓存只在首次访问时读一次。"""
    with _lock:
        rt = STATE["runtimes"].get(ws_id)
        if rt is None:
            rt = _empty_runtime()
            STATE["runtimes"][ws_id] = rt
        need_load = not rt["loaded"]
    if need_load:
        # 读索引文件放在全局锁外，避免一个工作区加载时阻塞其他工作区
        cache = _load_index_cache(ws_id)
        with rt["lock"]:
            if not rt["loaded"]:
                rt["cache"] = cache
                rt["loaded"] = True
    return rt


def flush_index_caches() -> None:
    """把已标记 dirty 的索引缓存落盘（由后台线程定时调用，退出时也会调用）。"""
    with _index_flush_lock:
        jobs: list[tuple[str, dict, dict]] = []
        with _lock:
            runtimes = list(STATE["runtimes"].items())
        for ws_id, rt in runtimes:
            with rt["lock"]:
                if rt.get("dirty") and rt.get("loaded"):
                    jobs.append((ws_id, rt, dict(rt["cache"])))
                    rt["dirty"] = False
        for ws_id, rt, cache in jobs:
            if not _write_index_cache(ws_id, cache):
                with rt["lock"]:
                    rt["dirty"] = True


def _image_dims(path: Path) -> tuple[int, int]:
    if not PIL_OK:
        return 0, 0
    try:
        with Image.open(path) as im:
            return int(im.width), int(im.height)
    except Exception:
        return 0, 0


def _build_entry(path: Path, rel: str, st: os.stat_result) -> dict:
    entry = {
        "name": rel,
        "file": path.name,
        "dir": os.path.dirname(rel),
        "size": st.st_size,
        "mtime": int(st.st_mtime * 1000),
        "width": 0,
        "height": 0,
        "model": None,
        "loras": [],
        "sampler": None,
        "scheduler": None,
        "steps": None,
        "cfg": None,
        "seed": None,
        "denoise": None,
        "clip": None,
        "vae": None,
        "positive": "",
        "negative": "",
        "has_prompt": False,
    }

    prompt_json = None
    if path.suffix.lower() == ".png":
        meta = png.read_png(path)
        entry["width"], entry["height"] = meta["width"], meta["height"]
        if meta["prompt"]:
            try:
                prompt_json = json.loads(meta["prompt"])
            except (ValueError, TypeError):
                prompt_json = None
    if not entry["width"] or not entry["height"]:
        entry["width"], entry["height"] = _image_dims(path)

    if prompt_json is not None:
        entry.update(comfy_meta.extract_meta(prompt_json))
        entry["has_prompt"] = True
    return entry


def _scan_locked(ws_id: str, rt: dict, force: bool = False) -> dict:
    """在调用方已持有 rt['scan_lock'] 时执行扫描。"""
    root = workspace.ws_root(ws_id)
    root_path = Path(root)
    with rt["lock"]:
        old_cache_len = len(rt["cache"])
        cache: dict = {} if force else dict(rt["cache"])
    entries: list[dict] = []
    changed = force

    walk_failed = False

    def on_walk_error(_exc):
        nonlocal walk_failed
        walk_failed = True

    scan_ok = False
    if root_path.is_dir():
        root_str = str(root_path)
        for dirpath, dirnames, filenames in os.walk(root_str, onerror=on_walk_error):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            for fname in sorted(filenames):
                if fname.startswith("."):
                    continue
                if os.path.splitext(fname)[1].lower() not in paths.IMAGE_EXTS:
                    continue
                full = os.path.join(dirpath, fname)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                key = full
                cached = cache.get(key)
                if (
                    cached
                    and cached.get("mtime_ns") == st.st_mtime_ns
                    and cached.get("size") == st.st_size
                ):
                    entry = cached.get("data")
                else:
                    entry = None
                if entry is None:
                    rel = os.path.relpath(full, root_str)
                    entry = _build_entry(Path(full), rel, st)
                    cache[key] = {
                        "mtime_ns": st.st_mtime_ns,
                        "size": st.st_size,
                        "data": entry,
                    }
                    changed = True
                entries.append(entry)
        scan_ok = not walk_failed

    entries.sort(key=lambda e: e["name"].lower())
    by_name = {e["name"]: e for e in entries}

    # 只保留当前根目录下的缓存，避免历史路径无限增长
    prefix = str(root_path) + os.sep
    cache = {k: v for k, v in cache.items() if k.startswith(prefix)}

    if len(cache) != old_cache_len:
        changed = True
    with rt["lock"]:
        rt["entries"] = entries
        rt["by_name"] = by_name
        rt["cache"] = cache
        rt["last_scan"] = time.time()
        rt["scan_ok"] = scan_ok
        if changed:
            rt["dirty"] = True
    return {
        "ws": ws_id,
        "root": root,
        "exists": root_path.is_dir(),
        "count": len(entries),
    }


def scan(ws_id: str, force: bool = False) -> dict:
    rt = runtime(ws_id)
    # 同一个工作区的扫描串行执行；构建索引时只持有工作区自己的扫描锁，
    # 不阻塞其他工作区，也不阻塞读取缩略图/查看器所需的旧索引。
    with rt["scan_lock"]:
        return _scan_locked(ws_id, rt, force=force)


def ensure_scanned(ws_id: str) -> dict | None:
    """仅在某个工作区从未扫描过时补一次扫描；已有索引直接复用。

    用于标注保存、相簿成员校验等写操作校验图片是否存在，避免高频触发全目录扫描。
    """
    rt = runtime(ws_id)
    root = workspace.ws_root(ws_id)
    with rt["lock"]:
        scanned = bool(rt.get("last_scan"))
        if scanned:
            return {
                "ws": ws_id,
                "root": root,
                "exists": Path(root).is_dir(),
                "count": len(rt["entries"]),
                "skipped": True,
            }
    return scan(ws_id)


def ensure_fresh(ws_id: str, max_age: float | None = None) -> dict:
    """短时间内复用最近一次扫描结果，避免频繁全目录 os.walk。

    ``max_age`` 为 None 时使用 ``paths.SCAN_FRESH_SECONDS``；显式刷新应直接调用
    ``scan()``。即使在这里跳过扫描，也会返回当前的摘要信息。
    """
    rt = runtime(ws_id)
    if max_age is None:
        max_age = paths.SCAN_FRESH_SECONDS
    root = workspace.ws_root(ws_id)
    with rt["scan_lock"]:
        with rt["lock"]:
            last = float(rt.get("last_scan") or 0.0)
            if max_age > 0 and last and (time.time() - last) < max_age:
                return {
                    "ws": ws_id,
                    "root": root,
                    "exists": Path(root).is_dir(),
                    "count": len(rt["entries"]),
                    "skipped": True,
                }
        return _scan_locked(ws_id, rt, force=False)


def entry_for(ws_id: str, name: str) -> dict | None:
    rt = runtime(ws_id)
    with rt["lock"]:
        return rt["by_name"].get(name)


def dir_mtime(root: str) -> int:
    try:
        return os.stat(root).st_mtime_ns
    except OSError:
        return 0
