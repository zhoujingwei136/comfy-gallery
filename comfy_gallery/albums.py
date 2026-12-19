"""相簿：跨工作区的图片集合，保存在 albums.json。"""

from __future__ import annotations

import copy
import json
import logging
import os
import threading
import time
import uuid
from pathlib import Path

from . import annotations, index, paths, util, workspace

logger = logging.getLogger(__name__)

_albums_flush_error_logged = False
_albums_lock = threading.RLock()
_albums_cache = {
    "loaded": False,
    "dirty": False,
    "read_only": False,
    "backup_path": None,
    "data": {"version": 1, "albums": []},
}


class AlbumsWriteError(Exception):
    """相簿文件写入失败；缓存会回滚到写入前的状态。"""


class AlbumError(Exception):
    """相簿业务校验失败。"""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def _read_file() -> tuple[dict, bool, bool, Path | None]:
    """读取相簿文件；损坏或不可读时备份原文件并返回只读保护标记。"""
    read_only = False
    backup_path = None
    text = None
    try:
        text = paths.ALBUMS_PATH.read_text("utf-8")
    except FileNotFoundError:
        text = None
    except OSError as exc:
        backup_path = util.backup_corrupt_file(paths.ALBUMS_PATH)
        logger.error("读取相簿文件失败：%s（备份：%s）", exc, backup_path)
        read_only = True
    if text is None:
        raw = {}
    else:
        try:
            raw = json.loads(text)
        except (ValueError, TypeError) as exc:
            backup_path = util.backup_corrupt_file(paths.ALBUMS_PATH)
            logger.error("解析相簿文件失败：%s（备份：%s）", exc, backup_path)
            read_only = True
            raw = {}
    if read_only:
        return {"version": 1, "albums": []}, False, True, backup_path

    albums = raw.get("albums") if isinstance(raw, dict) else None
    if not isinstance(albums, list):
        albums = []
    cleaned = []
    migrated = False
    for album in albums:
        if not isinstance(album, dict):
            migrated = True
            continue
        album_id = str(album.get("id") or "").strip()
        name = str(album.get("name") or "").strip()[:60]
        if not album_id or not name:
            migrated = True
            continue
        items = []
        seen = set()
        raw_items = album.get("items")
        if isinstance(raw_items, list):
            for item in raw_items:
                if not isinstance(item, dict):
                    migrated = True
                    continue
                root = str(item.get("root") or "")
                image_name = str(item.get("name") or "")
                if not root or not image_name:
                    migrated = True
                    continue
                canon = util.abs_root(root)
                if canon != root:
                    migrated = True
                key = (canon, image_name)
                if key in seen:
                    migrated = True
                    continue
                seen.add(key)
                items.append(
                    {
                        "root": canon,
                        "name": image_name,
                        "addedAt": item.get("addedAt"),
                    }
                )
        cleaned.append(
            {
                "id": album_id,
                "name": name,
                "createdAt": album.get("createdAt"),
                "updatedAt": album.get("updatedAt"),
                "items": items,
            }
        )
    return {"version": 1, "albums": cleaned}, migrated, False, None


def _data_locked() -> dict:
    if not _albums_cache["loaded"]:
        data, migrated, read_only, backup_path = _read_file()
        _albums_cache["data"] = data
        _albums_cache["loaded"] = True
        _albums_cache["dirty"] = bool(migrated)
        _albums_cache["read_only"] = read_only
        _albums_cache["backup_path"] = backup_path
    return _albums_cache["data"]


def _ensure_writable_locked() -> dict:
    data = _data_locked()
    if _albums_cache.get("read_only"):
        raise util.ReadOnlyStorageError(
            paths.ALBUMS_PATH, _albums_cache.get("backup_path")
        )
    return data


def _save_locked(log_error: bool = True) -> None:
    tmp = paths.ALBUMS_PATH.with_name(
        f"{paths.ALBUMS_PATH.name}.{os.getpid()}.{threading.get_ident()}.tmp"
    )
    try:
        tmp.write_text(
            json.dumps(_albums_cache["data"], ensure_ascii=False, indent=2),
            "utf-8",
        )
        tmp.replace(paths.ALBUMS_PATH)
    except (OSError, TypeError) as exc:
        try:
            tmp.unlink()
        except OSError:
            pass
        if log_error:
            logger.error("保存相簿失败：%s", exc)
        raise AlbumsWriteError("保存相簿失败，请检查磁盘权限或剩余空间") from exc


