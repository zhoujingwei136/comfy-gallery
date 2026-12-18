"""核心解析测试：PNG 文本块读取与 ComfyUI 生成参数提取。

运行：python3 -m unittest discover -s tests -v
"""

from __future__ import annotations

import json
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from comfy_gallery import comfy_meta, png  # noqa: E402

PNG_SIG = b"\x89PNG\r\n\x1a\n"


def _chunk(ctype: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + ctype + data + b"\x00\x00\x00\x00"


def _png(chunks: list[bytes], width: int = 64, height: int = 48) -> bytes:
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        PNG_SIG
        + _chunk(b"IHDR", ihdr)
        + b"".join(chunks)
        + _chunk(b"IEND", b"")
    )


def _tEXt(key: str, value: str) -> bytes:
    return _chunk(b"tEXt", key.encode("latin-1") + b"\x00" + value.encode("utf-8"))


def _zTXt(key: str, value: str) -> bytes:
    payload = (
        key.encode("latin-1")
        + b"\x00\x00"
        + zlib.compress(value.encode("utf-8"))
    )
    return _chunk(b"zTXt", payload)


def _iTXt(key: str, value: str, compressed: bool = False) -> bytes:
    text = value.encode("utf-8")
    if compressed:
        text = zlib.compress(text)
    payload = (
        key.encode("latin-1")
        + b"\x00"
        + bytes([1 if compressed else 0, 0])
        + b"en\x00"
        + b"translated\x00"
        + text
    )
    return _chunk(b"iTXt", payload)


class PngReadTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, name: str, data: bytes) -> Path:
        path = self.dir / name
        path.write_bytes(data)
        return path

    def test_read_tEXt_prompt_workflow_and_dimensions(self):
        prompt = json.dumps({"1": {"class_type": "KSampler"}}, ensure_ascii=False)
        workflow = json.dumps({"nodes": []})
        path = self.write(
            "basic.png",
            _png(
                [_tEXt("prompt", prompt), _tEXt("workflow", workflow), _tEXt("comment", "ignored")],
                width=896,
                height=1344,
            ),
        )
        meta = png.read_png(path)
        self.assertEqual(meta["width"], 896)
        self.assertEqual(meta["height"], 1344)
        self.assertEqual(json.loads(meta["prompt"]), {"1": {"class_type": "KSampler"}})
        self.assertEqual(json.loads(meta["workflow"]), {"nodes": []})

    def test_read_zTXt_and_iTXt_compressed_and_plain(self):
        zh_prompt = json.dumps({"text": "一只猫"}, ensure_ascii=False)
        path = self.write(
            "chunks.png",
            _png(
                [
                    _zTXt("prompt", zh_prompt),
                    _iTXt("workflow", '{"nodes":[1]}', compressed=False),
                    _iTXt("comment", "ignored", compressed=True),
                ],
                width=128,
                height=96,
            ),
        )
        meta = png.read_png(path)
        self.assertEqual(meta["width"], 128)
        self.assertEqual(meta["height"], 96)
        self.assertEqual(json.loads(meta["prompt"]), {"text": "一只猫"})
        self.assertEqual(json.loads(meta["workflow"]), {"nodes": [1]})

        compressed_path = self.write(
            "compressed.png",
            _png([_iTXt("prompt", '{"a": "压缩文本"}', compressed=True)]),
        )
        meta = png.read_png(compressed_path)
        self.assertEqual(json.loads(meta["prompt"]), {"a": "压缩文本"})

    def test_no_metadata_invalid_png_and_corrupt_chunk(self):
        plain = self.write("plain.png", _png([], width=32, height=24))
        meta = png.read_png(plain)
        self.assertEqual((meta["width"], meta["height"]), (32, 24))
        self.assertIsNone(meta["prompt"])
        self.assertIsNone(meta["workflow"])

        not_png = self.write("not.png", b"not a png at all")
        meta = png.read_png(not_png)
        self.assertEqual(
            meta,
            {"width": 0, "height": 0, "prompt": None, "workflow": None},
        )

        # 损坏的 zTXt 会被忽略，不影响后续文本块
        corrupt_z = _chunk(b"zTXt", b"prompt\x00\x00not-zlib")
        path = self.write(
            "corrupt.png",
            _png([corrupt_z, _tEXt("workflow", "{}")]),
        )
        meta = png.read_png(path)
        self.assertIsNone(meta["prompt"])
        self.assertEqual(meta["workflow"], "{}")

        missing = png.read_png(self.dir / "missing.png")
        self.assertEqual(missing["prompt"], None)


