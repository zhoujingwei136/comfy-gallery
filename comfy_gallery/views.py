"""工作区与相簿视图的响应负载组装。"""
from __future__ import annotations

from pathlib import Path

from . import albums, annotations, index, thumbs, workspace


def decorate_image(entry: dict, ws_id: str, ws_name: str, annotation: dict | None = None) -> dict:
    ann = annotation or {}
    return {
        **entry,
        "wsId": ws_id,
        "wsName": ws_name,
        "favorite": bool(ann.get("favorite")),
        "rating": int(ann.get("rating") or 0),
        "tags": list(ann.get("tags") or []),
    }


def decorate_images(entries, ws_id: str, ws_name: str, annotation_map: dict | None) -> list[dict]:
    notes = annotation_map or {}
    return [
        decorate_image(entry, ws_id, ws_name, notes.get(entry["name"]))
        for entry in entries
    ]


def workspace_payload(ws_id: str) -> dict:
    """当前工作区的图片视图负载。"""
    index.ensure_fresh(ws_id)
    thumbs.maybe_auto_cleanup(ws_id)
    rt = index.runtime(ws_id)
    root = workspace.ws_root(ws_id)
    ws_name = workspace.workspace_name(ws_id)
    with rt["lock"]:
        entries = list(rt["entries"])
    annotation_map, annotation_epoch = annotations.snapshot_for_root(root)
    images = decorate_images(entries, ws_id, ws_name, annotation_map)
    return {
        "kind": "workspace",
        "ws": ws_id,
        "wsName": ws_name,
        "root": root,
        "exists": Path(root).is_dir(),
        "dir_mtime_ns": str(index.dir_mtime(root)),
        "images": images,
        "annotations_epoch": annotation_epoch,
    }


def album_payload(album_id: str, force_scan: bool = False) -> dict | None:
    """相簿视图负载；相簿不存在时返回 None。"""
    album = albums.get_album(album_id)
    if not album:
        return None
    ws_by_root, involved, entries_by_ws, _scan_ok_by_ws = albums.album_context(
        album, force_scan=force_scan
    )
    annotation_maps, epoch = annotations.snapshot_roots(
        [ws["root"] for ws in involved.values()]
    )
    images = []
    missing = 0
    for item in album["items"]:
        ws = ws_by_root.get(item["root"])
        if not ws:
            missing += 1
            continue
        entry = entries_by_ws.get(ws["id"], {}).get(item["name"])
        if not entry:
            missing += 1
            continue
        ann = (annotation_maps.get(ws["root"]) or {}).get(item["name"]) or {}
        images.append(decorate_image(entry, ws["id"], ws["name"], ann))
    return {
        "kind": "album",
        "ws": "",
        "wsName": "",
        "root": "",
        "exists": True,
        "dir_mtime_ns": "",
        "album": {
            "id": album["id"],
            "name": album["name"],
            "count": len(album["items"]),
            "available": len(images),
            "missing": missing,
        },
        "images": images,
        "missing": missing,
        "annotations_epoch": epoch,
    }
