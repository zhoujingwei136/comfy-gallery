"""服务端集成测试：工作区、缓存清理、标注和锁范围。

运行：python3 -m unittest discover -s tests -v
"""

from __future__ import annotations

import base64
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from comfy_gallery import (  # noqa: E402
    annotations,
    deps,
    index,
    paths,
    state,
    thumbs,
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

        self._saved_paths = {
            name: getattr(paths, name)
            for name in (
                "CONFIG_PATH",
                "ANNOTATIONS_PATH",
                "CACHE_DIR",
                "THUMB_DIR",
                "INDEX_DIR",
                "INDEX_CACHE_PATH",
            )
        }
        paths.CONFIG_PATH = self.base / "config.json"
        paths.ANNOTATIONS_PATH = self.base / "annotations.json"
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
        }
        annotations._annotations_cache.update(
            {
                "loaded": False,
                "data": {"version": 1, "roots": {}},
                "dirty": False,
                "epoch": 0,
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
        index.flush_index_caches()
        for name, value in self._saved_paths.items():
            setattr(paths, name, value)
        annotations._annotations_cache.update(self._saved_annotations)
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
    def request(self, path, method="GET", body=None):
        url = f"http://127.0.0.1:{self.port}{path}"
        data = None
        headers = {}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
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

    # -- 测试 ------------------------------------------------------------- #
    def test_legacy_config_migrates_and_reads_do_not_rewrite_config(self):
        payload = self.workspaces()
        self.assertTrue(payload["is_local"])
        self.assertEqual(len(payload["workspaces"]), 1)
        ws_id = payload["workspaces"][0]["id"]
        self.assertEqual(payload["workspaces"][0]["root"], str(self.img_a))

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
        self.assertEqual(ann_file["roots"][str(self.img_a)]["a1.png"]["rating"], 5)

        before_ann = paths.ANNOTATIONS_PATH.read_bytes()
        ann_mtime = paths.ANNOTATIONS_PATH.stat().st_mtime_ns
        time.sleep(0.02)
        for _ in range(3):
            self.images(ws_a)
        self.assertEqual(paths.ANNOTATIONS_PATH.read_bytes(), before_ann)
        self.assertEqual(paths.ANNOTATIONS_PATH.stat().st_mtime_ns, ann_mtime)

        self.assertEqual(self.images(ws_a)["annotations"]["a1.png"]["rating"], 5)
        self.assertEqual(self.images(ws_b)["annotations"], {})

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
        self.assertEqual(self.images(ws_a)["annotations"]["a1.png"]["rating"], 5)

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
        self.assertEqual(self.images(ws_a)["annotations"]["a1.png"]["rating"], 5)

        status, reloaded = self.request("/api/annotations/reload", "POST")
        self.assertEqual(status, 200, reloaded)
        self.assertEqual(reloaded["count"], 1)
        epoch1 = reloaded["epoch"]
        self.assertEqual(epoch1, epoch0 + 1)
        data = self.images(ws_a)
        self.assertEqual(data["annotations"]["a1.png"]["rating"], 2)
        self.assertEqual(data["annotations"]["a1.png"]["tags"], ["disk"])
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

        for ws_id, name in ((ws_a, "a1.png"), (ws_b, "b1.png")):
            with urllib.request.urlopen(
                f"http://127.0.0.1:{self.port}/api/thumb?name={name}&ws={ws_id}",
                timeout=10,
            ) as res:
                self.assertTrue(res.read().startswith(b"RIFF"))

        thumb_files = sorted((paths.THUMB_DIR).glob("*.webp"))
        self.assertEqual(len(thumb_files), 2)
        thumbs.cleanup_thumbs(ws_a)
        self.assertEqual(len(list(paths.THUMB_DIR.glob("*.webp"))), 2)

        status, removed = self.request(
            "/api/workspaces", "POST", {"action": "remove", "id": ws_b}
        )
        self.assertEqual(status, 200, removed)
        thumbs.cleanup_thumbs()
        self.assertEqual(len(list(paths.THUMB_DIR.glob("*.webp"))), 1)

        # 目录被清空但扫描成功时，也应清理该工作区的缩略图
        (self.img_a / "a1.png").unlink()
        self.images(ws_a)
        thumbs.cleanup_thumbs(ws_a)
        self.assertEqual(list(paths.THUMB_DIR.glob("*.webp")), [])

    def test_scanning_one_workspace_does_not_block_another(self):
        ws_a = self.workspaces()["workspaces"][0]["id"]
        ws_b = self.add_img_b()
        self.images(ws_a)
        self.images(ws_b)

        (self.img_a / "new.png").write_bytes(PNG_2X2)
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