def _commit_locked(before: dict) -> None:
    """写盘成功才算提交；失败时恢复修改前的缓存，避免内存与磁盘不一致。"""
    try:
        _save_locked()
    except AlbumsWriteError:
        _albums_cache["data"] = before
        _albums_cache["dirty"] = True
        raise
    _albums_cache["dirty"] = False


def flush_albums() -> None:
    """把因路径规范化迁移而变脏的相簿缓存写回磁盘。"""
    global _albums_flush_error_logged
    with _albums_lock:
        if _albums_cache.get("read_only"):
            return
        if not _albums_cache.get("loaded") or not _albums_cache.get("dirty"):
            return
        try:
            _save_locked(log_error=not _albums_flush_error_logged)
        except AlbumsWriteError:
            _albums_flush_error_logged = True
            _albums_cache["dirty"] = True
            return
        _albums_flush_error_logged = False
        _albums_cache["dirty"] = False


def _new_album_id() -> str:
    return "al_" + uuid.uuid4().hex[:10]


def _default_name() -> str:
    return "新相簿"


def _unique_name_locked(base: str, exclude_id: str | None = None) -> str:
    base = (base or _default_name()).strip()[:60] or _default_name()
    taken = {
        album["name"].casefold()
        for album in _albums_cache["data"]["albums"]
        if album["id"] != exclude_id
    }
    if base.casefold() not in taken:
        return base
    n = 2
    while f"{base} ({n})".casefold() in taken:
        n += 1
    return f"{base} ({n})"


def _summary(album: dict) -> dict:
    return {
        "id": album["id"],
        "name": album["name"],
        "count": len(album["items"]),
        "createdAt": album.get("createdAt"),
        "updatedAt": album.get("updatedAt"),
    }


def _copy_album(album: dict) -> dict:
    return {
        "id": album["id"],
        "name": album["name"],
        "count": len(album["items"]),
        "createdAt": album.get("createdAt"),
        "updatedAt": album.get("updatedAt"),
        "items": [dict(item) for item in album["items"]],
    }


def _find_locked(album_id: str) -> dict | None:
    for album in _albums_cache["data"]["albums"]:
        if album["id"] == album_id:
            return album
    return None


def _normalize_items(items) -> list[dict]:
    result = []
    seen = set()
    if not isinstance(items, list):
        return result
    for item in items:
        if not isinstance(item, dict):
            continue
        root = str(item.get("root") or "")
        name = str(item.get("name") or "")
        if not root or not name:
            continue
        key = (root, name)
        if key in seen:
            continue
        seen.add(key)
        result.append({"root": root, "name": name})
    return result


def storage_status() -> dict:
    """返回 albums.json 是否处于只读保护以及损坏备份位置（首次调用会读取文件）。"""
    with _albums_lock:
        _data_locked()
        backup = _albums_cache.get("backup_path")
        return {
            "read_only": bool(_albums_cache.get("read_only")),
            "backup": str(backup) if backup else None,
        }


def list_payload() -> dict:
    with _albums_lock:
        data = _data_locked()
        return {"albums": [_summary(album) for album in data["albums"]]}


def get_album(album_id: str) -> dict | None:
    with _albums_lock:
        album = _find_locked(album_id)
        return _copy_album(album) if album else None


def reload_albums() -> dict:
    """从磁盘重新读取相簿文件，覆盖内存缓存。"""
    with _albums_lock:
        data, migrated, read_only, backup_path = _read_file()
        _albums_cache["data"] = data
        _albums_cache["loaded"] = True
        _albums_cache["dirty"] = bool(migrated)
        _albums_cache["read_only"] = read_only
        _albums_cache["backup_path"] = backup_path
        albums_list = data["albums"]
        return {
            "ok": True,
            "album_count": len(albums_list),
            "items": sum(len(album["items"]) for album in albums_list),
            "read_only": bool(read_only),
            "backup_path": str(backup_path) if backup_path else None,
        }


