"""命令行参数、服务启动与后台缓存落盘线程。"""
from __future__ import annotations

import argparse
import os
import signal
import socket
import sys
import threading
import time
import webbrowser
from http.server import ThreadingHTTPServer

from . import albums, annotations, deps, index, paths, thumbs, util, web, workspace
from .state import LOCK as _lock, STATE


def local_ips() -> list[str]:
    """本机局域网 IPv4 地址（优先默认路由所在网卡）。"""
    found: list[str] = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            found.append(sock.getsockname()[0])
    except OSError:
        pass
    try:
        _, _, addrs = socket.gethostbyname_ex(socket.gethostname())
        found.extend(addrs)
    except OSError:
        pass
    result: list[str] = []
    for ip in found:
        if ip.startswith(("127.", "169.254.")) or ip == "0.0.0.0":
            continue
        if ip not in result:
            result.append(ip)
    return result


def _cache_flusher() -> None:
    last_index_flush = 0.0
    while True:
        time.sleep(paths.ANNOTATIONS_FLUSH_INTERVAL)
        try:
            annotations.flush_annotations()
        except Exception:
            pass
        try:
            albums.flush_albums()
        except Exception:
            pass
        now = time.time()
        if now - last_index_flush >= paths.INDEX_FLUSH_INTERVAL:
            last_index_flush = now
            try:
                index.flush_index_caches()
            except Exception:
                pass


def main():
    parser = argparse.ArgumentParser(description="ComfyUI 本地图库")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--root", help="默认工作区目录；不存在则添加，默认读取 config.json")
    parser.add_argument("--no-open", action="store_true", help="不自动打开浏览器")
    parser.add_argument("--lan", action="store_true", help="允许局域网其他设备访问（监听 0.0.0.0）")
    parser.add_argument("--host", help="自定义监听地址，默认 127.0.0.1")
    args = parser.parse_args()

    paths.CACHE_DIR.mkdir(parents=True, exist_ok=True)
    workspace.load_config()
    if args.root:
        root = util.abs_root(args.root)
        if os.path.isdir(root):
            with _lock:
                existing = next(
                    (
                        wid
                        for wid in STATE["order"]
                        if STATE["workspaces"][wid]["root"] == root
                    ),
                    "",
                )
                changed = bool(existing) and STATE["active"] != existing
                if existing:
                    STATE["active"] = existing
            if existing:
                if changed:
                    try:
                        workspace.save_config()
                    except (util.ReadOnlyStorageError, util.StorageWriteError) as exc:
                        print(f"警告：{exc.message}")
            else:
                try:
                    _ws, error = workspace.add_workspace(root)
                except (util.ReadOnlyStorageError, util.StorageWriteError) as exc:
                    error = exc.message
                if error:
                    print(f"警告：{error}")
        else:
            print(f"警告：目录不存在：{root}")

    threading.Thread(target=_cache_flusher, daemon=True).start()
    # stop.command 用 SIGTERM 结束进程，转成 KeyboardInterrupt 以便执行 finally 落盘
    def _terminate(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, _terminate)

    t0 = time.time()
    active_ws = STATE["workspaces"][STATE["active"]]
    result = index.scan(active_ws["id"])
    thumbs.maybe_auto_cleanup(active_ws["id"])
    print(
        f"已索引 {result['count']} 张图片（{time.time() - t0:.2f}s）"
        f"来自 {active_ws['root']}（工作区：{active_ws['name']}）"
    )
    if not deps.PIL_OK:
        print("提示：未检测到 Pillow，将直接返回原图作为缩略图。")

    host = args.host or ("0.0.0.0" if args.lan else "127.0.0.1")
    port = args.port
    try:
        httpd = ThreadingHTTPServer((host, port), web.Handler)
    except OSError as exc:
        print(f"端口 {port} 启动失败：{exc}")
        sys.exit(1)
    httpd.daemon_threads = True

    local_url = f"http://127.0.0.1:{port}/"
    print(f"本机访问：{local_url}")
    if host in ("0.0.0.0", "::", ""):
        ips = local_ips()
        if ips:
            for ip in ips:
                print(f"局域网访问：http://{ip}:{port}/")
        else:
            print("局域网访问：未能自动获取本机 IP，请在「系统设置 → 网络」查看。")
        print("说明：局域网设备可浏览、切换工作区；新增/删除工作区、Finder 定位仅限本机。")
    else:
        print(f"监听地址：http://{host}:{port}/")
    print("按 Ctrl+C 停止。")
    if not args.no_open:
        threading.Timer(0.6, lambda: webbrowser.open(local_url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        annotations.flush_annotations()
        albums.flush_albums()
        index.flush_index_caches()
        httpd.server_close()


if __name__ == "__main__":
    main()
