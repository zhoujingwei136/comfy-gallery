"""收藏 / 评分 / 标签：内存缓存与延迟写盘。"""
from __future__ import annotations

import json
import logging
import os
import threading
from pathlib import Path

from . import index, paths, util, workspace

logger = logging.getLogger(__name__)

_flush_error_logged = False
_annotations_lock = threading.RLock()
_annotations_flush_lock = threading.Lock()
_annotations_cache = {
    "loaded": False,
    "data": {"version": 1, "roots": {}},
    "dirty": False,
    "epoch": 0,
    "read_only": False,
    "backup_path": None,
}


class AnnotationsReloaded(Exception):
    """客户端持有的标注版本已过期（服务端刚重新加载过标注文件）。"""


class BatchError(Exception):
    """批量标注请求校验失败或版本冲突。"""

    def __init__(self, message: str, status: int = 400, epoch: int | None = None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.epoch = epoch


def _read_annotations_file() -> tuple[dict, bool, bool, Path | None]:
    """读取标注文件，并把 roots key 规范化为唯一的绝对真实路径。

    返回 ``(data, migrated, read_only, backup_path)``。文件不存在视为空数据；
    读取或 JSON 解析失败时备份原文件并返回只读保护标记，避免后续写入覆盖损坏数据。
    """
    read_only = False
    backup_path = None
    text = None
    try:
        text = paths.ANNOTATIONS_PATH.read_text("utf-8")
    except FileNotFoundError:
        text = None
    except OSError as exc:
        backup_path = util.backup_corrupt_file(paths.ANNOTATIONS_PATH)
        logger.error("读取标注文件失败：%s（备份：%s）", exc, backup_path)
        read_only = True
    if text is None:
        raw = {}
    else:
        try:
            raw = json.loads(text)
        except (ValueError, TypeError) as exc:
            backup_path = util.backup_corrupt_file(paths.ANNOTATIONS_PATH)
            logger.error("解析标注文件失败：%s（备份：%s）", exc, backup_path)
            read_only = True
            raw = {}
    if read_only:
        return {"version": 1, "roots": {}}, False, True, backup_path

    roots = raw.get("roots") if isinstance(raw, dict) else None
    if not isinstance(roots, dict):
        roots = {}
    normalized: dict[str, dict] = {}
    changed = False
    for root, root_map in roots.items():
        if not isinstance(root, str) or not isinstance(root_map, dict):
            changed = True
            continue
        canon = util.abs_root(root)
        if canon != root:
            changed = True
        dest = normalized.setdefault(canon, {})
        for name, ann in root_map.items():
            if not isinstance(name, str) or not isinstance(ann, dict):
                changed = True
                continue
            dest[name] = ann
    return {"version": 1, "roots": normalized}, changed, False, None


def _annotations_data_locked() -> dict:
    if not _annotations_cache["loaded"]:
        data, migrated, read_only, backup_path = _read_annotations_file()
        _annotations_cache["data"] = data
        _annotations_cache["loaded"] = True
        _annotations_cache["dirty"] = bool(migrated)
        _annotations_cache["read_only"] = read_only
        _annotations_cache["backup_path"] = backup_path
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


def storage_status() -> dict:
    """返回 annotations.json 是否处于只读保护以及损坏备份位置（首次调用会读取文件）。"""
    with _annotations_lock:
        _annotations_data_locked()
        backup = _annotations_cache.get("backup_path")
        return {
            "read_only": bool(_annotations_cache.get("read_only")),
            "backup": str(backup) if backup else None,
        }


def flush_annotations() -> None:
    """把内存中的标注写回文件；多次连续修改会合并，最多延迟约 1 秒。"""
    global _flush_error_logged
    with _annotations_flush_lock:
        with _annotations_lock:
            if _annotations_cache.get("read_only"):
                return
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
        except OSError as exc:
            if not _flush_error_logged:
                logger.error("保存标注失败：%s", exc)
                _flush_error_logged = True
            try:
                tmp.unlink()
            except OSError:
                pass
            with _annotations_lock:
                _annotations_cache["dirty"] = True
        else:
            _flush_error_logged = False


def reload_annotations() -> dict:
    """从磁盘重新读取标注；尚未写入的内存改动会被丢弃。"""
    with _annotations_flush_lock:
        with _annotations_lock:
            data, migrated, read_only, backup_path = _read_annotations_file()
            _annotations_cache["data"] = data
            _annotations_cache["loaded"] = True
            _annotations_cache["dirty"] = bool(migrated)
            _annotations_cache["read_only"] = read_only
            _annotations_cache["backup_path"] = backup_path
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
                "read_only": bool(read_only),
                "backup_path": str(backup_path) if backup_path else None,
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
        data = _annotations_data_locked()
        if _annotations_cache.get("read_only"):
            raise util.ReadOnlyStorageError(
                paths.ANNOTATIONS_PATH, _annotations_cache.get("backup_path")
            )
        if expected_epoch is not None and expected_epoch != _annotations_cache["epoch"]:
            raise AnnotationsReloaded()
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
        data = _annotations_data_locked()
        if _annotations_cache.get("read_only"):
            raise util.ReadOnlyStorageError(
                paths.ANNOTATIONS_PATH, _annotations_cache.get("backup_path")
            )
        if expected_epoch is not None and expected_epoch != _annotations_cache["epoch"]:
            raise AnnotationsReloaded()
        if not prepared:
            return []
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


def save_batch(body) -> dict:
    """校验并批量保存标注请求体，失败时抛出 BatchError。"""
    if not isinstance(body, dict):
        body = {}
    raw_items = body.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        raise BatchError("缺少标注条目")
    if len(raw_items) > 10000:
        raise BatchError("一次最多保存 10000 条标注")

    ws_roots = {
        ws["id"]: ws["root"]
        for ws in workspace.workspace_list()["workspaces"]
    }
    runtimes = {}
    entries = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            raise BatchError("标注条目格式错误")
        ws_id = str(raw.get("ws") or "").strip()
        name = str(raw.get("name") or "")
        if not ws_id or not name:
            raise BatchError("缺少工作区或图片名称")
        root = ws_roots.get(ws_id)
        if root is None:
            raise BatchError("工作区不存在")
        rt = runtimes.get(ws_id)
        if rt is None:
            index.ensure_scanned(ws_id)
            rt = index.runtime(ws_id)
            runtimes[ws_id] = rt
        with rt["lock"]:
            exists = name in rt["by_name"]
        if not exists:
            raise BatchError(f"未找到该图片：{name}", 404)
        entries.append((root, name, raw))

    try:
        result = set_annotations_batch(entries, expected_epoch=body.get("epoch"))
    except AnnotationsReloaded:
        raise BatchError(
            "标注已被重新加载，请刷新后重试",
            409,
            epoch=current_epoch(),
        )
    return {
        "ok": True,
        "annotations": [
            {
                "ws": str(raw.get("ws") or "").strip(),
                "name": str(raw.get("name") or ""),
                "annotation": annotation,
            }
            for raw, annotation in zip(raw_items, result)
        ],
    }
