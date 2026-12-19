"""HTTP 路由与请求处理。"""
from __future__ import annotations

import json
import logging
import mimetypes
import os
import shutil
import subprocess
import urllib.parse
from http.server import BaseHTTPRequestHandler
from pathlib import Path

from . import albums, annotations, deps, index, paths, png, thumbs, util, views, workspace
from .state import LOCK as _lock, STATE

logger = logging.getLogger(__name__)

_JSON_POST_PATHS = {
    "/api/workspaces",
    "/api/albums",
    "/api/annotations",
    "/api/annotations/batch",
    "/api/reveal",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ComfyGallery/1.0"

    # -- 工具 ------------------------------------------------------------- #
    def _send(self, status, body=b"", ctype="application/octet-stream", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for key, val in (headers or {}).items():
            self.send_header(key, val)
        self.end_headers()
        if self.command != "HEAD" and body:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send(
            status,
            body,
            "application/json; charset=utf-8",
            {"Cache-Control": "no-store"},
        )

    def _error(self, message, status=400):
        self._json({"error": message}, status)

    def _client_is_local(self) -> bool:
        addr = self.client_address[0] if self.client_address else ""
        return addr in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _query(self):
        parsed = urllib.parse.urlparse(self.path)
        return parsed, urllib.parse.parse_qs(parsed.query)

    def _body_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {}

    def _origin_allowed(self) -> bool:
        """拒绝浏览器跨站 POST；命令行/测试不带 Origin 时放行。"""
        origin = self.headers.get("Origin")
        if not origin:
            return True
        host = (self.headers.get("Host") or "").strip().lower()
        if not host:
            return False
        try:
            parsed = urllib.parse.urlparse(origin)
        except ValueError:
            return False
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return False
        return parsed.netloc.lower() == host

    def _content_type_is_json(self) -> bool:
        ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        return ctype == "application/json"

    def _ws_id(self, query, body=None) -> str | None:
        """解析请求所属工作区；未带 ws 参数时使用默认工作区。"""
        raw = (query.get("ws") or [""])[0]
        if not raw and isinstance(body, dict):
            raw = str(body.get("ws") or "")
        raw = raw.strip()
        with _lock:
            if raw:
                return raw if raw in STATE["workspaces"] else None
            return STATE["active"]

    def _storage_status(self) -> dict:
        return {
            "config": workspace.storage_status(),
            "annotations": annotations.storage_status(),
            "albums": albums.storage_status(),
        }

    def _workspaces_payload(self) -> dict:
        return {
            **workspace.workspace_list(),
            "is_local": self._client_is_local(),
            "storage": self._storage_status(),
        }

    # -- 路由 ------------------------------------------------------------- #
    def do_GET(self):
        parsed, query = self._query()
        path = parsed.path

        try:
            if path in ("/", "/index.html"):
                return self._serve_static("index.html")
            if path.startswith("/static/"):
                return self._serve_static(path[len("/static/"):])
            if path == "/favicon.ico":
                return self._send(204)
            if path == "/api/workspaces":
                return self._json(self._workspaces_payload())
            if path == "/api/albums":
                return self._json(albums.list_payload())
            if path == "/api/album":
                album_id = (query.get("id") or [""])[0].strip()
                if not album_id:
                    return self._error("缺少相簿 id")
                force = (query.get("refresh") or [""])[0].lower() in ("1", "true", "yes")
                payload = views.album_payload(album_id, force_scan=force)
                if payload is None:
                    return self._error("相簿不存在", 404)
                return self._json(payload)
            if path == "/api/images":
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                return self._json(views.workspace_payload(ws_id))
            if path == "/api/meta":
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                return self._meta_api(query, ws_id)
            if path == "/api/thumb":
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                return self._thumb_api(query, ws_id)
            if path == "/api/image":
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                return self._image_api(query, ws_id)
            if path.startswith("/download/"):
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                return self._download_api(path[len("/download/"):], ws_id)
            if path == "/api/cache":
                return self._json(thumbs.cache_info())
            if path == "/api/status":
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                root = workspace.ws_root(ws_id)
                rt = index.runtime(ws_id)
                with rt["lock"]:
                    count = len(rt["entries"])
                return self._json(
                    {
                        "ws": ws_id,
                        "root": root,
                        "count": count,
                        "pil": deps.PIL_OK,
                        "root_exists": Path(root).is_dir(),
                        "dir_mtime_ns": str(index.dir_mtime(root)),
                        "storage": self._storage_status(),
                    }
                )
            return self._error("Not found", 404)
        except Exception:  # pragma: no cover
            logger.exception("GET %s 处理失败", path)
            return self._error("服务器内部错误", 500)

    do_HEAD = do_GET

    def do_POST(self):
        parsed, query = self._query()
        path = parsed.path
        if not self._origin_allowed():
            return self._error("禁止跨站请求", 403)
        if path in _JSON_POST_PATHS and not self._content_type_is_json():
            return self._error("Content-Type 必须是 application/json", 415)
        try:
            if path == "/api/workspaces":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                return self._workspaces_api()
            if path == "/api/albums/reload":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                info = albums.reload_albums()
                return self._json(
                    {**albums.list_payload(), **info, "storage": self._storage_status()}
                )
            if path == "/api/albums":
                return self._json(albums.handle_action(self._body_json()))
            if path == "/api/refresh":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                # 增量扫描：只解析新增或改动过的文件；顺手清理缓存
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                result = index.scan(ws_id)
                thumbs.maybe_auto_cleanup(ws_id)
                return self._json(result)
            if path == "/api/cache/clean":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                return self._json(thumbs.cleanup_thumbs())
            if path == "/api/annotations":
                ws_id = self._ws_id(query)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                return self._annotations_api(query, ws_id)
            if path == "/api/annotations/batch":
                return self._json(annotations.save_batch(self._body_json()))
            if path == "/api/annotations/reload":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                info = annotations.reload_annotations()
                return self._json({**info, "storage": self._storage_status()})
            if path == "/api/reveal":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                body = self._body_json()
                ws_id = self._ws_id(query, body)
                if not ws_id:
                    return self._error("工作区不存在", 404)
                return self._reveal_api(ws_id, body)
            return self._error("Not found", 404)
        except albums.AlbumsWriteError as exc:
            return self._error(str(exc), 500)
        except util.ReadOnlyStorageError as exc:
            return self._error(exc.message, 500)
        except util.StorageWriteError as exc:
            return self._error(exc.message, 500)
        except albums.AlbumError as exc:
            return self._error(exc.message, exc.status)
        except annotations.BatchError as exc:
            payload = {"error": exc.message}
            if exc.epoch is not None:
                payload["epoch"] = exc.epoch
            return self._json(payload, exc.status)
        except Exception:  # pragma: no cover
            logger.exception("POST %s 处理失败", path)
            return self._error("服务器内部错误", 500)

    # -- 静态文件 --------------------------------------------------------- #
    def _serve_static(self, rel: str):
        target = (paths.STATIC_DIR / rel).resolve()
        try:
            target.relative_to(paths.STATIC_DIR.resolve())
        except ValueError:
            return self._error("Forbidden", 403)
        if not target.is_file():
            return self._error("Not found", 404)
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript",):
            ctype += "; charset=utf-8"
        data = target.read_bytes()
        return self._send(200, data, ctype, {"Cache-Control": "no-cache"})

    # -- API -------------------------------------------------------------- #
    def _meta_api(self, query, ws_id):
        name = (query.get("name") or [""])[0]
        entry = index.entry_for(ws_id, name)
        if not entry:
            return self._json({"error": "未找到该图片"}, 404)
        src = Path(workspace.ws_root(ws_id)) / name
        prompt_raw = workflow_raw = None
        if src.suffix.lower() == ".png":
            meta = png.read_png(src)
            prompt_raw = meta.get("prompt")
            workflow_raw = meta.get("workflow")
        return self._json(
            {
                "name": name,
                "path": str(src),
                "prompt": _json_or_none(prompt_raw),
                "workflow": _json_or_none(workflow_raw),
            }
        )

    def _thumb_api(self, query, ws_id):
        name = (query.get("name") or [""])[0]
        root = workspace.ws_root(ws_id)
        entry = index.entry_for(ws_id, name)
        if not entry:
            return self._error("Not found", 404)
        try:
            width = int((query.get("w") or [paths.THUMB_WIDTH_DEFAULT])[0])
        except ValueError:
            width = paths.THUMB_WIDTH_DEFAULT
        width = max(paths.THUMB_WIDTH_MIN, min(width, paths.THUMB_WIDTH_MAX))
        src = Path(root) / name
        if not src.is_file():
            return self._error("Not found", 404)

        if deps.PIL_OK:
            dest = thumbs.thumb_file(root, name, entry, width)
            if thumbs.make_thumb(src, dest, width, ws_id):
                return self._send_file(
                    dest,
                    "image/webp",
                    cache="public, max-age=31536000, immutable",
                )
        return self._send_file(src, _mime(src), cache="public, max-age=86400")

    def _image_api(self, query, ws_id):
        name = (query.get("name") or [""])[0]
        entry = index.entry_for(ws_id, name)
        if not entry:
            return self._error("Not found", 404)
        src = Path(workspace.ws_root(ws_id)) / name
        if not src.is_file():
            return self._error("Not found", 404)
        download = (query.get("download") or [""])[0] in ("1", "true", "yes")
        return self._send_file(
            src,
            _mime(src),
            cache="public, max-age=3600",
            download_name=src.name if download else None,
        )

    def _download_api(self, encoded_name: str, ws_id):
        name = urllib.parse.unquote(encoded_name)
        entry = index.entry_for(ws_id, name)
        if not entry:
            return self._error("Not found", 404)
        src = Path(workspace.ws_root(ws_id)) / name
        if not src.is_file():
            return self._error("Not found", 404)
        return self._send_file(
            src,
            "application/octet-stream",
            cache="public, max-age=3600",
            download_name=src.name,
        )

    def _send_file(
        self,
        path: Path,
        ctype: str,
        cache: str,
        download_name: str | None = None,
    ):
        try:
            st = path.stat()
        except OSError:
            return self._error("Not found", 404)
        etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.end_headers()
            return
        headers = {"Cache-Control": cache, "ETag": etag}
        if download_name:
            # 同时给出 ASCII 回退名和 UTF-8 名，兼容旧版移动浏览器
            fallback = (
                download_name.encode("ascii", "replace")
                .decode("ascii")
                .replace('"', "'")
            )
            headers["Content-Disposition"] = (
                f'attachment; filename="{fallback}"; '
                f"filename*=UTF-8''{urllib.parse.quote(download_name)}"
            )
        try:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(st.st_size))
            for key, val in headers.items():
                self.send_header(key, val)
            self.end_headers()
            if self.command == "HEAD":
                return
            with open(path, "rb") as fh:
                shutil.copyfileobj(fh, self.wfile, 64 * 1024)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _workspaces_api(self):
        body = self._body_json()
        action = str(body.get("action") or "add").strip().lower()
        if action == "add":
            ws, error = workspace.add_workspace(str(body.get("root") or ""), str(body.get("name") or ""))
            if error:
                return self._error(error)
            return self._json({**self._workspaces_payload(), "workspace": ws})
        if action == "rename":
            ws, error = workspace.rename_workspace(
                str(body.get("id") or "").strip(), str(body.get("name") or "")
            )
            if error:
                return self._error(error)
            return self._json({**self._workspaces_payload(), "workspace": ws})
        if action == "remove":
            ws_id = str(body.get("id") or "").strip()
            payload, error = workspace.remove_workspace(ws_id)
            if error:
                return self._error(error)
            return self._json({**payload, "is_local": self._client_is_local(), "removed": ws_id})
        return self._error("未知操作")

    def _annotations_api(self, query, ws_id):
        body = self._body_json()
        name = str(body.get("name") or "")
        if not name:
            return self._error("缺少图片名称")
        rt = index.runtime(ws_id)
        root = workspace.ws_root(ws_id)
        with rt["lock"]:
            exists = name in rt["by_name"]
        if not exists:
            return self._error("未找到该图片", 404)
        expected_epoch = body.get("epoch")
        try:
            annotation = annotations.set_annotation(
                root, name, body, expected_epoch=expected_epoch
            )
        except annotations.AnnotationsReloaded:
            return self._json(
                {
                    "error": "标注已被重新加载，请刷新后重试",
                    "epoch": annotations.current_epoch(),
                },
                409,
            )
        return self._json({"ok": True, "name": name, "annotation": annotation})

    def _reveal_api(self, ws_id, body):
        name = body.get("name")
        root = workspace.ws_root(ws_id)
        if body.get("root"):
            target = root
        else:
            entry = index.entry_for(ws_id, name) if name else None
            if not entry:
                return self._error("未找到该图片", 404)
            target = str(Path(root) / entry["name"])
        if not os.path.exists(target):
            return self._error("路径不存在", 404)
        if body.get("root") or not name:
            subprocess.Popen(["open", target])
        else:
            subprocess.Popen(["open", "-R", target])
        return self._json({"ok": True})

    def log_message(self, fmt, *args):  # 安静一点，只留错误
        pass


def _json_or_none(raw: str | None):
    if not raw:
        return None
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return raw


def _mime(path: Path) -> str:
    ctype = mimetypes.guess_type(str(path))[0]
    return ctype or "application/octet-stream"
