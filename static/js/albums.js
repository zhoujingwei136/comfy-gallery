/* 相簿：列表同步、视图切换与编辑操作 */

import { state, emit, on } from './state.js';
import { toast } from './dom.js';
import {
  fetchAlbums,
  createAlbum,
  renameAlbum,
  deleteAlbum,
  addAlbumItems,
  removeAlbumItems,
  pruneMissingAlbumItems,
  reloadAlbums as requestReloadAlbums,
} from './api.js';
import { loadImages, showBannerError } from './data.js';
import { syncURL } from './url.js';

const REFRESH_MIN_INTERVAL = 5000;

let initialized = false;
let refreshPromise = null;
let lastRefresh = 0;
let albumQueue = Promise.resolve();
let prunePromise = null;

function enqueueAlbumOp(task) {
  const run = albumQueue.then(task, task);
  albumQueue = run.catch(() => {});
  return run;
}

function imageRefs(images) {
  return images
    .filter((img) => img && img.wsId && img.name)
    .map((img) => ({ ws: img.wsId, name: img.name }));
}

export async function applyAlbumPayload(data, { reloadOnChange = true } = {}) {
  state.albums = Array.isArray(data.albums) ? data.albums : [];
  const current = state.albumId
    ? state.albums.find((album) => album.id === state.albumId)
    : null;
  if (current) {
    state.albumName = current.name;
    emit('albums:updated');
    if (
      reloadOnChange
      && current.count !== state.images.length + (Number(state.albumMissing) || 0)
    ) {
      await loadImages();
    }
    return false;
  }
  emit('albums:updated');
  if (state.albumId) {
    state.albumId = '';
    state.albumName = '';
    emit('view:changed');
    syncURL();
    if (reloadOnChange) await loadImages();
    return true;
  }
  return false;
}

export async function openAlbum(albumId) {
  const album = state.albums.find((item) => item.id === albumId);
  if (!album || state.albumId === albumId) return;
  state.albumId = albumId;
  state.albumName = album.name;
  emit('view:changed');
  syncURL();
  await loadImages();
}

export function refreshAlbums({ force = false } = {}) {
  if (refreshPromise) return refreshPromise;
  if (!force && Date.now() - lastRefresh < REFRESH_MIN_INTERVAL) {
    return Promise.resolve(false);
  }
  refreshPromise = enqueueAlbumOp(async () => {
    try {
      const data = await fetchAlbums();
      lastRefresh = Date.now();
      await applyAlbumPayload(data);
      return true;
    } catch {
      if (force) showBannerError('刷新相簿列表失败，请确认本地服务正在运行。');
      return false;
    }
  }).finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

export function createNewAlbum(name, images = []) {
  const refs = imageRefs(images);
  return enqueueAlbumOp(async () => {
    const data = await createAlbum(name, refs);
    await applyAlbumPayload(data);
    return data.album;
  });
}

export function renameAlbumById(albumId, name) {
  return enqueueAlbumOp(async () => {
    const data = await renameAlbum(albumId, name);
    await applyAlbumPayload(data);
    return data.album;
  });
}

export function deleteAlbumById(albumId) {
  return enqueueAlbumOp(async () => {
    const data = await deleteAlbum(albumId);
    await applyAlbumPayload(data);
    return albumId;
  });
}

export function addImagesToAlbum(albumId, images) {
  const refs = imageRefs(images);
  return enqueueAlbumOp(async () => {
    const data = await addAlbumItems(albumId, refs);
    await applyAlbumPayload(data);
    return data;
  });
}

export function removeImagesFromAlbum(albumId, images) {
  const refs = imageRefs(images);
  return enqueueAlbumOp(async () => {
    const data = await removeAlbumItems(albumId, refs);
    await applyAlbumPayload(data);
    return data;
  });
}

export function pruneMissingItems(albumId) {
  return enqueueAlbumOp(async () => {
    const data = await pruneMissingAlbumItems(albumId);
    await applyAlbumPayload(data);
    return data;
  });
}

/** 从磁盘重新加载 albums.json，并刷新当前视图。 */
export function reloadAlbumsFromDisk() {
  return enqueueAlbumOp(async () => {
    const data = await requestReloadAlbums();
    await applyAlbumPayload(data, { reloadOnChange: false });
    await loadImages();
    return data;
  });
}

export async function initAlbums() {
  if (initialized) return;
  initialized = true;
  try {
    const data = await fetchAlbums();
    lastRefresh = Date.now();
    await applyAlbumPayload(data, { reloadOnChange: false });
  } catch {
    /* 服务不可达时由 loadImages 统一提示 */
  }
  on('album:missing', () => {
    refreshAlbums({ force: true });
  });
  on('album:prune-request', async () => {
    if (!state.albumId || prunePromise) return;
    const missing = Number(state.albumMissing) || 0;
    if (!missing) return;
    if (!window.confirm(
      `从当前相簿移除 ${missing} 条已不可用的条目？\n暂时无法读取的工作区会被跳过，不会删除其条目。\n不会删除图片文件、收藏、评分或标签。`,
    )) return;
    prunePromise = pruneMissingItems(state.albumId)
      .then((data) => {
        const parts = [];
        if (data.removed) parts.push(`已清理 ${data.removed} 条失效条目`);
        if (data.skipped) {
          const wsCount = Number(data.skipped_workspaces) || 0;
          parts.push(
            `${data.skipped} 条所在工作区暂时不可用，已保留${wsCount ? `（${wsCount} 个工作区）` : ''}`,
          );
        }
        toast(parts.length ? parts.join('；') : '没有失效条目需要清理');
      })
      .catch((err) => toast(err.message))
      .finally(() => { prunePromise = null; });
  });
  window.addEventListener('focus', () => {
    refreshAlbums();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshAlbums();
  });
}
