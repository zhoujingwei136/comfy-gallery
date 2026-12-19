"""工作区注册表、目录配置与 config.json 持久化。"""
from __future__ import annotations

import json
import logging
import os
import threading
import uuid
from pathlib import Path

from . import migrations, paths, util
from .state import LOCK as _lock, STATE

logger = logging.getLogger(__name__)
_config_read_only = False
_config_backup_path = None


def _new_ws_id() -> str:
    return "ws_" + uuid.uuid4().hex[:10]


def _default_ws_name(root: str) -> str:
    name = Path(root).name or root
    return name[:60] or "工作区"


def _unique_ws_name(base: str, exclude_id: str | None = None) -> str:
    base = (base or "工作区").strip()[:60] or "工作区"
    with _lock:
        taken = {
            w["name"].casefold()
            for wid, w in STATE["workspaces"].items()
            if wid != exclude_id
        }
    if base.casefold() not in taken:
        return base
    n = 2
    while f"{base} ({n})".casefold() in taken:
        n += 1
    return f"{base} ({n})"


def load_config() -> None:
    global _config_read_only, _config_backup_path
    read_only = False
    backup_path = None
    text = None
    try:
        text = paths.CONFIG_PATH.read_text("utf-8")
    except FileNotFoundError:
        text = None
    except OSError as exc:
        backup_path = util.backup_corrupt_file(paths.CONFIG_PATH)
        logger.error("读取配置文件失败：%s（备份：%s）", exc, backup_path)
        read_only = True
    if text is None:
        cfg = {}
    else:
        try:
            cfg = json.loads(text)
        except (ValueError, TypeError) as exc:
            backup_path = util.backup_corrupt_file(paths.CONFIG_PATH)
            logger.error("解析配置文件失败：%s（备份：%s）", exc, backup_path)
            read_only = True
            cfg = {}
    _config_read_only = read_only
    _config_backup_path = backup_path

    workspaces: list[dict] = []
    active = ""
    legacy = False
    needs_save = False
    seen_roots: set[str] = set()
    seen_ids: set[str] = set()

    raw_list = cfg.get("workspaces") if isinstance(cfg, dict) else None
    if isinstance(raw_list, list):
        for item in raw_list:
            if not isinstance(item, dict):
                needs_save = True
                continue
            raw_root = item.get("root")
            if not isinstance(raw_root, str) or not raw_root.strip():
                needs_save = True
                continue
            root = util.abs_root(raw_root)
            if root != raw_root:
                needs_save = True
            root_key = util.root_key(root)
            if root_key in seen_roots:
                needs_save = True
                continue
            wid = str(item.get("id") or "").strip()
            if not wid or not paths.valid_ws_id(wid) or wid in seen_ids:
                wid = _new_ws_id()
                while wid in seen_ids:
                    wid = _new_ws_id()
                needs_save = True
            name = str(item.get("name") or "").strip()[:60] or _default_ws_name(root)
            workspaces.append({"id": wid, "name": name, "root": root})
            seen_roots.add(root_key)
            seen_ids.add(wid)
        raw_active = cfg.get("active") if isinstance(cfg, dict) else ""
        if isinstance(raw_active, str) and raw_active in seen_ids:
            active = raw_active
        elif raw_active:
            needs_save = True
    elif isinstance(cfg, dict) and isinstance(cfg.get("root"), str) and cfg["root"].strip():
        # 旧版 config.json：{"root": "..."}，迁移为单个工作区
        root = util.abs_root(cfg["root"])
        wid = _new_ws_id()
        workspaces.append({"id": wid, "name": _default_ws_name(root), "root": root})
        active = wid
        legacy = True
        needs_save = True

    if not workspaces:
        root = util.abs_root(paths.DEFAULT_ROOT)
        wid = _new_ws_id()
        workspaces.append({"id": wid, "name": _default_ws_name(root), "root": root})
        active = wid
        legacy = True
        needs_save = True
    if not active:
        active = workspaces[0]["id"]

    with _lock:
        STATE["workspaces"] = {w["id"]: w for w in workspaces}
        STATE["order"] = [w["id"] for w in workspaces]
        STATE["active"] = active
        STATE["runtimes"] = {}
    if needs_save and not read_only:
        try:
            save_config()
        except (util.StorageWriteError, util.ReadOnlyStorageError) as exc:
            logger.error("初始化保存配置失败：%s", exc)
    if legacy and not read_only:
        migrations.migrate_legacy_index(active)
        migrations.migrate_legacy_thumbs(active)


