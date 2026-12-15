"""进程级共享状态与全局锁。

工作区注册表、各工作区运行时状态的字典本身放在这里；
索引的读写锁在每个 runtime 里，避免一个工作区阻塞另一个。
"""
from __future__ import annotations

import threading

LOCK = threading.RLock()

STATE = {
    "workspaces": {},       # id -> {"id", "name", "root"}
    "order": [],            # 工作区 id 顺序
    "active": "",           # 新客户端默认使用的工作区 id
    "runtimes": {},         # id -> {entries/by_name/cache/lock/scan_lock...}
    "last_cleanup": 0.0,
    "thumbs_since_cleanup": 0,
}
