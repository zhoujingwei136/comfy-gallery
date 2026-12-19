"""服务端集成测试：工作区、相簿、缓存清理、标注和锁范围。

运行：python3 -m unittest discover -s tests -v
"""

from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from comfy_gallery import (  # noqa: E402
    albums,
    annotations,
    deps,
    index,
    paths,
    state,
    thumbs,
    util,
    web,
    workspace,
)


PNG_2X2 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg=="
)


class WorkspaceServerTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.base = Path(self.tmpdir.name)
        self.img_a = self.base / "imgA"
        self.img_b = self.base / "imgB"
        self.img_a.mkdir()
        self.img_b.mkdir()
        (self.img_a / "a1.png").write_bytes(PNG_2X2)
        (self.img_b / "b1.png").write_bytes(PNG_2X2)
        self.root_a = util.abs_root(str(self.img_a))
        self.root_b = util.abs_root(str(self.img_b))

        self._saved_paths = {
            name: getattr(paths, name)
            for name in (
                "CONFIG_PATH",
                "ANNOTATIONS_PATH",
                "ALBUMS_PATH",
                "CACHE_DIR",
                "THUMB_DIR",
                "INDEX_DIR",
                "INDEX_CACHE_PATH",
            )
        }
        paths.CONFIG_PATH = self.base / "config.json"
        paths.ANNOTATIONS_PATH = self.base / "annotations.json"
        paths.ALBUMS_PATH = self.base / "albums.json"
        paths.CACHE_DIR = self.base / ".cache"
        paths.THUMB_DIR = paths.CACHE_DIR / "thumbs"
        paths.INDEX_DIR = paths.CACHE_DIR / "index"
        paths.INDEX_CACHE_PATH = paths.CACHE_DIR / "index.json"
        paths.CONFIG_PATH.write_text(
            json.dumps({"root": str(self.img_a)}, ensure_ascii=False), "utf-8"
        )

        self._saved_annotations = {
            "loaded": annotations._annotations_cache["loaded"],
            "data": annotations._annotations_cache["data"],
            "dirty": annotations._annotations_cache["dirty"],
            "epoch": annotations._annotations_cache["epoch"],
            "read_only": annotations._annotations_cache.get("read_only", False),
            "backup_path": annotations._annotations_cache.get("backup_path"),
        }
        annotations._annotations_cache.update(
            {
                "loaded": False,
                "data": {"version": 1, "roots": {}},
                "dirty": False,
                "epoch": 0,
                "read_only": False,
                "backup_path": None,
            }
        )
        self._saved_albums = {
            "loaded": albums._albums_cache["loaded"],
            "dirty": albums._albums_cache.get("dirty", False),
            "read_only": albums._albums_cache.get("read_only", False),
            "backup_path": albums._albums_cache.get("backup_path"),
            "data": albums._albums_cache["data"],
        }
        albums._albums_cache.update(
            {
                "loaded": False,
                "dirty": False,
                "read_only": False,
                "backup_path": None,
                "data": {"version": 1, "albums": []},
            }
        )
        state.STATE.update(
            {
                "workspaces": {},
                "order": [],
                "active": "",
                "runtimes": {},
                "last_cleanup": 0.0,
                "thumbs_since_cleanup": 0,
            }
        )
        workspace.load_config()

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), web.Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        annotations.flush_annotations()
        albums.flush_albums()
        index.flush_index_caches()
        for name, value in self._saved_paths.items():
            setattr(paths, name, value)
        annotations._annotations_cache.update(self._saved_annotations)
        albums._albums_cache.update(self._saved_albums)
        state.STATE.update(
            {
                "workspaces": {},
                "order": [],
                "active": "",
                "runtimes": {},
                "last_cleanup": 0.0,
                "thumbs_since_cleanup": 0,
            }
        )
        self.tmpdir.cleanup()

    # -- 测试工具 --------------------------------------------------------- #
    def request(self, path, method="GET", body=None, headers=None):
        url = f"http://127.0.0.1:{self.port}{path}"
        data = None
        req_headers = dict(headers or {})
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            req_headers.setdefault("Content-Type", "application/json")
        req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                return res.status, json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    def workspaces(self):
        _status, payload = self.request("/api/workspaces")
        return payload

    def add_img_b(self):
        status, payload = self.request(
            "/api/workspaces",
            "POST",
            {"action": "add", "root": str(self.img_b), "name": "B"},
        )
        self.assertEqual(status, 200, payload)
        return payload["workspace"]["id"]

    def images(self, ws_id, path="/api/images"):
        status, payload = self.request(f"{path}?ws={ws_id}")
        self.assertEqual(status, 200, payload)
        return payload

    def image_entry(self, ws_id, name):
        data = self.images(ws_id)
        return next(img for img in data["images"] if img["name"] == name)

    def force_refresh(self, ws_id):
        status, payload = self.request(f"/api/refresh?ws={ws_id}", "POST")
        self.assertEqual(status, 200, payload)
        return payload

    # -- 测试 ------------------------------------------------------------- #
    def test_legacy_config_migrates_and_reads_do_not_rewrite_config(self):
        payload = self.workspaces()
        self.assertTrue(payload["is_local"])
        self.assertEqual(len(payload["workspaces"]), 1)
        for key in ("config", "annotations", "albums"):
            self.assertEqual(payload["storage"][key], {"read_only": False, "backup": None})
        ws_id = payload["workspaces"][0]["id"]
        self.assertEqual(payload["workspaces"][0]["root"], self.root_a)

        cfg = json.loads(paths.CONFIG_PATH.read_text("utf-8"))
        self.assertEqual(cfg["version"], 2)
        self.assertEqual(cfg["active"], ws_id)

        before = paths.CONFIG_PATH.read_bytes()
        mtime = paths.CONFIG_PATH.stat().st_mtime_ns
        time.sleep(0.02)
        self.images(ws_id)
        self.request(f"/api/status?ws={ws_id}")
        self.workspaces()
        self.assertEqual(paths.CONFIG_PATH.read_bytes(), before)
        self.assertEqual(paths.CONFIG_PATH.stat().st_mtime_ns, mtime)

    def test_workspace_crud_and_annotations_are_isolated(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()

        data_a = self.images(ws_a)
        data_b = self.images(ws_b)
        self.assertEqual([img["name"] for img in data_a["images"]], ["a1.png"])
        self.assertEqual([img["name"] for img in data_b["images"]], ["b1.png"])

        status, err = self.request(
            "/api/workspaces", "POST", {"action": "add", "root": str(self.img_a)}
        )
        self.assertEqual(status, 400)
        self.assertIn("已是工作区", err["error"])

        status, renamed = self.request(
            "/api/workspaces",
            "POST",
            {"action": "rename", "id": ws_b, "name": "B 工作区"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(renamed["workspace"]["name"], "B 工作区")

        status, saved = self.request(
            f"/api/annotations?ws={ws_a}",
            "POST",
            {"name": "a1.png", "favorite": True, "rating": 5, "tags": ["x"]},
        )
        self.assertEqual(status, 200, saved)
        annotations.flush_annotations()
        ann_file = json.loads(paths.ANNOTATIONS_PATH.read_text("utf-8"))
        self.assertEqual(ann_file["roots"][self.root_a]["a1.png"]["rating"], 5)

        before_ann = paths.ANNOTATIONS_PATH.read_bytes()
        ann_mtime = paths.ANNOTATIONS_PATH.stat().st_mtime_ns
        time.sleep(0.02)
        for _ in range(3):
            self.images(ws_a)
        self.assertEqual(paths.ANNOTATIONS_PATH.read_bytes(), before_ann)
        self.assertEqual(paths.ANNOTATIONS_PATH.stat().st_mtime_ns, ann_mtime)

        self.assertEqual(self.image_entry(ws_a, "a1.png")["rating"], 5)
        self.assertEqual(self.image_entry(ws_b, "b1.png")["favorite"], False)
        self.assertNotIn("annotations", self.images(ws_a))

        status, removed = self.request(
            "/api/workspaces", "POST", {"action": "remove", "id": ws_b}
        )
        self.assertEqual(status, 200, removed)
        self.assertEqual(removed["active"], ws_a)
        self.assertEqual(len(removed["workspaces"]), 1)

        status, err = self.request(
            "/api/workspaces", "POST", {"action": "remove", "id": ws_a}
        )
        self.assertEqual(status, 400, err)

        status, err = self.request("/api/images?ws=ws_missing")
        self.assertEqual(status, 404, err)

    def test_annotations_reload_from_disk(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        epoch0 = self.images(ws_a)["annotations_epoch"]
        self.assertEqual(epoch0, 0)
        status, saved = self.request(
            f"/api/annotations?ws={ws_a}",
            "POST",
            {"name": "a1.png", "favorite": True, "rating": 5, "epoch": epoch0},
        )
        self.assertEqual(status, 200, saved)
        annotations.flush_annotations()
        self.assertEqual(self.image_entry(ws_a, "a1.png")["rating"], 5)

        # 模拟用户在服务运行期间手动恢复/编辑 annotations.json
        paths.ANNOTATIONS_PATH.write_text(
            json.dumps(
                {
                    "version": 1,
                    "roots": {
                        str(self.img_a): {
                            "a1.png": {
                                "favorite": False,
                                "rating": 2,
                                "tags": ["disk"],
                            }
                        }
                    },
                },
                ensure_ascii=False,
            ),
            "utf-8",
        )
        # 重新加载前仍使用内存缓存
        self.assertEqual(self.image_entry(ws_a, "a1.png")["rating"], 5)

        status, reloaded = self.request("/api/annotations/reload", "POST")
        self.assertEqual(status, 200, reloaded)
        self.assertEqual(reloaded["count"], 1)
        self.assertFalse(reloaded["read_only"])
        self.assertIsNone(reloaded["backup_path"])
        epoch1 = reloaded["epoch"]
        self.assertEqual(epoch1, epoch0 + 1)
        data = self.images(ws_a)
        entry = next(img for img in data["images"] if img["name"] == "a1.png")
        self.assertEqual(entry["rating"], 2)
        self.assertEqual(entry["tags"], ["disk"])
        self.assertEqual(data["annotations_epoch"], epoch1)

        # 旧标签页携带重新加载前的 epoch 保存时应被拒绝
        status, err = self.request(
            f"/api/annotations?ws={ws_a}",
            "POST",
            {"name": "a1.png", "favorite": True, "rating": 4, "epoch": epoch0},
        )
        self.assertEqual(status, 409, err)
        self.assertEqual(err["epoch"], epoch1)

        status, saved = self.request(
            f"/api/annotations?ws={ws_a}",
            "POST",
            {"name": "a1.png", "favorite": True, "rating": 4, "epoch": epoch1},
        )
        self.assertEqual(status, 200, saved)

    def test_invalid_workspace_id_is_replaced_and_index_path_guarded(self):
        with self.assertRaises(ValueError):
            paths.index_file("../escape")

        paths.CONFIG_PATH.write_text(
            json.dumps(
                {
                    "version": 2,
                    "active": "../escape",
                    "workspaces": [
                        {
                            "id": "../escape",
                            "name": "bad",
                            "root": str(self.img_a),
                        }
                    ],
                },
                ensure_ascii=False,
            ),
            "utf-8",
        )
        workspace.load_config()
        payload = workspace.workspace_list()
        self.assertEqual(len(payload["workspaces"]), 1)
        ws_id = payload["workspaces"][0]["id"]
        self.assertNotEqual(ws_id, "../escape")
        self.assertTrue(paths.valid_ws_id(ws_id))
        self.assertEqual(payload["active"], ws_id)

    def test_thumbnail_cleanup_does_not_delete_other_workspace(self):
        if not deps.PIL_OK:
            self.skipTest("未安装 Pillow，缩略图测试跳过")
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.images(ws_a)
        self.images(ws_b)

        urls = [
            (f"/api/thumb?name=a1.png&ws={ws_a}", "a1.png"),
            (f"/api/thumb?name=a1.png&ws={ws_a}&w=400", "a1.png"),
            (f"/api/thumb?name=b1.png&ws={ws_b}", "b1.png"),
        ]
        for url, _name in urls:
            with urllib.request.urlopen(
                f"http://127.0.0.1:{self.port}{url}",
                timeout=10,
            ) as res:
                self.assertTrue(res.read().startswith(b"RIFF"))

        thumb_files = sorted((paths.THUMB_DIR).glob("*.webp"))
        self.assertEqual(len(thumb_files), 3)
        self.assertTrue(any("-w400.webp" in p.name for p in thumb_files))

        # 清理当前工作区时，默认宽度和自定义宽度缩略图都应保留
        thumbs.cleanup_thumbs(ws_a)
        self.assertEqual(len(list(paths.THUMB_DIR.glob("*.webp"))), 3)

        status, removed = self.request(
            "/api/workspaces", "POST", {"action": "remove", "id": ws_b}
        )
        self.assertEqual(status, 200, removed)
        thumbs.cleanup_thumbs()
        self.assertEqual(len(list(paths.THUMB_DIR.glob("*.webp"))), 2)

        # 目录被清空但扫描成功时，也应清理该工作区的全部宽度缩略图
        (self.img_a / "a1.png").unlink()
        self.force_refresh(ws_a)
        thumbs.cleanup_thumbs(ws_a)
        self.assertEqual(list(paths.THUMB_DIR.glob("*.webp")), [])

    def test_album_cross_workspace_crud_and_annotations(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.assertEqual(self.images(ws_a)["images"][0]["wsId"], ws_a)
        self.assertEqual(self.images(ws_b)["images"][0]["wsId"], ws_b)

        status, created = self.request(
            "/api/albums",
            "POST",
            {
                "action": "create",
                "name": "精选",
                "items": [
                    {"ws": ws_a, "name": "a1.png"},
                    {"ws": ws_b, "name": "b1.png"},
                ],
            },
        )
        self.assertEqual(status, 200, created)
        album_id = created["album"]["id"]
        self.assertEqual(created["album"]["count"], 2)

        listing = self.request("/api/albums")[1]
        self.assertEqual(listing["albums"][0]["name"], "精选")

        status, detail = self.request(f"/api/album?id={album_id}")
        self.assertEqual(status, 200, detail)
        self.assertEqual(detail["kind"], "album")
        for key in ("kind", "ws", "wsName", "root", "exists", "images", "annotations_epoch"):
            self.assertIn(key, detail)
        self.assertNotIn("annotations", detail)
        self.assertEqual(len(detail["images"]), 2)
        self.assertEqual({img["wsId"] for img in detail["images"]}, {ws_a, ws_b})

        status, saved = self.request(
            f"/api/annotations?ws={ws_b}",
            "POST",
            {"name": "b1.png", "favorite": True, "rating": 4, "tags": ["pick"]},
        )
        self.assertEqual(status, 200, saved)
        detail = self.request(f"/api/album?id={album_id}")[1]
        image_b = next(img for img in detail["images"] if img["wsId"] == ws_b)
        self.assertTrue(image_b["favorite"])
        self.assertEqual(image_b["rating"], 4)
        self.assertEqual(image_b["tags"], ["pick"])

        status, added = self.request(
            "/api/albums",
            "POST",
            {
                "action": "add_items",
                "id": album_id,
                "items": [{"ws": ws_a, "name": "a1.png"}],
            },
        )
        self.assertEqual(status, 200, added)
        self.assertEqual(added["added"], 0)

        status, renamed = self.request(
            "/api/albums",
            "POST",
            {"action": "rename", "id": album_id, "name": "我的精选"},
        )
        self.assertEqual(status, 200, renamed)
        self.assertEqual(renamed["album"]["name"], "我的精选")

        (self.img_b / "b1.png").unlink()
        detail = self.request(f"/api/album?id={album_id}&refresh=1")[1]
        self.assertEqual(len(detail["images"]), 1)
        self.assertEqual(detail["missing"], 1)

        status, removed = self.request(
            "/api/albums",
            "POST",
            {
                "action": "remove_items",
                "id": album_id,
                "items": [{"ws": ws_b, "name": "b1.png"}],
            },
        )
        self.assertEqual(status, 200, removed)
        self.assertEqual(removed["removed"], 1)
        detail = self.request(f"/api/album?id={album_id}")[1]
        self.assertEqual(len(detail["images"]), 1)
        self.assertEqual(detail["missing"], 0)

        status, err = self.request(
            "/api/albums",
            "POST",
            {
                "action": "create",
                "name": "bad",
                "items": [{"ws": ws_a, "name": "missing.png"}],
            },
        )
        self.assertEqual(status, 400, err)

        status, deleted = self.request(
            "/api/albums", "POST", {"action": "delete", "id": album_id}
        )
        self.assertEqual(status, 200, deleted)
        self.assertEqual(self.request("/api/albums")[1]["albums"], [])

    def test_album_item_survives_workspace_remove_and_readd(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.images(ws_a)
        self.images(ws_b)

        status, created = self.request(
            "/api/albums",
            "POST",
            {
                "action": "create",
                "name": "跨区",
                "items": [
                    {"ws": ws_a, "name": "a1.png"},
                    {"ws": ws_b, "name": "b1.png"},
                ],
            },
        )
        self.assertEqual(status, 200, created)
        album_id = created["album"]["id"]

        status, _removed = self.request(
            "/api/workspaces", "POST", {"action": "remove", "id": ws_b}
        )
        self.assertEqual(status, 200)
        detail = self.request(f"/api/album?id={album_id}")[1]
        self.assertEqual(len(detail["images"]), 1)
        self.assertEqual(detail["missing"], 1)

        new_ws_b = self.add_img_b()
        detail = self.request(f"/api/album?id={album_id}")[1]
        self.assertEqual(len(detail["images"]), 2)
        self.assertEqual(detail["missing"], 0)
        image_b = next(img for img in detail["images"] if img["name"] == "b1.png")
        self.assertEqual(image_b["wsId"], new_ws_b)

    def test_annotations_batch_is_cross_workspace_and_atomic(self):
        # 两个工作区放同名图片，验证批量接口按 ws + name 区分图片
        (self.img_b / "a1.png").write_bytes(PNG_2X2)
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        epoch = self.images(ws_a)["annotations_epoch"]

        status, saved = self.request(
            "/api/annotations/batch",
            "POST",
            {
                "epoch": epoch,
                "items": [
                    {
                        "ws": ws_a,
                        "name": "a1.png",
                        "favorite": True,
                        "rating": 4,
                        "tags": ["x"],
                    },
                    {
                        "ws": ws_b,
                        "name": "a1.png",
                        "favorite": False,
                        "rating": 2,
                        "tags": ["y"],
                    },
                ],
            },
        )
        self.assertEqual(status, 200, saved)
        self.assertEqual(len(saved["annotations"]), 2)
        self.assertEqual(saved["annotations"][0]["annotation"]["rating"], 4)
        self.assertEqual(saved["annotations"][1]["annotation"]["rating"], 2)
        self.assertEqual(self.image_entry(ws_a, "a1.png")["rating"], 4)
        self.assertEqual(self.image_entry(ws_b, "a1.png")["rating"], 2)

        # 重新加载标注后，旧 epoch 的整批请求必须整体拒绝
        annotations.flush_annotations()
        annotations.reload_annotations()
        status, err = self.request(
            "/api/annotations/batch",
            "POST",
            {
                "epoch": epoch,
                "items": [{"ws": ws_a, "name": "a1.png", "rating": 1}],
            },
        )
        self.assertEqual(status, 409, err)
        self.assertEqual(self.image_entry(ws_a, "a1.png")["rating"], 4)

        # 只要有一条图片不存在，整批都不能写入
        status, err = self.request(
            "/api/annotations/batch",
            "POST",
            {
                "items": [
                    {"ws": ws_a, "name": "a1.png", "rating": 5},
                    {"ws": ws_b, "name": "missing.png", "rating": 1},
                ],
            },
        )
        self.assertEqual(status, 404, err)
        self.assertEqual(self.image_entry(ws_a, "a1.png")["rating"], 4)

    def test_album_prune_missing_removes_deleted_workspace_items(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.images(ws_a)
        self.images(ws_b)
        status, created = self.request(
            "/api/albums",
            "POST",
            {
                "action": "create",
                "name": "待清理",
                "items": [
                    {"ws": ws_a, "name": "a1.png"},
                    {"ws": ws_b, "name": "b1.png"},
                ],
            },
        )
        self.assertEqual(status, 200, created)
        album_id = created["album"]["id"]

        status, _removed = self.request(
            "/api/workspaces", "POST", {"action": "remove", "id": ws_b}
        )
        self.assertEqual(status, 200)
        detail = self.request(f"/api/album?id={album_id}")[1]
        self.assertEqual(detail["missing"], 1)

        # 已删除的工作区无法通过 remove_items 解析，必须由服务端直接清理
        status, pruned = self.request(
            "/api/albums",
            "POST",
            {"action": "prune_missing", "id": album_id},
        )
        self.assertEqual(status, 200, pruned)
        self.assertEqual(pruned["removed"], 1)
        self.assertEqual(pruned["album"]["count"], 1)
        self.assertEqual(pruned["albums"][0]["count"], 1)
        detail = self.request(f"/api/album?id={album_id}")[1]
        self.assertEqual(detail["missing"], 0)
        self.assertEqual(len(detail["images"]), 1)

        status, pruned_again = self.request(
            "/api/albums",
            "POST",
            {"action": "prune_missing", "id": album_id},
        )
        self.assertEqual(status, 200, pruned_again)
        self.assertEqual(pruned_again["removed"], 0)

    def test_album_prune_skips_temporarily_unavailable_workspace(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.images(ws_a)
        self.images(ws_b)
        status, created = self.request(
            "/api/albums",
            "POST",
            {
                "action": "create",
                "name": "临时不可用",
                "items": [
                    {"ws": ws_a, "name": "a1.png"},
                    {"ws": ws_b, "name": "b1.png"},
                ],
            },
        )
        self.assertEqual(status, 200, created)
        album_id = created["album"]["id"]

        # B 工作区已从注册表删除，应该清理；A 只是目录暂时不可用，必须保留
        status, _removed = self.request(
            "/api/workspaces", "POST", {"action": "remove", "id": ws_b}
        )
        self.assertEqual(status, 200)
        moved = self.base / "imgA-moved"
        self.img_a.rename(moved)
        status, pruned = self.request(
            "/api/albums",
            "POST",
            {"action": "prune_missing", "id": album_id},
        )
        self.assertEqual(status, 200, pruned)
        self.assertEqual(pruned["removed"], 1)
        self.assertEqual(pruned["skipped"], 1)
        self.assertEqual(pruned["skipped_workspaces"], 1)
        self.assertEqual(pruned["album"]["count"], 1)

        # 目录恢复后，A 的相簿引用仍然存在
        moved.rename(self.img_a)
        detail = self.request(f"/api/album?id={album_id}&refresh=1")[1]
        self.assertEqual(detail["missing"], 0)
        self.assertEqual(len(detail["images"]), 1)
        self.assertEqual(detail["images"][0]["name"], "a1.png")

    def test_albums_reload_and_write_failure(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        status, created = self.request(
            "/api/albums",
            "POST",
            {
                "action": "create",
                "name": "内存相簿",
                "items": [{"ws": ws_a, "name": "a1.png"}],
            },
        )
        self.assertEqual(status, 200, created)
        album_id = created["album"]["id"]

        # 模拟服务运行期间手动替换 albums.json
        paths.ALBUMS_PATH.write_text(
            json.dumps(
                {
                    "version": 1,
                    "albums": [
                        {
                            "id": "al_from_disk",
                            "name": "磁盘相簿",
                            "createdAt": 1,
                            "updatedAt": 1,
                            "items": [
                                {
                                    "root": str(self.img_a),
                                    "name": "a1.png",
                                    "addedAt": 1,
                                }
                            ],
                        }
                    ],
                },
                ensure_ascii=False,
            ),
            "utf-8",
        )
        self.assertEqual(self.request("/api/albums")[1]["albums"][0]["name"], "内存相簿")
        status, reloaded = self.request("/api/albums/reload", "POST")
        self.assertEqual(status, 200, reloaded)
        self.assertEqual(reloaded["album_count"], 1)
        self.assertFalse(reloaded["read_only"])
        self.assertIsNone(reloaded["backup_path"])
        self.assertEqual(reloaded["albums"][0]["name"], "磁盘相簿")
        self.assertEqual(self.request("/api/albums")[1]["albums"][0]["name"], "磁盘相簿")

        # 把相簿文件路径换成目录，模拟写盘失败；接口应报错且内存状态回滚
        paths.ALBUMS_PATH.unlink()
        paths.ALBUMS_PATH.mkdir()
        status, err = self.request(
            "/api/albums",
            "POST",
            {"action": "rename", "id": "al_from_disk", "name": "不应保存"},
        )
        self.assertEqual(status, 500, err)
        self.assertIn("保存相簿失败", err["error"])
        current = self.request("/api/albums")[1]
        self.assertEqual(current["albums"][0]["name"], "磁盘相簿")

        status, err = self.request(
            "/api/albums",
            "POST",
            {
                "action": "remove_items",
                "id": "al_from_disk",
                "items": [{"ws": ws_a, "name": "a1.png"}],
            },
        )
        self.assertEqual(status, 500, err)
        detail = self.request("/api/album?id=al_from_disk")[1]
        self.assertEqual(len(detail["images"]), 1)


    def test_scan_freshness_and_workspace_payload_shape(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        data = self.images(ws_a)
        for key in (
            "kind",
            "ws",
            "wsName",
            "root",
            "exists",
            "dir_mtime_ns",
            "images",
            "annotations_epoch",
        ):
            self.assertIn(key, data)
        self.assertNotIn("annotations", data)
        image = data["images"][0]
        for key in ("wsId", "wsName", "favorite", "rating", "tags"):
            self.assertIn(key, image)

        rt = index.runtime(ws_a)
        with rt["lock"]:
            rt["last_scan"] = time.time()
        (self.img_a / "late.png").write_bytes(PNG_2X2)
        # 短时间内的重复请求复用最近一次扫描结果，不立即 os.walk
        names = [img["name"] for img in self.images(ws_a)["images"]]
        self.assertNotIn("late.png", names)
        self.assertTrue(index.ensure_fresh(ws_a, max_age=60).get("skipped"))

        # 显式刷新会强制扫描
        self.force_refresh(ws_a)
        names = [img["name"] for img in self.images(ws_a)["images"]]
        self.assertIn("late.png", names)

    def test_root_normalization_migrates_config_annotations_and_albums(self):
        raw = str(self.img_a) + "/."
        self.assertNotEqual(util.abs_root(raw), raw)

        paths.CONFIG_PATH.write_text(
            json.dumps({"root": raw}, ensure_ascii=False), "utf-8"
        )
        annotations._annotations_cache.update(
            {
                "loaded": False,
                "data": {"version": 1, "roots": {}},
                "dirty": False,
                "epoch": 0,
            }
        )
        albums._albums_cache.update(
            {"loaded": False, "dirty": False, "data": {"version": 1, "albums": []}}
        )
        paths.ANNOTATIONS_PATH.write_text(
            json.dumps(
                {
                    "version": 1,
                    "roots": {
                        raw: {
                            "a1.png": {
                                "favorite": True,
                                "rating": 3,
                                "tags": [],
                            }
                        }
                    },
                },
                ensure_ascii=False,
            ),
            "utf-8",
        )
        paths.ALBUMS_PATH.write_text(
            json.dumps(
                {
                    "version": 1,
                    "albums": [
                        {
                            "id": "al_legacy",
                            "name": "旧路径",
                            "items": [{"root": raw, "name": "a1.png"}],
                        }
                    ],
                },
                ensure_ascii=False,
            ),
            "utf-8",
        )

        workspace.load_config()
        payload = self.workspaces()
        self.assertEqual(payload["workspaces"][0]["root"], self.root_a)
        ws_id = payload["workspaces"][0]["id"]

        annotations.reload_annotations()
        self.assertEqual(self.image_entry(ws_id, "a1.png")["rating"], 3)

        albums.reload_albums()
        status, detail = self.request("/api/album?id=al_legacy")
        self.assertEqual(status, 200, detail)
        self.assertEqual(detail["missing"], 0)
        self.assertEqual(detail["images"][0]["name"], "a1.png")

        annotations.flush_annotations()
        ann_file = json.loads(paths.ANNOTATIONS_PATH.read_text("utf-8"))
        self.assertIn(self.root_a, ann_file["roots"])
        self.assertNotIn(raw, ann_file["roots"])
        albums.flush_albums()
        album_file = json.loads(paths.ALBUMS_PATH.read_text("utf-8"))
        self.assertEqual(album_file["albums"][0]["items"][0]["root"], self.root_a)

        # 通过符号链接指向同一目录时，不应重复注册工作区
        link = self.base / "linkA"
        try:
            os.symlink(self.img_a, link)
        except OSError:
            return
        status, err = self.request(
            "/api/workspaces", "POST", {"action": "add", "root": str(link)}
        )
        self.assertEqual(status, 400, err)
        self.assertIn("已是工作区", err["error"])

    def test_album_service_helpers(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.images(ws_a)
        self.images(ws_b)

        resolved, error = albums.resolve_item_refs(
            [
                {"ws": ws_a, "name": "a1.png"},
                {"ws": ws_b, "name": "b1.png"},
                {"ws": ws_a, "name": "a1.png"},
            ]
        )
        self.assertIsNone(error)
        self.assertEqual(len(resolved), 2)
        self.assertEqual({item["root"] for item in resolved}, {self.root_a, self.root_b})

        _items, error = albums.resolve_item_refs([{"ws": ws_a, "name": "missing.png"}])
        self.assertIn("图片不存在", error)

        album, error = albums.create_album("直接服务", resolved)
        self.assertIsNone(error)
        workspace.remove_workspace(ws_b)
        pruned = albums.prune_missing(album["id"])
        self.assertEqual(pruned["removed"], 1)
        self.assertEqual(pruned["album"]["count"], 1)

    def test_annotations_flush_failure_logs_and_keeps_dirty(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        self.images(ws_a)
        status, saved = self.request(
            f"/api/annotations?ws={ws_a}",
            "POST",
            {"name": "a1.png", "rating": 5},
        )
        self.assertEqual(status, 200, saved)
        if paths.ANNOTATIONS_PATH.exists():
            paths.ANNOTATIONS_PATH.unlink()
        paths.ANNOTATIONS_PATH.mkdir()
        try:
            with self.assertLogs("comfy_gallery.annotations", level="ERROR"):
                annotations.flush_annotations()
            self.assertTrue(annotations._annotations_cache["dirty"])
        finally:
            paths.ANNOTATIONS_PATH.rmdir()


    def test_corrupt_annotations_backs_up_and_enters_read_only(self):
        original = "{ not valid json"
        paths.ANNOTATIONS_PATH.write_text(original, "utf-8")
        payload = self.workspaces()
        ws_a = payload["workspaces"][0]["id"]
        self.assertTrue(payload["storage"]["annotations"]["read_only"])
        self.assertTrue(payload["storage"]["annotations"]["backup"])
        self.assertFalse(payload["storage"]["config"]["read_only"])
        self.assertFalse(payload["storage"]["albums"]["read_only"])
        data = self.images(ws_a)
        self.assertEqual(data["images"][0]["favorite"], False)
        backups = sorted(self.base.glob("annotations.json.corrupt-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text("utf-8"), original)
        self.assertEqual(paths.ANNOTATIONS_PATH.read_text("utf-8"), original)

        status, status_payload = self.request(f"/api/status?ws={ws_a}")
        self.assertEqual(status, 200, status_payload)
        self.assertTrue(status_payload["storage"]["annotations"]["read_only"])
        self.assertEqual(
            status_payload["storage"]["annotations"]["backup"], str(backups[0])
        )

        status, err = self.request(
            f"/api/annotations?ws={ws_a}",
            "POST",
            {"name": "a1.png", "rating": 5},
        )
        self.assertEqual(status, 500, err)
        self.assertIn("只读保护", err["error"])
        status, err = self.request(
            "/api/annotations/batch",
            "POST",
            {"items": [{"ws": ws_a, "name": "a1.png", "rating": 5}]},
        )
        self.assertEqual(status, 500, err)
        self.assertIn("只读保护", err["error"])
        self.assertEqual(paths.ANNOTATIONS_PATH.read_text("utf-8"), original)

        # 文件仍损坏时重新加载不应伪装成功，响应要明确说明仍为只读
        status, still_bad = self.request("/api/annotations/reload", "POST")
        self.assertEqual(status, 200, still_bad)
        self.assertTrue(still_bad["read_only"])
        self.assertTrue(still_bad["backup_path"])
        self.assertTrue(still_bad["storage"]["annotations"]["read_only"])
        self.assertTrue(Path(still_bad["backup_path"]).is_file())

        # 手动修复文件后重新加载，恢复正常写入
        paths.ANNOTATIONS_PATH.write_text(
            json.dumps({"version": 1, "roots": {}}, ensure_ascii=False), "utf-8"
        )
        status, reloaded = self.request("/api/annotations/reload", "POST")
        self.assertEqual(status, 200, reloaded)
        self.assertFalse(reloaded["read_only"])
        self.assertIsNone(reloaded["backup_path"])
        self.assertFalse(reloaded["storage"]["annotations"]["read_only"])
        status, saved = self.request(
            f"/api/annotations?ws={ws_a}",
            "POST",
            {"name": "a1.png", "rating": 5},
        )
        self.assertEqual(status, 200, saved)
        self.assertEqual(self.image_entry(ws_a, "a1.png")["rating"], 5)

    def test_corrupt_albums_backs_up_and_enters_read_only(self):
        original = '{"albums": [broken'
        paths.ALBUMS_PATH.write_text(original, "utf-8")
        status, listing = self.request("/api/albums")
        self.assertEqual(status, 200, listing)
        self.assertEqual(listing["albums"], [])
        backups = sorted(self.base.glob("albums.json.corrupt-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text("utf-8"), original)

        payload = self.workspaces()
        self.assertTrue(payload["storage"]["albums"]["read_only"])
        self.assertEqual(payload["storage"]["albums"]["backup"], str(backups[0]))

        status, err = self.request(
            "/api/albums",
            "POST",
            {"action": "create", "name": "新相簿", "items": []},
        )
        self.assertEqual(status, 500, err)
        self.assertIn("只读保护", err["error"])
        self.assertEqual(paths.ALBUMS_PATH.read_text("utf-8"), original)

        status, still_bad = self.request("/api/albums/reload", "POST")
        self.assertEqual(status, 200, still_bad)
        self.assertTrue(still_bad["read_only"])
        self.assertTrue(still_bad["backup_path"])
        self.assertTrue(still_bad["storage"]["albums"]["read_only"])
        self.assertTrue(Path(still_bad["backup_path"]).is_file())

        paths.ALBUMS_PATH.write_text(
            json.dumps({"version": 1, "albums": []}, ensure_ascii=False), "utf-8"
        )
        status, reloaded = self.request("/api/albums/reload", "POST")
        self.assertEqual(status, 200, reloaded)
        self.assertFalse(reloaded["read_only"])
        self.assertIsNone(reloaded["backup_path"])
        self.assertFalse(reloaded["storage"]["albums"]["read_only"])
        status, created = self.request(
            "/api/albums",
            "POST",
            {"action": "create", "name": "新相簿", "items": []},
        )
        self.assertEqual(status, 200, created)
        self.assertEqual(created["album"]["name"], "新相簿")

    def test_corrupt_config_backs_up_and_blocks_workspace_writes(self):
        original = "{ broken config"
        paths.CONFIG_PATH.write_text(original, "utf-8")
        workspace.load_config()
        backups = sorted(self.base.glob("config.json.corrupt-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text("utf-8"), original)
        self.assertEqual(paths.CONFIG_PATH.read_text("utf-8"), original)
        payload = self.workspaces()
        self.assertEqual(len(payload["workspaces"]), 1)
        self.assertTrue(payload["storage"]["config"]["read_only"])
        self.assertEqual(payload["storage"]["config"]["backup"], str(backups[0]))

        status, err = self.request(
            "/api/workspaces",
            "POST",
            {"action": "add", "root": str(self.img_b), "name": "B"},
        )
        self.assertEqual(status, 500, err)
        self.assertIn("只读保护", err["error"])
        self.assertEqual(paths.CONFIG_PATH.read_text("utf-8"), original)
        self.assertEqual(len(self.workspaces()["workspaces"]), 1)

        # 修复文件并重新加载配置后恢复正常
        paths.CONFIG_PATH.write_text(
            json.dumps({"root": str(self.img_a)}, ensure_ascii=False), "utf-8"
        )
        workspace.load_config()
        status, added = self.request(
            "/api/workspaces",
            "POST",
            {"action": "add", "root": str(self.img_b), "name": "B"},
        )
        self.assertEqual(status, 200, added)
        self.assertEqual(len(added["workspaces"]), 2)

    def test_config_write_failure_rolls_back_workspace_changes(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        original_name = self.workspaces()["workspaces"][0]["name"]
        paths.CONFIG_PATH.unlink()
        paths.CONFIG_PATH.mkdir()
        try:
            status, err = self.request(
                "/api/workspaces",
                "POST",
                {"action": "add", "root": str(self.img_b), "name": "B"},
            )
            self.assertEqual(status, 500, err)
            self.assertIn("保存 config.json 失败", err["error"])
            self.assertEqual(len(self.workspaces()["workspaces"]), 1)

            status, err = self.request(
                "/api/workspaces",
                "POST",
                {"action": "rename", "id": ws_a, "name": "新名称"},
            )
            self.assertEqual(status, 500, err)
            self.assertEqual(self.workspaces()["workspaces"][0]["name"], original_name)
        finally:
            paths.CONFIG_PATH.rmdir()

    def test_post_rejects_cross_origin_and_non_json_content_type(self):
        status, err = self.request(
            "/api/albums",
            "POST",
            {"action": "delete", "id": "al_missing"},
            headers={"Origin": "http://evil.example"},
        )
        self.assertEqual(status, 403, err)
        self.assertIn("禁止跨站请求", err["error"])

        host = f"127.0.0.1:{self.port}"
        status, err = self.request(
            "/api/albums",
            "POST",
            {"action": "rename", "id": "al_missing", "name": "x"},
            headers={"Origin": f"http://{host}"},
        )
        self.assertEqual(status, 400, err)
        self.assertIn("相簿不存在", err["error"])

        status, err = self.request(
            "/api/albums",
            "POST",
            {"action": "delete", "id": "al_missing"},
            headers={"Content-Type": "text/plain"},
        )
        self.assertEqual(status, 415, err)
        self.assertIn("Content-Type", err["error"])

        status, err = self.request("/api/albums", "POST")
        self.assertEqual(status, 415, err)

        status, err = self.request(
            "/api/refresh",
            "POST",
            headers={"Origin": "http://evil.example"},
        )
        self.assertEqual(status, 403, err)

    def test_maintenance_endpoints_are_local_only_but_album_writes_stay_lan_open(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        self.images(ws_a)
        with mock.patch.object(web.Handler, "_client_is_local", return_value=False):
            status, err = self.request("/api/refresh?ws=" + ws_a, "POST")
            self.assertEqual(status, 403, err)
            self.assertIn("仅限本机", err["error"])

            status, err = self.request("/api/cache/clean", "POST")
            self.assertEqual(status, 403, err)
            self.assertIn("仅限本机", err["error"])

            status, err = self.request(
                "/api/workspaces", "POST", {"action": "add", "root": str(self.img_b)}
            )
            self.assertEqual(status, 403, err)

            # 相簿与标注是局域网协作功能，保持可用
            status, created = self.request(
                "/api/albums",
                "POST",
                {"action": "create", "name": "LAN 相簿", "items": []},
            )
            self.assertEqual(status, 200, created)
            status, saved = self.request(
                f"/api/annotations?ws={ws_a}",
                "POST",
                {"name": "a1.png", "rating": 4},
            )
            self.assertEqual(status, 200, saved)

    def test_unexpected_errors_do_not_leak_details(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        original = web.views.workspace_payload

        def boom(_ws_id):
            raise RuntimeError("secret-detail-must-not-leak")

        web.views.workspace_payload = boom
        try:
            with self.assertLogs("comfy_gallery.web", level="ERROR"):
                status, err = self.request(f"/api/images?ws={ws_a}")
        finally:
            web.views.workspace_payload = original
        self.assertEqual(status, 500, err)
        self.assertEqual(err["error"], "服务器内部错误")
        self.assertNotIn("secret-detail", json.dumps(err, ensure_ascii=False))

    def test_annotation_and_album_item_checks_reuse_existing_index(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        self.images(ws_a)
        rt = index.runtime(ws_a)
        old_stamp = time.time() - 3600
        with rt["lock"]:
            rt["last_scan"] = old_stamp

        status, saved = self.request(
            "/api/annotations/batch",
            "POST",
            {"items": [{"ws": ws_a, "name": "a1.png", "rating": 4}]},
        )
        self.assertEqual(status, 200, saved)
        with rt["lock"]:
            self.assertEqual(rt["last_scan"], old_stamp)

        status, created = self.request(
            "/api/albums",
            "POST",
            {"action": "create", "name": "空相簿", "items": []},
        )
        self.assertEqual(status, 200, created)
        album_id = created["album"]["id"]
        with rt["lock"]:
            rt["last_scan"] = old_stamp
        status, added = self.request(
            "/api/albums",
            "POST",
            {
                "action": "add_items",
                "id": album_id,
                "items": [{"ws": ws_a, "name": "a1.png"}],
            },
        )
        self.assertEqual(status, 200, added)
        self.assertEqual(added["added"], 1)
        with rt["lock"]:
            self.assertEqual(rt["last_scan"], old_stamp)

    def test_scanning_one_workspace_does_not_block_another(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.images(ws_a)
        self.images(ws_b)

        (self.img_a / "new.png").write_bytes(PNG_2X2)
        rt_a = index.runtime(ws_a)
        with rt_a["lock"]:
            rt_a["last_scan"] = 0.0
        original = index._build_entry
        started = threading.Event()
        release = threading.Event()

        def slow_build(path, rel, st):
            if Path(path).name == "new.png":
                started.set()
                release.wait(timeout=10)
            return original(path, rel, st)

        index._build_entry = slow_build
        result_holder = {}

        def load_a():
            result_holder["a"] = self.request(f"/api/images?ws={ws_a}")

        worker = threading.Thread(target=load_a)
        worker.start()
        try:
            self.assertTrue(started.wait(timeout=5), "A 工作区扫描没有开始")
            t0 = time.time()
            data_b = self.images(ws_b)
            elapsed = time.time() - t0
            self.assertLess(elapsed, 1.5, "扫描 A 时 B 的请求被阻塞了")
            self.assertEqual([img["name"] for img in data_b["images"]], ["b1.png"])
        finally:
            release.set()
            worker.join(timeout=10)
            index._build_entry = original

        status, data_a = result_holder["a"]
        self.assertEqual(status, 200, data_a)
        self.assertIn("new.png", [img["name"] for img in data_a["images"]])


if __name__ == "__main__":
    unittest.main()
