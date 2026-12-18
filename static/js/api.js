/* 后端接口封装 */

import { state } from './state.js';

async function requestJSON(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function withWs(url, wsId = state.wsId) {
  if (!wsId) return url;
  return `${url}${url.includes('?') ? '&' : '?'}ws=${encodeURIComponent(wsId)}`;
}

export function fetchImagesData() {
  return requestJSON(withWs('/api/images'), { cache: 'no-store' });
}

export function fetchStatus() {
  return requestJSON(withWs('/api/status'), { cache: 'no-store' });
}

export function fetchMeta(name, wsId) {
  return requestJSON(withWs(`/api/meta?name=${encodeURIComponent(name)}`, wsId), { cache: 'no-store' });
}

export function fetchCacheInfo() {
  return requestJSON('/api/cache', { cache: 'no-store' });
}

export function cleanCache() {
  return requestJSON('/api/cache/clean', { method: 'POST' });
}

export function refreshIndex() {
  return requestJSON(withWs('/api/refresh'), { method: 'POST' });
}

export function fetchWorkspaces() {
  return requestJSON('/api/workspaces', { cache: 'no-store' });
}

export function fetchAlbums() {
  return requestJSON('/api/albums', { cache: 'no-store' });
}

export function reloadAlbums() {
  return requestJSON('/api/albums/reload', { method: 'POST' });
}

export function fetchAlbum(id, refresh = false) {
  const suffix = refresh ? '&refresh=1' : '';
  return requestJSON(`/api/album?id=${encodeURIComponent(id)}${suffix}`, { cache: 'no-store' });
}

function postAlbums(body) {
  return requestJSON('/api/albums', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function createAlbum(name, items = []) {
  return postAlbums({ action: 'create', name, items });
}

export function renameAlbum(id, name) {
  return postAlbums({ action: 'rename', id, name });
}

export function deleteAlbum(id) {
  return postAlbums({ action: 'delete', id });
}

export function addAlbumItems(id, items) {
  return postAlbums({ action: 'add_items', id, items });
}

export function removeAlbumItems(id, items) {
  return postAlbums({ action: 'remove_items', id, items });
}

export function pruneMissingAlbumItems(id) {
  return postAlbums({ action: 'prune_missing', id });
}

function postWorkspaces(body) {
  return requestJSON('/api/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function addWorkspace(root, name) {
  return postWorkspaces({ action: 'add', root, name });
}

export function renameWorkspace(id, name) {
  return postWorkspaces({ action: 'rename', id, name });
}

export function removeWorkspace(id) {
  return postWorkspaces({ action: 'remove', id });
}

export function reloadAnnotations() {
  return requestJSON('/api/annotations/reload', { method: 'POST' });
}

export function revealImage(name, wsId) {
  return requestJSON(withWs('/api/reveal', wsId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function saveAnnotation(name, annotation, wsId) {
  const payload = { name, ...annotation };
  if (state.annotationsEpoch !== null && state.annotationsEpoch !== undefined) {
    payload.epoch = state.annotationsEpoch;
  }
  return requestJSON(withWs('/api/annotations', wsId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function saveAnnotationsBatch(items) {
  const payload = {
    items: items.map((item) => ({ ...item.annotation, ws: item.ws, name: item.name })),
  };
  if (state.annotationsEpoch !== null && state.annotationsEpoch !== undefined) {
    payload.epoch = state.annotationsEpoch;
  }
  return requestJSON('/api/annotations/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
