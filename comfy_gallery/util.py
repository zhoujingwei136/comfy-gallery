"""通用小工具。"""
from __future__ import annotations

import hashlib
import os
import shutil
import time
from pathlib import Path


class ReadOnlyStorageError(Exception):
    """数据文件损坏或无法读取，当前数据源已进入只读保护。"""

    def __init__(self, path, backup_path=None):
        self.path = path
        self.backup_path = backup_path
        name = getattr(path, "name", str(path))
        note = f"，原文件已备份为 {backup_path.name}" if backup_path else ""
        message = (
            f"{name} 读取失败（可能已损坏）{note}；"
            "已进入只读保护，请修复原文件后重新加载或重启服务"
        )
        super().__init__(message)
        self.message = message


class StorageWriteError(Exception):
    """数据文件写入失败。"""

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


def backup_corrupt_file(path) -> Path | None:
    """把读取失败的数据文件复制一份带时间戳的备份；失败时返回 None。"""
    path = Path(path)
    try:
        stamp = time.strftime("%Y%m%d-%H%M%S")
        backup = path.with_name(f"{path.name}.corrupt-{stamp}")
        counter = 1
        while backup.exists():
            backup = path.with_name(f"{path.name}.corrupt-{stamp}-{counter}")
            counter += 1
        shutil.copy2(path, backup)
        return backup
    except OSError:
        return None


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