def create_album(name: str, items=None) -> tuple[dict | None, str | None]:
    with _albums_lock:
        data = _ensure_writable_locked()
        before = copy.deepcopy(data)
        album_id = _new_album_id()
        existing_ids = {album["id"] for album in data["albums"]}
        while album_id in existing_ids:
            album_id = _new_album_id()
        now = int(time.time() * 1000)
        album = {
            "id": album_id,
            "name": _unique_name_locked(str(name or "")),
            "createdAt": now,
            "updatedAt": now,
            "items": [
                {**item, "addedAt": now}
                for item in _normalize_items(items)
            ],
        }
        data["albums"].append(album)
        _commit_locked(before)
        return _copy_album(album), None


def rename_album(album_id: str, name: str) -> tuple[dict | None, str | None]:
    name = str(name or "").strip()
    if not name:
        return None, "名称不能为空"
    with _albums_lock:
        data = _ensure_writable_locked()
        album = _find_locked(album_id)
        if not album:
            return None, "相簿不存在"
        before = copy.deepcopy(data)
        album["name"] = _unique_name_locked(name, exclude_id=album_id)
        album["updatedAt"] = int(time.time() * 1000)
        _commit_locked(before)
        return _copy_album(album), None


def delete_album(album_id: str) -> tuple[dict | None, str | None]:
    with _albums_lock:
        data = _ensure_writable_locked()
        album = _find_locked(album_id)
        if not album:
            return None, "相簿不存在"
        before = copy.deepcopy(data)
        data["albums"] = [item for item in data["albums"] if item["id"] != album_id]
        _commit_locked(before)
        return {"id": album_id}, None


def add_items(album_id: str, items) -> tuple[dict | None, int, str | None]:
    normalized = _normalize_items(items)
    with _albums_lock:
        data = _ensure_writable_locked()
        album = _find_locked(album_id)
        if not album:
            return None, 0, "相簿不存在"
        before = copy.deepcopy(data)
        existing = {(item["root"], item["name"]) for item in album["items"]}
        now = int(time.time() * 1000)
        added = 0
        for item in normalized:
            key = (item["root"], item["name"])
            if key in existing:
                continue
            album["items"].append({**item, "addedAt": now})
            existing.add(key)
            added += 1
        if added:
            album["updatedAt"] = now
            _commit_locked(before)
        return _copy_album(album), added, None


def remove_items(album_id: str, items) -> tuple[dict | None, int, str | None]:
    remove_keys = {
        (item["root"], item["name"])
        for item in _normalize_items(items)
    }
    with _albums_lock:
        data = _ensure_writable_locked()
        album = _find_locked(album_id)
        if not album:
            return None, 0, "相簿不存在"
        before = copy.deepcopy(data)
        item_count = len(album["items"])
        album["items"] = [
            item
            for item in album["items"]
            if (item["root"], item["name"]) not in remove_keys
        ]
        removed = item_count - len(album["items"])
        if removed:
            album["updatedAt"] = int(time.time() * 1000)
            _commit_locked(before)
        return _copy_album(album), removed, None


# --------------------------------------------------------------------------- #
# 相簿服务层：解析引用、跨工作区上下文、失效清理与动作分发
# --------------------------------------------------------------------------- #

def resolve_item_refs(raw_items, require_exists: bool = True):
    """把请求里的 ``{ws, name}`` 引用解析为 ``{root, name}`` 列表。"""
    if not isinstance(raw_items, list):
        return None, "items 必须是数组"
    ws_list = workspace.workspace_list()["workspaces"]
    ws_roots = {ws["id"]: ws["root"] for ws in ws_list}
    resolved = []
    seen = set()
    checked_workspaces = set()
    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        ws_id = str(raw.get("ws") or "").strip()
        name = str(raw.get("name") or "")
        if not ws_id or not name:
            return None, "缺少工作区或图片名称"
        root = ws_roots.get(ws_id)
        if root is None:
            return None, "工作区不存在"
        if require_exists:
            if ws_id not in checked_workspaces:
                index.ensure_scanned(ws_id)
                checked_workspaces.add(ws_id)
            if not index.entry_for(ws_id, name):
                return None, f"图片不存在：{name}"
        key = (root, name)
        if key in seen:
            continue
        seen.add(key)
        resolved.append({"root": root, "name": name})
    return resolved, None


