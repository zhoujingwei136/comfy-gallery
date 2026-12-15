"""相簿：跨工作区的图片集合，保存在 albums.json。"""

from __future__ import annotations

import copy
import json
import logging
import os
import threading
import time
import uuid

from . import paths

logger = logging.getLogger(__name__)

_albums_lock = threading.RLock()
_albums_cache = {
    "loaded": False,
    "data": {"version": 1, "albums": []},
}


class AlbumsWriteError(Exception):
    """相簿文件写入失败；缓存会回滚到写入前的状态。"""


def _read_file() -> dict:
    try:
        raw = json.loads(paths.ALBUMS_PATH.read_text("utf-8"))
    except Exception:
        raw = {}
    albums = raw.get("albums") if isinstance(raw, dict) else None
    if not isinstance(albums, list):
        albums = []
    cleaned = []
    for album in albums:
        if not isinstance(album, dict):
            continue
        album_id = str(album.get("id") or "").strip()
        name = str(album.get("name") or "").strip()[:60]
        if not album_id or not name:
            continue
        items = []
        seen = set()
        raw_items = album.get("items")
        if isinstance(raw_items, list):
            for item in raw_items:
                if not isinstance(item, dict):
                    continue
                root = str(item.get("root") or "")
                image_name = str(item.get("name") or "")
                if not root or not image_name:
                    continue
                key = (root, image_name)
                if key in seen:
                    continue
                seen.add(key)
                items.append(
                    {
                        "root": root,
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
    return {"version": 1, "albums": cleaned}


def _data_locked() -> dict:
    if not _albums_cache["loaded"]:
        _albums_cache["data"] = _read_file()
        _albums_cache["loaded"] = True
    return _albums_cache["data"]


def _save_locked() -> None:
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
        logger.error("保存相簿失败：%s", exc)
        raise AlbumsWriteError("保存相簿失败，请检查磁盘权限或剩余空间") from exc


def _commit_locked(before: dict) -> None:
    """写盘成功才算提交；失败时恢复修改前的缓存，避免内存与磁盘不一致。"""
    try:
        _save_locked()
    except AlbumsWriteError:
        _albums_cache["data"] = before
        raise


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
        data = _read_file()
        _albums_cache["data"] = data
        _albums_cache["loaded"] = True
        albums_list = data["albums"]
        return {
            "ok": True,
            "album_count": len(albums_list),
            "items": sum(len(album["items"]) for album in albums_list),
        }


def create_album(name: str, items=None) -> tuple[dict | None, str | None]:
    with _albums_lock:
        data = _data_locked()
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
        data = _data_locked()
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
        data = _data_locked()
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
        data = _data_locked()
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
        data = _data_locked()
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
