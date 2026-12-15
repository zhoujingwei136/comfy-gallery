"""旧版单目录数据迁移到工作区结构。"""
from __future__ import annotations

import os

from . import paths, util
from .state import STATE


def migrate_legacy_index(ws_id: str) -> None:
    """旧版单目录索引直接给迁移后的第一个工作区复用，避免重新解析全部图片。"""
    target = paths.index_file(ws_id)
    if not paths.INDEX_CACHE_PATH.is_file() or target.exists():
        return
    try:
        paths.INDEX_DIR.mkdir(parents=True, exist_ok=True)
        os.replace(paths.INDEX_CACHE_PATH, target)
    except OSError:
        pass


def migrate_legacy_thumbs(ws_id: str) -> None:
    """旧版缩略图文件名没有工作区标签，升级时一次性改名复用。"""
    if not paths.THUMB_DIR.is_dir():
        return
    root = STATE["workspaces"][ws_id]["root"]
    tag = util.root_tag(root)
    try:
        for path in paths.THUMB_DIR.glob("*.webp"):
            if "-" in path.name:
                continue
            dest = paths.THUMB_DIR / f"{tag}-{path.name}"
            if not dest.exists():
                os.replace(path, dest)
    except OSError:
        pass
