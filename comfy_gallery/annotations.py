"""收藏 / 评分 / 标签：内存缓存与延迟写盘。"""
from __future__ import annotations

import json
import os
import threading

from . import paths

_annotations_lock = threading.RLock()
_annotations_flush_lock = threading.Lock()
_annotations_cache = {
    "loaded": False,
    "data": {"version": 1, "roots": {}},
    "dirty": False,
    "epoch": 0,
}


class AnnotationsReloaded(Exception):
    """客户端持有的标注版本已过期（服务端刚重新加载过标注文件）。"""


def _read_annotations_file() -> dict:
    try:
        raw = json.loads(paths.ANNOTATIONS_PATH.read_text("utf-8"))
    except Exception:
        raw = {}
    roots = raw.get("roots") if isinstance(raw, dict) else None
    if not isinstance(roots, dict):
        roots = {}
    return {"version": 1, "roots": roots}


def _annotations_data_locked() -> dict:
    if not _annotations_cache["loaded"]:
        _annotations_cache["data"] = _read_annotations_file()
        _annotations_cache["loaded"] = True
    return _annotations_cache["data"]


def _annotations_for_root_locked(root: str) -> dict:
    root_map = _annotations_data_locked()["roots"].get(root)
    if not isinstance(root_map, dict):
        return {}
    return {
        name: ann
        for name, ann in root_map.items()
        if isinstance(name, str) and isinstance(ann, dict)
    }


def annotations_for_root(root: str) -> dict:
    with _annotations_lock:
        return _annotations_for_root_locked(root)


def snapshot_for_root(root: str) -> tuple[dict, int]:
    """同时返回某个目录的标注和当前版本号，避免读到新版本号配旧数据。"""
    with _annotations_lock:
        return _annotations_for_root_locked(root), _annotations_cache["epoch"]


def snapshot_roots(roots) -> tuple[dict, int]:
    """一次加锁返回多个目录的标注和版本号，供跨工作区相簿使用。"""
    with _annotations_lock:
        return (
            {root: _annotations_for_root_locked(root) for root in roots},
            _annotations_cache["epoch"],
        )


def current_epoch() -> int:
    with _annotations_lock:
        return _annotations_cache["epoch"]


def flush_annotations() -> None:
    """把内存中的标注写回文件；多次连续修改会合并，最多延迟约 1 秒。"""
    with _annotations_flush_lock:
        with _annotations_lock:
            if not _annotations_cache["loaded"] or not _annotations_cache["dirty"]:
                return
            text = json.dumps(_annotations_cache["data"], ensure_ascii=False, indent=2)
            _annotations_cache["dirty"] = False
        try:
            tmp = paths.ANNOTATIONS_PATH.with_name(
                f"{paths.ANNOTATIONS_PATH.name}.{os.getpid()}.{threading.get_ident()}.tmp"
            )
            tmp.write_text(text, "utf-8")
            tmp.replace(paths.ANNOTATIONS_PATH)
        except OSError:
            try:
                tmp.unlink()
            except OSError:
                pass
            with _annotations_lock:
                _annotations_cache["dirty"] = True


def reload_annotations() -> dict:
    """从磁盘重新读取标注；尚未写入的内存改动会被丢弃。"""
    with _annotations_flush_lock:
        with _annotations_lock:
            data = _read_annotations_file()
            _annotations_cache["data"] = data
            _annotations_cache["loaded"] = True
            _annotations_cache["dirty"] = False
            _annotations_cache["epoch"] += 1
            roots = data["roots"]
            count = sum(
                len(items)
                for items in roots.values()
                if isinstance(items, dict)
            )
            return {
                "ok": True,
                "roots": len(roots),
                "count": count,
                "epoch": _annotations_cache["epoch"],
            }


def normalize_annotation(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    favorite = bool(raw.get("favorite"))
    try:
        rating = int(raw.get("rating") or 0)
    except (TypeError, ValueError):
        rating = 0
    rating = max(0, min(5, rating))

    tags: list[str] = []
    seen: set[str] = set()
    raw_tags = raw.get("tags")
    if isinstance(raw_tags, list):
        for item in raw_tags:
            if not isinstance(item, str):
                continue
            tag = item.strip().lstrip("#").strip()[:32]
            if not tag:
                continue
            key = tag.casefold()
            if key in seen:
                continue
            seen.add(key)
            tags.append(tag)
            if len(tags) >= 20:
                break

    if not favorite and rating == 0 and not tags:
        return None
    return {"favorite": favorite, "rating": rating, "tags": tags}


def set_annotation(root: str, name: str, raw, expected_epoch: int | None = None) -> dict | None:
    annotation = normalize_annotation(raw)
    with _annotations_lock:
        if expected_epoch is not None and expected_epoch != _annotations_cache["epoch"]:
            raise AnnotationsReloaded()
        data = _annotations_data_locked()
        root_map = data["roots"].get(root)
        if not isinstance(root_map, dict):
            root_map = {}
            data["roots"][root] = root_map
        if annotation is None:
            root_map.pop(name, None)
        else:
            root_map[name] = annotation
        if not root_map:
            data["roots"].pop(root, None)
        _annotations_cache["dirty"] = True
    return annotation


def set_annotations_batch(
    entries,
    expected_epoch: int | None = None,
) -> list[dict | None]:
    """一次写入多条标注。

    entries 为 (root, name, raw) 序列。所有条目共用一次 epoch 校验，
    并在同一个锁内完成修改，避免批量操作只成功一部分。
    """
    prepared = [
        (root, name, normalize_annotation(raw))
        for root, name, raw in entries
    ]
    with _annotations_lock:
        if expected_epoch is not None and expected_epoch != _annotations_cache["epoch"]:
            raise AnnotationsReloaded()
        if not prepared:
            return []
        data = _annotations_data_locked()
        result: list[dict | None] = []
        for root, name, annotation in prepared:
            root_map = data["roots"].get(root)
            if not isinstance(root_map, dict):
                root_map = {}
                data["roots"][root] = root_map
            if annotation is None:
                root_map.pop(name, None)
            else:
                root_map[name] = annotation
            if not root_map:
                data["roots"].pop(root, None)
            result.append(annotation)
        _annotations_cache["dirty"] = True
    return result
