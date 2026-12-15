"""通用小工具。"""
from __future__ import annotations

import hashlib
import os


def abs_root(root: str) -> str:
    return os.path.abspath(os.path.expanduser(str(root).strip()))


def root_tag(root: str) -> str:
    """缩略图文件名中用于区分工作区根目录的短标签。"""
    return hashlib.sha1(root.encode("utf-8")).hexdigest()[:12]
