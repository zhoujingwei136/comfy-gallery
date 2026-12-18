"""路径与可调常量。

所有模块通过 ``paths.XXX`` 访问这里的值，方便测试或后续改配置。
"""
from __future__ import annotations

import re
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = APP_DIR / "static"
CACHE_DIR = APP_DIR / ".cache"
THUMB_DIR = CACHE_DIR / "thumbs"
CONFIG_PATH = APP_DIR / "config.json"
ANNOTATIONS_PATH = APP_DIR / "annotations.json"
ALBUMS_PATH = APP_DIR / "albums.json"
INDEX_CACHE_PATH = CACHE_DIR / "index.json"
INDEX_DIR = CACHE_DIR / "index"

INDEX_FLUSH_INTERVAL = 30  # 索引缓存最多每 30 秒落盘一次
ANNOTATIONS_FLUSH_INTERVAL = 1  # 标注改动最多合并 1 秒后落盘

DEFAULT_ROOT = str(Path.home() / "ComfyUI-Shared" / "output")
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"}
THUMB_WIDTH_DEFAULT = 600
THUMB_WIDTH_MIN = 120
THUMB_WIDTH_MAX = 1280
THUMB_CACHE_MAX = 500 * 1024 * 1024    # 缩略图缓存上限
THUMB_CACHE_TARGET = 400 * 1024 * 1024  # 超限后清理到的目标大小
CLEAN_INTERVAL = 600                    # 自动清理的最小间隔（秒）
SCAN_FRESH_SECONDS = 5.0                # 短时间内的重复请求复用最近一次扫描结果

_WS_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def valid_ws_id(ws_id: str) -> bool:
    return isinstance(ws_id, str) and bool(_WS_ID_RE.fullmatch(ws_id))


def index_file(ws_id: str) -> Path:
    """某个工作区的元数据索引文件路径。"""
    if not valid_ws_id(ws_id):
        raise ValueError(f"非法的工作区 id：{ws_id!r}")
    return INDEX_DIR / f"{ws_id}.json"
