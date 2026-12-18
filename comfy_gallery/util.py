"""通用小工具。"""
from __future__ import annotations

import hashlib
import os


def abs_root(root: str) -> str:
    """规范化目录路径：展开 ~、转绝对路径并解析符号链接。"""
    expanded = os.path.abspath(os.path.expanduser(str(root).strip()))
    return os.path.realpath(expanded)


def root_key(root: str) -> str:
    """比较两个目录是否指向同一位置时使用的键（兼容大小写不敏感平台）。"""
    return os.path.normcase(root)


def root_tag(root: str) -> str:
    """缩略图文件名中用于区分工作区根目录的短标签。"""
    return hashlib.sha1(root.encode("utf-8")).hexdigest()[:12]