def save_config() -> None:
    with _lock:
        if _config_read_only:
            raise util.ReadOnlyStorageError(paths.CONFIG_PATH, _config_backup_path)
        data = {
            "version": 2,
            "active": STATE["active"],
            "workspaces": [
                dict(STATE["workspaces"][wid]) for wid in STATE["order"]
            ],
        }
        tmp = paths.CONFIG_PATH.with_name(
            f"{paths.CONFIG_PATH.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        try:
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
            tmp.replace(paths.CONFIG_PATH)
        except OSError as exc:
            try:
                tmp.unlink()
            except OSError:
                pass
            logger.error("保存配置失败：%s", exc)
            raise util.StorageWriteError(
                "保存 config.json 失败，请检查磁盘权限或剩余空间"
            ) from exc


def storage_status() -> dict:
    """返回 config.json 是否处于只读保护以及损坏备份位置。"""
    with _lock:
        backup = _config_backup_path
        return {
            "read_only": bool(_config_read_only),
            "backup": str(backup) if backup else None,
        }


def workspace_list() -> dict:
    with _lock:
        return {
            "active": STATE["active"],
            "workspaces": [
                {
                    "id": wid,
                    "name": STATE["workspaces"][wid]["name"],
                    "root": STATE["workspaces"][wid]["root"],
                }
                for wid in STATE["order"]
            ],
        }


def ws_root(ws_id: str) -> str:
    with _lock:
        return STATE["workspaces"][ws_id]["root"]


def workspace_name(ws_id: str) -> str:
    with _lock:
        return STATE["workspaces"][ws_id]["name"]


def add_workspace(root: str, name: str = "") -> tuple[dict | None, str | None]:
    root = util.abs_root(root)
    if not root:
        return None, "路径不能为空"
    if not os.path.isdir(root):
        return None, f"目录不存在：{root}"
    if not os.access(root, os.R_OK | os.X_OK):
        return None, f"没有读取权限：{root}"
    target_key = util.root_key(root)
    with _lock:
        for ws in STATE["workspaces"].values():
            if util.root_key(ws["root"]) == target_key:
                return None, f"该目录已是工作区：{ws['name']}"
        wid = _new_ws_id()
        while wid in STATE["workspaces"]:
            wid = _new_ws_id()
        ws_name = _unique_ws_name(str(name or "").strip() or _default_ws_name(root))
        ws = {"id": wid, "name": ws_name, "root": root}
        prev_order = list(STATE["order"])
        prev_active = STATE["active"]
        STATE["workspaces"][wid] = ws
        STATE["order"].append(wid)
        STATE["active"] = wid
        STATE["runtimes"].pop(wid, None)
    try:
        save_config()
    except (util.StorageWriteError, util.ReadOnlyStorageError) as exc:
        with _lock:
            STATE["workspaces"].pop(wid, None)
            STATE["order"] = prev_order
            STATE["active"] = prev_active
            STATE["runtimes"].pop(wid, None)
        raise
    return ws, None


def rename_workspace(ws_id: str, name: str) -> tuple[dict | None, str | None]:
    name = str(name or "").strip()
    if not name:
        return None, "名称不能为空"
    with _lock:
        ws = STATE["workspaces"].get(ws_id)
        if not ws:
            return None, "工作区不存在"
        old_name = ws["name"]
        ws["name"] = _unique_ws_name(name, exclude_id=ws_id)
        result = dict(ws)
    try:
        save_config()
    except (util.StorageWriteError, util.ReadOnlyStorageError) as exc:
        with _lock:
            ws["name"] = old_name
        raise
    return result, None


def remove_workspace(ws_id: str) -> tuple[dict | None, str | None]:
    with _lock:
        if ws_id not in STATE["workspaces"]:
            return None, "工作区不存在"
        if len(STATE["workspaces"]) <= 1:
            return None, "至少保留一个工作区"
        prev_ws = STATE["workspaces"][ws_id]
        prev_order = list(STATE["order"])
        prev_active = STATE["active"]
        STATE["workspaces"].pop(ws_id)
        STATE["order"] = [wid for wid in STATE["order"] if wid != ws_id]
        if STATE["active"] == ws_id:
            STATE["active"] = STATE["order"][0]
        payload = workspace_list()
    try:
        save_config()
    except (util.StorageWriteError, util.ReadOnlyStorageError) as exc:
        with _lock:
            STATE["workspaces"][ws_id] = prev_ws
            STATE["order"] = prev_order
            STATE["active"] = prev_active
        raise
    with _lock:
        STATE["runtimes"].pop(ws_id, None)
    try:
        paths.index_file(ws_id).unlink()
    except (OSError, ValueError):
        pass
    return payload, None
