#!/usr/bin/env python3
"""ComfyUI 本地图库：瀑布流浏览 + 提示词元数据查看。

仅依赖 Python 标准库；若安装了 Pillow 则用于生成缩略图。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    from PIL import Image, ImageOps

    PIL_OK = True
except Exception:  # pragma: no cover - Pillow 为可选依赖
    PIL_OK = False

mimetypes.add_type("application/manifest+json", ".webmanifest")

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"
CACHE_DIR = APP_DIR / ".cache"
THUMB_DIR = CACHE_DIR / "thumbs"
CONFIG_PATH = APP_DIR / "config.json"
ANNOTATIONS_PATH = APP_DIR / "annotations.json"
INDEX_CACHE_PATH = CACHE_DIR / "index.json"

DEFAULT_ROOT = str(Path.home() / "ComfyUI-Shared" / "output")
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"}
THUMB_WIDTH_DEFAULT = 600
THUMB_CACHE_MAX = 500 * 1024 * 1024    # 缩略图缓存上限
THUMB_CACHE_TARGET = 400 * 1024 * 1024  # 超限后清理到的目标大小
CLEAN_INTERVAL = 600                    # 自动清理的最小间隔（秒）

PNG_SIG = b"\x89PNG\r\n\x1a\n"
KSAMPLER_ISH = ("KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced")

_lock = threading.RLock()
_thumb_lock = threading.BoundedSemaphore(4)
_cleanup_lock = threading.Lock()

STATE = {
    "root": DEFAULT_ROOT,
    "entries": [],          # 列表，按文件名排序
    "by_name": {},          # 相对路径 -> entry
    "cache": {},            # abs path -> {"mtime_ns": int, "size": int, "data": {...}}
    "last_scan": 0.0,
}


# --------------------------------------------------------------------------- #
# 配置
# --------------------------------------------------------------------------- #
def load_config() -> None:
    root = DEFAULT_ROOT
    try:
        cfg = json.loads(CONFIG_PATH.read_text("utf-8"))
        if isinstance(cfg.get("root"), str) and cfg["root"].strip():
            root = os.path.expanduser(cfg["root"].strip())
    except Exception:
        pass
    STATE["root"] = os.path.abspath(root)


def save_config(root: str) -> None:
    CONFIG_PATH.write_text(
        json.dumps({"root": root}, ensure_ascii=False, indent=2), "utf-8"
    )


# --------------------------------------------------------------------------- #
# 收藏 / 评分 / 标签（按图片目录分别保存）
# --------------------------------------------------------------------------- #
def _read_annotations() -> dict:
    try:
        raw = json.loads(ANNOTATIONS_PATH.read_text("utf-8"))
    except Exception:
        raw = {}
    roots = raw.get("roots") if isinstance(raw, dict) else None
    if not isinstance(roots, dict):
        roots = {}
    return {"version": 1, "roots": roots}


def _write_annotations(data: dict) -> None:
    tmp = ANNOTATIONS_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
    tmp.replace(ANNOTATIONS_PATH)


def annotations_for_root(root: str) -> dict:
    root_map = _read_annotations()["roots"].get(root)
    if not isinstance(root_map, dict):
        return {}
    return {
        name: ann
        for name, ann in root_map.items()
        if isinstance(name, str) and isinstance(ann, dict)
    }


def normalize_annotation(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    favorite = bool(raw.get("favorite"))
    try:
        rating = int(raw.get("rating") or 0)
    except (TypeError, ValueError):
        rating = 0
    rating = max(0, min(5, rating))

    tags: list[str] = []
    seen: set[str] = set()
    raw_tags = raw.get("tags")
    if isinstance(raw_tags, list):
        for item in raw_tags:
            if not isinstance(item, str):
                continue
            tag = item.strip().lstrip("#").strip()[:32]
            if not tag:
                continue
            key = tag.casefold()
            if key in seen:
                continue
            seen.add(key)
            tags.append(tag)
            if len(tags) >= 20:
                break

    if not favorite and rating == 0 and not tags:
        return None
    return {"favorite": favorite, "rating": rating, "tags": tags}


def set_annotation(root: str, name: str, raw) -> dict | None:
    annotation = normalize_annotation(raw)
    with _lock:
        data = _read_annotations()
        root_map = data["roots"].get(root)
        if not isinstance(root_map, dict):
            root_map = {}
            data["roots"][root] = root_map
        if annotation is None:
            root_map.pop(name, None)
        else:
            root_map[name] = annotation
        if not root_map:
            data["roots"].pop(root, None)
        _write_annotations(data)
    return annotation


def load_index_cache() -> None:
    try:
        raw = json.loads(INDEX_CACHE_PATH.read_text("utf-8"))
        if isinstance(raw.get("entries"), dict):
            STATE["cache"] = raw["entries"]
    except Exception:
        STATE["cache"] = {}


def save_index_cache() -> None:
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = INDEX_CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(
            json.dumps({"entries": STATE["cache"]}, ensure_ascii=False),
            "utf-8",
        )
        tmp.replace(INDEX_CACHE_PATH)
    except Exception:
        pass


# --------------------------------------------------------------------------- #
# PNG 元数据读取（流式，只读文本块，不加载像素数据）
# --------------------------------------------------------------------------- #
def _decode_text(raw: bytes) -> str:
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin-1")


def _text_chunk(ctype: bytes, payload: bytes) -> tuple[str, str]:
    if ctype == b"tEXt":
        key, _, val = payload.partition(b"\x00")
        return key.decode("latin-1"), _decode_text(val)
    if ctype == b"zTXt":
        key, _, rest = payload.partition(b"\x00")
        return key.decode("latin-1"), _decode_text(zlib.decompress(rest[1:]))
    # iTXt
    key, _, rest = payload.partition(b"\x00")
    compressed = bool(rest[0]) if rest else False
    rest = rest[2:]
    _lang, _, rest = rest.partition(b"\x00")
    _translated, _, text = rest.partition(b"\x00")
    if compressed:
        text = zlib.decompress(text)
    return key.decode("latin-1"), _decode_text(text)


def read_png(path: Path) -> dict:
    out = {"width": 0, "height": 0, "prompt": None, "workflow": None}
    try:
        with open(path, "rb") as fh:
            if fh.read(8) != PNG_SIG:
                return out
            while True:
                hdr = fh.read(8)
                if len(hdr) < 8:
                    break
                length, ctype = struct.unpack(">I4s", hdr)
                if ctype == b"IHDR" and length >= 8:
                    data = fh.read(length)
                    out["width"], out["height"] = struct.unpack(">II", data[:8])
                    fh.seek(4, 1)
                elif ctype == b"IEND":
                    break
                elif ctype in (b"tEXt", b"zTXt", b"iTXt"):
                    payload = fh.read(length)
                    fh.seek(4, 1)  # CRC
                    try:
                        key, val = _text_chunk(ctype, payload)
                    except Exception:
                        continue
                    if key in ("prompt", "workflow"):
                        out[key] = val
                else:
                    fh.seek(length + 4, 1)
    except (OSError, struct.error):
        pass
    return out


# --------------------------------------------------------------------------- #
# 从 ComfyUI prompt 图中提取生成参数
# --------------------------------------------------------------------------- #
def _resolve(graph: dict, ref):
    if isinstance(ref, (list, tuple)) and ref and isinstance(ref[0], str):
        return graph.get(ref[0]), ref[0]
    return None, None


def _follow_scalar(graph: dict, value, depth: int = 0):
    """沿连线追值（例如 KSampler.seed -> SeedNode.seed）。"""
    while depth < 12:
        node, _ = _resolve(graph, value)
        if node is None:
            return value
        ins = node.get("inputs", {})
        for key in ("seed", "noise_seed", "value", "int", "float", "number"):
            if key in ins:
                value = ins[key]
                break
        else:
            return None
        depth += 1
    return None


def _text_from_conditioning(graph: dict, ref, depth: int = 0) -> str:
    node, _ = _resolve(graph, ref)
    if node is None or depth > 10:
        return ""
    ins = node.get("inputs", {})
    if isinstance(ins.get("text"), str):
        return ins["text"]
    if isinstance(ins.get("string"), str):
        return ins["string"]
    # ConditioningCombine / Concat / 自定义节点：继续往上游找文本
    for value in ins.values():
        if isinstance(value, (list, tuple)) and value and isinstance(value[0], str):
            text = _text_from_conditioning(graph, value, depth + 1)
            if text:
                return text
    return ""


def _pick_sampler(graph: dict):
    cands = []
    for nid, node in graph.items():
        ct = str(node.get("class_type") or "")
        if ct in KSAMPLER_ISH or ct.endswith("KSampler"):
            cands.append((nid, node))
    if not cands:
        return None, None

    def rank(pair):
        node = pair[1]
        latent, _ = _resolve(graph, node.get("inputs", {}).get("latent_image"))
        base = bool(latent and str(latent.get("class_type", "")).startswith("Empty"))
        return (0 if base else 1, str(pair[0]))

    cands.sort(key=rank)
    return cands[0]


def _model_chain(graph: dict, sampler) -> tuple[str | None, list]:
    model = None
    loras: list = []
    seen = set()

    def walk(ref, depth=0):
        nonlocal model
        node, nid = _resolve(graph, ref)
        if node is None or nid in seen or depth > 12:
            return
        seen.add(nid)
        ins = node.get("inputs", {})
        for key in ("unet_name", "ckpt_name", "model_name"):
            if isinstance(ins.get(key), str):
                if model is None:
                    model = ins[key]
                return
        if isinstance(ins.get("lora_name"), str):
            loras.append(
                {
                    "name": ins["lora_name"],
                    "strength": ins.get("strength_model", ins.get("strength", 1.0)),
                }
            )
        for key in ("model", "base_model"):
            if key in ins:
                walk(ins[key], depth + 1)

    if sampler:
        walk(sampler.get("inputs", {}).get("model"))
    return model, loras


def _find_name(graph: dict, keys: tuple) -> str | None:
    for node in graph.values():
        ins = node.get("inputs", {})
        for key in keys:
            if isinstance(ins.get(key), str):
                return ins[key]
    return None


def _latent_size(graph: dict, sampler):
    if sampler:
        lat, _ = _resolve(graph, sampler.get("inputs", {}).get("latent_image"))
        if lat:
            ins = lat.get("inputs", {})
            w, h = ins.get("width"), ins.get("height")
            if isinstance(w, int) and isinstance(h, int):
                return w, h
    for node in graph.values():
        if str(node.get("class_type", "")).startswith("Empty"):
            ins = node.get("inputs", {})
            w, h = ins.get("width"), ins.get("height")
            if isinstance(w, int) and isinstance(h, int):
                return w, h
    return None, None


def _num(value, cast):
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return cast(value)
    if isinstance(value, str):
        try:
            return cast(value)
        except ValueError:
            return None
    return None


def extract_meta(prompt) -> dict:
    info = {
        "model": None,
        "loras": [],
        "sampler": None,
        "scheduler": None,
        "steps": None,
        "cfg": None,
        "seed": None,
        "denoise": None,
        "clip": None,
        "vae": None,
        "positive": "",
        "negative": "",
        "latent_w": None,
        "latent_h": None,
    }
    if not isinstance(prompt, dict):
        return info

    _nid, sampler = _pick_sampler(prompt)
    if sampler is None:
        info["positive"] = _find_prompt_text(prompt, positive=True)
        info["negative"] = _find_prompt_text(prompt, positive=False)
    else:
        ins = sampler.get("inputs", {})
        pos_ref = ins.get("positive")
        neg_ref = ins.get("negative")
        if pos_ref is None or neg_ref is None:
            guider, _ = _resolve(prompt, ins.get("guider"))
            if guider:
                gi = guider.get("inputs", {})
                pos_ref = pos_ref if pos_ref is not None else gi.get("positive")
                neg_ref = neg_ref if neg_ref is not None else gi.get("negative")
        info["positive"] = _text_from_conditioning(prompt, pos_ref)
        info["negative"] = _text_from_conditioning(prompt, neg_ref)

        info["sampler"] = ins.get("sampler_name")
        info["scheduler"] = ins.get("scheduler")
        if info["sampler"] is None:
            s, _ = _resolve(prompt, ins.get("sampler"))
            if s:
                info["sampler"] = s.get("inputs", {}).get("sampler_name")

        info["steps"] = _num(ins.get("steps"), int)
        info["cfg"] = _num(ins.get("cfg"), float)
        info["denoise"] = _num(ins.get("denoise"), float)

        seed = ins.get("seed", ins.get("noise_seed"))
        if seed is None:
            noise, _ = _resolve(prompt, ins.get("noise"))
            if noise:
                seed = noise.get("inputs", {}).get("noise_seed")
        if seed is None:
            seed = _follow_scalar(prompt, ins.get("seed"))
        seed_val = _follow_scalar(prompt, seed) if seed is not None else None
        if seed_val is not None:
            info["seed"] = str(seed_val)

        # 沿 sigmas 链补全 steps / scheduler / denoise
        # （SamplerCustom 会经过 SplitSigmasDenoise 再到 BetaSamplingScheduler 等）
        if info["steps"] is None or info["scheduler"] is None or info["denoise"] is None:
            seen = set()
            ref = ins.get("sigmas")
            depth = 0
            while ref is not None and depth < 8:
                sch, sid = _resolve(prompt, ref)
                if sch is None or sid in seen:
                    break
                seen.add(sid)
                si = sch.get("inputs", {})
                if info["steps"] is None:
                    info["steps"] = _num(si.get("steps"), int)
                if info["scheduler"] is None:
                    name = si.get("scheduler")
                    if not isinstance(name, str):
                        ct = str(sch.get("class_type") or "")
                        name = ct if ct.endswith("Scheduler") else None
                    info["scheduler"] = name
                if info["denoise"] is None:
                    info["denoise"] = _num(si.get("denoise"), float)
                ref = si.get("sigmas")
                depth += 1

        info["model"], info["loras"] = _model_chain(prompt, sampler)

    if info["model"] is None:
        info["model"] = _find_name(prompt, ("unet_name", "ckpt_name"))
    info["clip"] = _find_name(prompt, ("clip_name",))
    info["vae"] = _find_name(prompt, ("vae_name",))
    info["latent_w"], info["latent_h"] = _latent_size(prompt, sampler)

    for key in ("positive", "negative"):
        if info[key] is None:
            info[key] = ""
        info[key] = str(info[key])
    return info


def _find_prompt_text(graph: dict, positive: bool) -> str:
    """没有采样器时的兜底：按标题猜测正/负提示词。"""
    hint = "positive" if positive else "negative"
    for node in graph.values():
        title = str(node.get("_meta", {}).get("title", "")).lower()
        if hint in title and isinstance(node.get("inputs", {}).get("text"), str):
            return node["inputs"]["text"]
    return ""


# --------------------------------------------------------------------------- #
# 扫描与索引
# --------------------------------------------------------------------------- #
def _image_dims(path: Path) -> tuple[int, int]:
    if not PIL_OK:
        return 0, 0
    try:
        with Image.open(path) as im:
            return int(im.width), int(im.height)
    except Exception:
        return 0, 0


def _build_entry(path: Path, rel: str, st: os.stat_result) -> dict:
    entry = {
        "name": rel,
        "file": path.name,
        "dir": os.path.dirname(rel),
        "size": st.st_size,
        "mtime": int(st.st_mtime * 1000),
        "width": 0,
        "height": 0,
        "model": None,
        "loras": [],
        "sampler": None,
        "scheduler": None,
        "steps": None,
        "cfg": None,
        "seed": None,
        "denoise": None,
        "clip": None,
        "vae": None,
        "positive": "",
        "negative": "",
        "has_prompt": False,
    }

    prompt_json = None
    if path.suffix.lower() == ".png":
        meta = read_png(path)
        entry["width"], entry["height"] = meta["width"], meta["height"]
        if meta["prompt"]:
            try:
                prompt_json = json.loads(meta["prompt"])
            except (ValueError, TypeError):
                prompt_json = None
    if not entry["width"] or not entry["height"]:
        entry["width"], entry["height"] = _image_dims(path)

    if prompt_json is not None:
        entry.update(extract_meta(prompt_json))
        entry["has_prompt"] = True
    return entry


def scan(force: bool = False) -> dict:
    with _lock:
        root = STATE["root"]
        root_path = Path(root)
        entries: list[dict] = []
        cache: dict = {} if force else dict(STATE["cache"])
        changed = force

        if root_path.is_dir():
            root_str = str(root_path)
            for dirpath, dirnames, filenames in os.walk(root_str):
                dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
                for fname in sorted(filenames):
                    if fname.startswith("."):
                        continue
                    if os.path.splitext(fname)[1].lower() not in IMAGE_EXTS:
                        continue
                    full = os.path.join(dirpath, fname)
                    try:
                        st = os.stat(full)
                    except OSError:
                        continue
                    key = full
                    cached = cache.get(key)
                    if (
                        cached
                        and cached.get("mtime_ns") == st.st_mtime_ns
                        and cached.get("size") == st.st_size
                    ):
                        entry = cached.get("data")
                    else:
                        entry = None
                    if entry is None:
                        rel = os.path.relpath(full, root_str)
                        entry = _build_entry(Path(full), rel, st)
                        cache[key] = {
                            "mtime_ns": st.st_mtime_ns,
                            "size": st.st_size,
                            "data": entry,
                        }
                        changed = True
                    entries.append(entry)

        entries.sort(key=lambda e: e["name"].lower())
        by_name = {e["name"]: e for e in entries}

        # 只保留当前根目录下的缓存，避免历史路径无限增长
        prefix = str(root_path) + os.sep
        cache = {k: v for k, v in cache.items() if k.startswith(prefix)}

        if len(cache) != len(STATE["cache"]):
            changed = True
        STATE["entries"] = entries
        STATE["by_name"] = by_name
        STATE["cache"] = cache
        STATE["last_scan"] = time.time()
        if changed:
            save_index_cache()
        result = {"root": root, "exists": root_path.is_dir(), "count": len(entries)}

    # 放在锁外，避免与手动清理互相等待
    if changed or not STATE.get("last_cleanup"):
        maybe_auto_cleanup()
    return result


def entry_for(name: str) -> dict | None:
    with _lock:
        return STATE["by_name"].get(name)


def _dir_mtime(root: str) -> int:
    try:
        return os.stat(root).st_mtime_ns
    except OSError:
        return 0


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


# --------------------------------------------------------------------------- #
# 缩略图
# --------------------------------------------------------------------------- #
def thumb_file(name: str, entry: dict, width: int) -> Path:
    raw = f"{STATE['root']}|{name}|{entry['mtime']}|{entry['size']}|{width}"
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:28]
    return THUMB_DIR / f"{digest}.webp"


def make_thumb(src: Path, dest: Path, width: int) -> bool:
    if not PIL_OK:
        return False
    with _thumb_lock:
        if dest.exists() and dest.stat().st_size > 0:
            return True
        try:
            THUMB_DIR.mkdir(parents=True, exist_ok=True)
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im)
                if getattr(im, "is_animated", False):
                    im.seek(0)
                im = im.convert("RGB") if im.mode not in ("RGB", "L") else im
                im.thumbnail((width, width * 6), Image.LANCZOS)
                tmp = dest.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
                im.save(tmp, "WEBP", quality=82, method=4)
                tmp.replace(dest)
        except Exception:
            return False

    # 大量首次浏览时也能周期性触发容量检查
    STATE["thumbs_since_cleanup"] = STATE.get("thumbs_since_cleanup", 0) + 1
    if STATE["thumbs_since_cleanup"] >= 40:
        STATE["thumbs_since_cleanup"] = 0
        maybe_auto_cleanup()
    return True


def cache_info() -> dict:
    count = 0
    thumb_bytes = 0
    if THUMB_DIR.is_dir():
        for path in THUMB_DIR.glob("*.webp"):
            try:
                st = path.stat()
            except OSError:
                continue
            count += 1
            thumb_bytes += st.st_size
    try:
        index_bytes = INDEX_CACHE_PATH.stat().st_size
    except OSError:
        index_bytes = 0
    return {
        "dir": str(CACHE_DIR),
        "thumb_dir": str(THUMB_DIR),
        "thumb_count": count,
        "thumb_bytes": thumb_bytes,
        "index_bytes": index_bytes,
        "total_bytes": thumb_bytes + index_bytes,
        "limit_bytes": THUMB_CACHE_MAX,
        "target_bytes": THUMB_CACHE_TARGET,
        "last_cleanup": STATE.get("last_cleanup", 0),
    }


def cleanup_thumbs() -> dict:
    """删除孤儿缩略图；超过上限时按最久未访问删除到目标大小。"""
    with _cleanup_lock:
        THUMB_DIR.mkdir(parents=True, exist_ok=True)
        with _lock:
            entries = list(STATE["entries"])
            entries_ok = bool(entries) and Path(STATE["root"]).is_dir()
            valid = {
                thumb_file(e["name"], e, THUMB_WIDTH_DEFAULT).name
                for e in entries
            }

        removed = 0
        freed = 0
        keep: list[tuple[float, int, Path]] = []

        for path in THUMB_DIR.glob("*.webp"):
            try:
                st = path.stat()
            except OSError:
                continue
            # 没有有效索引时不做孤儿删除，避免误删
            if entries_ok and path.name not in valid:
                try:
                    path.unlink()
                    removed += 1
                    freed += st.st_size
                    continue
                except OSError:
                    pass
            keep.append((max(st.st_atime, st.st_mtime), st.st_size, path))

        total = sum(item[1] for item in keep)
        if total > THUMB_CACHE_MAX:
            keep.sort(key=lambda item: item[0])
            for _used, size, path in keep:
                if total <= THUMB_CACHE_TARGET:
                    break
                try:
                    path.unlink()
                    total -= size
                    removed += 1
                    freed += size
                except OSError:
                    pass

        STATE["last_cleanup"] = time.time()
        STATE["thumbs_since_cleanup"] = 0
        info = cache_info()
        info.update({"removed": removed, "freed_bytes": freed})
        return info


def maybe_auto_cleanup() -> None:
    now = time.time()
    if now - STATE.get("last_cleanup", 0) >= CLEAN_INTERVAL:
        try:
            cleanup_thumbs()
        except Exception:
            pass


# --------------------------------------------------------------------------- #
# 目录浏览（用于设置中选路径）
# --------------------------------------------------------------------------- #
def _count_images(path: Path, limit: int = 4000) -> tuple[int, bool]:
    """递归统计图片数量；最多遍历 limit 个文件，超限时只报「>=limit」。"""
    seen = 0
    found = 0
    for _dirpath, dirnames, filenames in os.walk(path):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        for f in filenames:
            seen += 1
            if os.path.splitext(f)[1].lower() in IMAGE_EXTS:
                found += 1
            if seen >= limit:
                return found, True
    return found, False


def browse(path_str: str) -> dict:
    if not path_str:
        path_str = str(Path.home())
    path = Path(os.path.expanduser(path_str)).resolve()
    if not path.is_dir():
        return {"error": f"目录不存在：{path}"}
    dirs = []
    try:
        for child in sorted(path.iterdir(), key=lambda p: p.name.lower()):
            if child.is_dir() and not child.name.startswith("."):
                try:
                    immediate = sum(
                        1
                        for f in child.iterdir()
                        if f.is_file()
                        and os.path.splitext(f.name)[1].lower() in IMAGE_EXTS
                    )
                except OSError:
                    immediate = 0
                dirs.append({"name": child.name, "path": str(child), "images": immediate})
    except OSError as exc:
        return {"error": str(exc)}
    count, capped = _count_images(path)
    parent = str(path.parent) if path.parent != path else None
    return {
        "path": str(path),
        "parent": parent,
        "dirs": dirs,
        "images": count,
        "capped": capped,
    }


# --------------------------------------------------------------------------- #
# HTTP 服务
# --------------------------------------------------------------------------- #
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
            if path == "/api/images":
                return self._json(self._images_payload())
            if path == "/api/meta":
                return self._meta_api(query)
            if path == "/api/thumb":
                return self._thumb_api(query)
            if path == "/api/image":
                return self._image_api(query)
            if path.startswith("/download/"):
                return self._download_api(path[len("/download/"):])
            if path == "/api/browse":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                return self._json(browse((query.get("path") or [""])[0]))
            if path == "/api/cache":
                return self._json(cache_info())
            if path == "/api/status":
                with _lock:
                    return self._json(
                        {
                            "root": STATE["root"],
                            "count": len(STATE["entries"]),
                            "pil": PIL_OK,
                            "root_exists": Path(STATE["root"]).is_dir(),
                            "dir_mtime_ns": str(_dir_mtime(STATE["root"])),
                        }
                    )
            return self._error("Not found", 404)
        except Exception as exc:  # pragma: no cover
            return self._error(f"服务器错误：{exc}", 500)

    do_HEAD = do_GET

    def do_POST(self):
        parsed, _query = self._query()
        path = parsed.path
        try:
            if path == "/api/config":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                return self._config_api()
            if path == "/api/refresh":
                # 增量扫描：只解析新增或改动过的文件；顺手清理缓存
                result = scan()
                result = {**result, **cleanup_thumbs()}
                return self._json(result)
            if path == "/api/cache/clean":
                return self._json(cleanup_thumbs())
            if path == "/api/annotations":
                return self._annotations_api()
            if path == "/api/reveal":
                if not self._client_is_local():
                    return self._error("该操作仅限本机访问", 403)
                return self._reveal_api()
            return self._error("Not found", 404)
        except Exception as exc:  # pragma: no cover
            return self._error(f"服务器错误：{exc}", 500)

    # -- 静态文件 --------------------------------------------------------- #
    def _serve_static(self, rel: str):
        target = (STATIC_DIR / rel).resolve()
        try:
            target.relative_to(STATIC_DIR.resolve())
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
    def _images_payload(self):
        scan()  # 每次请求都做一次轻量扫描（stat 命中缓存），新图立刻可见
        with _lock:
            return {
                "root": STATE["root"],
                "exists": Path(STATE["root"]).is_dir(),
                "dir_mtime_ns": str(_dir_mtime(STATE["root"])),
                "images": list(STATE["entries"]),
                "annotations": annotations_for_root(STATE["root"]),
            }

    def _meta_api(self, query):
        name = (query.get("name") or [""])[0]
        entry = entry_for(name)
        if not entry:
            return self._json({"error": "未找到该图片"}, 404)
        src = Path(STATE["root"]) / name
        prompt_raw = workflow_raw = None
        if src.suffix.lower() == ".png":
            meta = read_png(src)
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

    def _thumb_api(self, query):
        name = (query.get("name") or [""])[0]
        entry = entry_for(name)
        if not entry:
            return self._error("Not found", 404)
        try:
            width = int((query.get("w") or [THUMB_WIDTH_DEFAULT])[0])
        except ValueError:
            width = THUMB_WIDTH_DEFAULT
        width = max(120, min(width, 1280))
        src = Path(STATE["root"]) / name
        if not src.is_file():
            return self._error("Not found", 404)

        if PIL_OK:
            dest = thumb_file(name, entry, width)
            if make_thumb(src, dest, width):
                return self._send_file(
                    dest,
                    "image/webp",
                    cache="public, max-age=31536000, immutable",
                )
        return self._send_file(src, _mime(src), cache="public, max-age=86400")

    def _image_api(self, query):
        name = (query.get("name") or [""])[0]
        entry = entry_for(name)
        if not entry:
            return self._error("Not found", 404)
        src = Path(STATE["root"]) / name
        if not src.is_file():
            return self._error("Not found", 404)
        download = (query.get("download") or [""])[0] in ("1", "true", "yes")
        return self._send_file(
            src,
            _mime(src),
            cache="public, max-age=3600",
            download_name=src.name if download else None,
        )

    def _download_api(self, encoded_name: str):
        name = urllib.parse.unquote(encoded_name)
        entry = entry_for(name)
        if not entry:
            return self._error("Not found", 404)
        src = Path(STATE["root"]) / name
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
        data = path.read_bytes()
        return self._send(200, data, ctype, headers)

    def _config_api(self):
        body = self._body_json()
        root = str(body.get("root") or "").strip()
        if not root:
            return self._error("路径不能为空")
        root = os.path.abspath(os.path.expanduser(root))
        if not os.path.isdir(root):
            return self._error(f"目录不存在：{root}")
        if not os.access(root, os.R_OK | os.X_OK):
            return self._error(f"没有读取权限：{root}")
        with _lock:
            STATE["root"] = root
            STATE["cache"] = {}
        save_config(root)
        result = scan(force=True)
        save_index_cache()
        cleanup_thumbs()
        return self._json(result)

    def _annotations_api(self):
        body = self._body_json()
        name = str(body.get("name") or "")
        if not name:
            return self._error("缺少图片名称")
        with _lock:
            exists = name in STATE["by_name"]
            root = STATE["root"]
        if not exists:
            return self._error("未找到该图片", 404)
        annotation = set_annotation(root, name, body)
        return self._json({"ok": True, "name": name, "annotation": annotation})

    def _reveal_api(self):
        body = self._body_json()
        name = body.get("name")
        if body.get("root"):
            target = STATE["root"]
        else:
            entry = entry_for(name) if name else None
            if not entry:
                return self._error("未找到该图片", 404)
            target = str(Path(STATE["root"]) / entry["name"])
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


# --------------------------------------------------------------------------- #
# 入口
# --------------------------------------------------------------------------- #
def main():
    parser = argparse.ArgumentParser(description="ComfyUI 本地图库")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--root", help="图片目录，默认读取 config.json")
    parser.add_argument("--no-open", action="store_true", help="不自动打开浏览器")
    parser.add_argument("--lan", action="store_true", help="允许局域网其他设备访问（监听 0.0.0.0）")
    parser.add_argument("--host", help="自定义监听地址，默认 127.0.0.1")
    args = parser.parse_args()

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    load_config()
    if args.root:
        root = os.path.abspath(os.path.expanduser(args.root))
        if os.path.isdir(root):
            STATE["root"] = root
            save_config(root)
        else:
            print(f"警告：目录不存在，沿用 {STATE['root']}")
    load_index_cache()

    t0 = time.time()
    result = scan()
    print(
        f"已索引 {result['count']} 张图片（{time.time() - t0:.2f}s）来自 {STATE['root']}"
    )
    if not PIL_OK:
        print("提示：未检测到 Pillow，将直接返回原图作为缩略图。")

    host = args.host or ("0.0.0.0" if args.lan else "127.0.0.1")
    port = args.port
    try:
        httpd = ThreadingHTTPServer((host, port), Handler)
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
        print("说明：局域网设备可浏览图库；修改目录、浏览文件夹、Finder 定位仅限本机。")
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
        save_index_cache()
        httpd.server_close()


if __name__ == "__main__":
    main()
