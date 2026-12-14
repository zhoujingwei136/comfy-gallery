/* 后端接口封装 */

async function requestJSON(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export function fetchImagesData() {
  return requestJSON('/api/images', { cache: 'no-store' });
}

export function fetchStatus() {
  return requestJSON('/api/status', { cache: 'no-store' });
}

export function fetchMeta(name) {
  return requestJSON(`/api/meta?name=${encodeURIComponent(name)}`, { cache: 'no-store' });
}

export function fetchCacheInfo() {
  return requestJSON('/api/cache', { cache: 'no-store' });
}

export function cleanCache() {
  return requestJSON('/api/cache/clean', { method: 'POST' });
}

export function refreshIndex() {
  return requestJSON('/api/refresh', { method: 'POST' });
}

export function saveRoot(root) {
  return requestJSON('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root }),
  });
}

export function browseDir(path) {
  return requestJSON(`/api/browse?path=${encodeURIComponent(path)}`, { cache: 'no-store' });
}

export function revealImage(name) {
  return requestJSON('/api/reveal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function saveAnnotation(name, annotation) {
  return requestJSON('/api/annotations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, ...annotation }),
  });
}
