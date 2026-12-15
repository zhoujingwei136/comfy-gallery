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

function withWs(url) {
  if (!state.wsId) return url;
  return `${url}${url.includes('?') ? '&' : '?'}ws=${encodeURIComponent(state.wsId)}`;
}

export function fetchImagesData() {
  return requestJSON(withWs('/api/images'), { cache: 'no-store' });
}

export function fetchStatus() {
  return requestJSON(withWs('/api/status'), { cache: 'no-store' });
}

export function fetchMeta(name) {
  return requestJSON(withWs(`/api/meta?name=${encodeURIComponent(name)}`), { cache: 'no-store' });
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

export function revealImage(name) {
  return requestJSON(withWs('/api/reveal'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function saveAnnotation(name, annotation) {
  const payload = { name, ...annotation };
  if (state.annotationsEpoch !== null && state.annotationsEpoch !== undefined) {
    payload.epoch = state.annotationsEpoch;
  }
  return requestJSON(withWs('/api/annotations'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
