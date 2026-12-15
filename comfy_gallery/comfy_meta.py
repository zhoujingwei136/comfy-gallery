"""从 ComfyUI 的 prompt 图中提取模型、采样器、提示词等参数。"""
from __future__ import annotations

KSAMPLER_ISH = ("KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced")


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