class ComfyMetaTests(unittest.TestCase):
    def test_ksampler_basic_with_lora_and_embeddings(self):
        graph = {
            "ckpt": {
                "class_type": "CheckpointLoaderSimple",
                "inputs": {"ckpt_name": "model.safetensors"},
            },
            "lora": {
                "class_type": "LoraLoader",
                "inputs": {
                    "model": ["ckpt", 0],
                    "clip": ["ckpt", 1],
                    "lora_name": "detail.safetensors",
                    "strength_model": 0.7,
                    "strength_clip": 0.5,
                },
            },
            "clip_loader": {
                "class_type": "CLIPLoader",
                "inputs": {"clip_name": "clip.safetensors"},
            },
            "vae_loader": {
                "class_type": "VAELoader",
                "inputs": {"vae_name": "vae.safetensors"},
            },
            "pos": {
                "class_type": "CLIPTextEncode",
                "inputs": {"text": "a cute cat", "clip": ["lora", 1]},
            },
            "neg": {
                "class_type": "CLIPTextEncode",
                "inputs": {"text": "blurry", "clip": ["lora", 1]},
            },
            "latent": {
                "class_type": "EmptyLatentImage",
                "inputs": {"width": 768, "height": 1024, "batch_size": 1},
            },
            "sampler": {
                "class_type": "KSampler",
                "inputs": {
                    "seed": 12345,
                    "steps": 20,
                    "cfg": 7.5,
                    "sampler_name": "euler",
                    "scheduler": "karras",
                    "denoise": 1.0,
                    "model": ["lora", 0],
                    "positive": ["pos", 0],
                    "negative": ["neg", 0],
                    "latent_image": ["latent", 0],
                },
            },
        }
        info = comfy_meta.extract_meta(graph)
        self.assertEqual(info["model"], "model.safetensors")
        self.assertEqual(
            info["loras"],
            [{"name": "detail.safetensors", "strength": 0.7}],
        )
        self.assertEqual(info["sampler"], "euler")
        self.assertEqual(info["scheduler"], "karras")
        self.assertEqual(info["steps"], 20)
        self.assertAlmostEqual(info["cfg"], 7.5)
        self.assertEqual(info["seed"], "12345")
        self.assertAlmostEqual(info["denoise"], 1.0)
        self.assertEqual(info["clip"], "clip.safetensors")
        self.assertEqual(info["vae"], "vae.safetensors")
        self.assertEqual(info["positive"], "a cute cat")
        self.assertEqual(info["negative"], "blurry")
        self.assertEqual((info["latent_w"], info["latent_h"]), (768, 1024))

    def test_sampler_custom_sigmas_chain_and_guider(self):
        graph = {
            "ckpt": {
                "class_type": "UNETLoader",
                "inputs": {"unet_name": "unet.safetensors"},
            },
            "pos": {"class_type": "CLIPTextEncode", "inputs": {"text": "custom positive"}},
            "neg": {"class_type": "CLIPTextEncode", "inputs": {"text": "custom negative"}},
            "guider": {
                "class_type": "CFGGuider",
                "inputs": {
                    "positive": ["pos", 0],
                    "negative": ["neg", 0],
                    "cfg": 4.5,
                },
            },
            "noise": {
                "class_type": "RandomNoise",
                "inputs": {"noise_seed": 987654321},
            },
            "sel": {
                "class_type": "KSamplerSelect",
                "inputs": {"sampler_name": "dpmpp_2m"},
            },
            "beta": {
                "class_type": "BetaSamplingScheduler",
                "inputs": {"steps": 28},
            },
            "split": {
                "class_type": "SplitSigmasDenoise",
                "inputs": {"sigmas": ["beta", 0], "denoise": 0.65},
            },
            "latent": {
                "class_type": "EmptyLatentImage",
                "inputs": {"width": 512, "height": 768},
            },
            "sampler": {
                "class_type": "SamplerCustom",
                "inputs": {
                    "model": ["ckpt", 0],
                    "guider": ["guider", 0],
                    "noise": ["noise", 0],
                    "sampler": ["sel", 0],
                    "sigmas": ["split", 0],
                    "latent_image": ["latent", 0],
                    "cfg": 4.5,
                },
            },
        }
        info = comfy_meta.extract_meta(graph)
        self.assertEqual(info["model"], "unet.safetensors")
        self.assertEqual(info["sampler"], "dpmpp_2m")
        self.assertEqual(info["scheduler"], "BetaSamplingScheduler")
        self.assertEqual(info["steps"], 28)
        self.assertAlmostEqual(info["denoise"], 0.65)
        self.assertAlmostEqual(info["cfg"], 4.5)
        self.assertEqual(info["seed"], "987654321")
        self.assertEqual(info["positive"], "custom positive")
        self.assertEqual(info["negative"], "custom negative")
        self.assertEqual((info["latent_w"], info["latent_h"]), (512, 768))

    def test_seed_node_and_conditioning_combine(self):
        graph = {
            "seednode": {
                "class_type": "SeedNode",
                "inputs": {"seed": 11223344},
            },
            "ckpt": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "m.safetensors"}},
            "pos1": {"class_type": "CLIPTextEncode", "inputs": {"text": "first cat"}},
            "pos2": {"class_type": "CLIPTextEncode", "inputs": {"text": "second dog"}},
            "combine": {
                "class_type": "ConditioningCombine",
                "inputs": {"conditioning_1": ["pos1", 0], "conditioning_2": ["pos2", 0]},
            },
            "neg": {"class_type": "CLIPTextEncode", "inputs": {"text": "lowres"}},
            "latent": {"class_type": "EmptyLatentImage", "inputs": {"width": 64, "height": 64}},
            "sampler": {
                "class_type": "KSampler",
                "inputs": {
                    "seed": ["seednode", 0],
                    "steps": 8,
                    "cfg": 5,
                    "sampler_name": "euler",
                    "scheduler": "normal",
                    "model": ["ckpt", 0],
                    "positive": ["combine", 0],
                    "negative": ["neg", 0],
                    "latent_image": ["latent", 0],
                },
            },
        }
        info = comfy_meta.extract_meta(graph)
        self.assertEqual(info["seed"], "11223344")
        self.assertEqual(info["positive"], "first cat")
        self.assertEqual(info["negative"], "lowres")

    def test_no_sampler_falls_back_to_titles_and_non_dict_input(self):
        graph = {
            "p": {
                "class_type": "TextEncode",
                "inputs": {"text": "positive fallback"},
                "_meta": {"title": "Positive Prompt"},
            },
            "n": {
                "class_type": "TextEncode",
                "inputs": {"text": "negative fallback"},
                "_meta": {"title": "Negative Prompt"},
            },
            "unet": {
                "class_type": "UNETLoader",
                "inputs": {"unet_name": "only.safetensors"},
            },
        }
        info = comfy_meta.extract_meta(graph)
        self.assertEqual(info["positive"], "positive fallback")
        self.assertEqual(info["negative"], "negative fallback")
        self.assertEqual(info["model"], "only.safetensors")
        self.assertIsNone(info["sampler"])
        self.assertIsNone(info["steps"])

        empty = comfy_meta.extract_meta(None)
        self.assertEqual(empty["positive"], "")
        self.assertEqual(empty["negative"], "")
        self.assertEqual(empty["loras"], [])
        self.assertIsNone(empty["model"])
        self.assertIsNone(empty["seed"])


if __name__ == "__main__":
    unittest.main()