def album_context(album: dict, force_scan: bool = False) -> tuple[dict, dict, dict, dict]:
    """读取相簿涉及的已注册工作区及其索引。

    普通详情请求复用短期内扫描过的索引；清理失效条目需要确认真实文件状态，
    使用 ``force_scan=True`` 强制扫描。扫描失败的工作区会记录 ``scan_ok=False``，
    供清理时跳过。
    """
    ws_list = workspace.workspace_list()["workspaces"]
    ws_by_root = {ws["root"]: ws for ws in ws_list}
    involved = {}
    for item in album["items"]:
        ws = ws_by_root.get(item["root"])
        if ws:
            involved[ws["id"]] = ws

    entries_by_ws = {}
    scan_ok_by_ws = {}
    for ws_id in involved:
        if force_scan:
            index.scan(ws_id)
        else:
            index.ensure_fresh(ws_id)
        rt = index.runtime(ws_id)
        with rt["lock"]:
            entries_by_ws[ws_id] = dict(rt["by_name"])
            scan_ok_by_ws[ws_id] = bool(rt.get("scan_ok"))
    return ws_by_root, involved, entries_by_ws, scan_ok_by_ws


def prune_missing(album_id: str) -> dict:
    album = get_album(album_id)
    if not album:
        raise AlbumError("相簿不存在", 404)
    ws_by_root, _involved, entries_by_ws, scan_ok_by_ws = album_context(
        album, force_scan=True
    )
    missing = []
    skipped = 0
    skipped_workspaces = set()
    for item in album["items"]:
        ws = ws_by_root.get(item["root"])
        if not ws:
            # 工作区已从注册表删除：这条引用确实已经失效
            missing.append({"root": item["root"], "name": item["name"]})
            continue
        if not scan_ok_by_ws.get(ws["id"], False):
            # 目录临时不可用（外接盘未挂载、权限变化等）：本轮保留引用
            skipped += 1
            skipped_workspaces.add(ws["id"])
            continue
        if item["name"] not in entries_by_ws.get(ws["id"], {}):
            missing.append({"root": item["root"], "name": item["name"]})
    removed = 0
    if missing:
        album, removed, error = remove_items(album_id, missing)
        if error:
            raise AlbumError(error)
    return {
        **list_payload(),
        "album": _summary(album),
        "removed": removed,
        "skipped": skipped,
        "skipped_workspaces": len(skipped_workspaces),
    }


def handle_action(body) -> dict:
    """处理 POST /api/albums 的 action 分发。"""
    if not isinstance(body, dict):
        body = {}
    action = str(body.get("action") or "").strip().lower()
    if action == "create":
        items, error = resolve_item_refs(body.get("items") or [], require_exists=True)
        if error:
            raise AlbumError(error)
        album, error = create_album(str(body.get("name") or ""), items)
        if error:
            raise AlbumError(error)
        return {**list_payload(), "album": _summary(album)}
    if action == "rename":
        album, error = rename_album(
            str(body.get("id") or "").strip(), str(body.get("name") or "")
        )
        if error:
            raise AlbumError(error)
        return {**list_payload(), "album": _summary(album)}
    if action == "delete":
        album_id = str(body.get("id") or "").strip()
        _deleted, error = delete_album(album_id)
        if error:
            raise AlbumError(error)
        return {**list_payload(), "removed": album_id}
    if action == "add_items":
        album_id = str(body.get("id") or "").strip()
        raw_items = body.get("items") or []
        if not isinstance(raw_items, list) or not raw_items:
            raise AlbumError("请选择图片")
        items, error = resolve_item_refs(raw_items, require_exists=True)
        if error:
            raise AlbumError(error)
        album, added, error = add_items(album_id, items)
        if error:
            raise AlbumError(error)
        return {
            **list_payload(),
            "album": _summary(album),
            "added": added,
        }
    if action == "remove_items":
        album_id = str(body.get("id") or "").strip()
        raw_items = body.get("items") or []
        if not isinstance(raw_items, list):
            raise AlbumError("items 必须是数组")
        items, error = resolve_item_refs(raw_items, require_exists=False)
        if error:
            raise AlbumError(error)
        album, removed, error = remove_items(album_id, items)
        if error:
            raise AlbumError(error)
        return {
            **list_payload(),
            "album": _summary(album),
            "removed": removed,
        }
    if action == "prune_missing":
        return prune_missing(str(body.get("id") or "").strip())
    raise AlbumError("未知操作")
