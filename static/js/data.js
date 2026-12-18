/* 图片索引的获取与应用 */

import { state, promptKey, on, emit } from './state.js';
import { $, esc } from './dom.js';
import { fetchAlbum, fetchImagesData } from './api.js';
import { assetKey } from './assets.js';

const countEl = $('#count');
const bannerEl = $('#banner');

function refreshBanner(data) {
  if (data && data.kind === 'album') {
    const missing = Number(data.missing) || 0;
    if (missing > 0) {
      bannerEl.classList.remove('hidden');
      bannerEl.innerHTML = `<span>相簿中有 ${missing} 张图片已不可用（文件被移动或工作区已被删除）</span>
        <button class="ghost-btn" id="bannerPruneAlbum" type="button">清理失效条目</button>`;
      const pruneBtn = $('#bannerPruneAlbum');
      if (pruneBtn) {
        pruneBtn.addEventListener('click', () => emit('album:prune-request'));
      }
    } else {
      bannerEl.classList.add('hidden');
      bannerEl.innerHTML = '';
    }
    return;
  }
  if (data && data.exists === false) {
    bannerEl.classList.remove('hidden');
    bannerEl.innerHTML = `<span>图片目录不存在：<code>${esc(data.root)}</code></span>
      <button class="ghost-btn" id="bannerSettings">管理工作区</button>`;
    const btn = $('#bannerSettings');
    if (btn) btn.addEventListener('click', () => emit('settings:open'));
  } else {
    bannerEl.classList.add('hidden');
    bannerEl.innerHTML = '';
  }
}

export function showBannerError(message) {
  bannerEl.classList.remove('hidden');
  bannerEl.innerHTML = `<span>${esc(message)}</span>`;
}

export function applyImagesData(data) {
  const isAlbum = data && data.kind === 'album';
  if (isAlbum) {
    state.root = '';
    state.dirMtime = '';
    state.albumName = data.album?.name || state.albumName || '';
    state.albumMissing = Number(data.missing) || 0;
  } else {
    state.root = data.root || '';
    state.dirMtime = data.dir_mtime_ns || '';
    state.albumName = '';
    state.albumMissing = 0;
  }
  state.annotationsEpoch = Number.isInteger(data.annotations_epoch)
    ? data.annotations_epoch
    : null;
  state.images = Array.isArray(data.images) ? data.images : [];
  for (const img of state.images) img._pk = promptKey(img.positive);
  emit('images:annotate', state.images, null);

  if (
    state.clusterName
    && !state.images.some((img) => assetKey(img) === state.clusterName || img.name === state.clusterName)
  ) {
    state.clusterName = '';
  }

  refreshBanner(data);
  // 筛选、排序、渲染由订阅者完成
  emit('images:updated', data);
  countEl.title = isAlbum ? state.albumName : state.root;
}

export function initData() {
  on('images:reload', () => loadImages());
  on('images:apply', (data) => applyImagesData(data));
  on('view:changed', () => {
    state.images = [];
    state.view = [];
    state.dirMtime = '';
    state.albumMissing = 0;
  });
}

let loadSeq = 0;

export async function loadImages({ silent = false, refresh = false } = {}) {
  const seq = ++loadSeq;
  const albumId = state.albumId;
  const wsId = state.wsId;
  const viewKey = albumId ? `album:${albumId}` : `ws:${wsId}`;
  const currentViewKey = () => (state.albumId ? `album:${state.albumId}` : `ws:${state.wsId}`);
  if (!silent) countEl.textContent = '加载中…';
  try {
    const data = albumId ? await fetchAlbum(albumId, refresh) : await fetchImagesData();
    if (seq !== loadSeq || viewKey !== currentViewKey()) return { ok: false, stale: true };
    emit('new:clear');
    applyImagesData(data);
    return { ok: true };
  } catch (err) {
    if (seq !== loadSeq || viewKey !== currentViewKey()) return { ok: false, stale: true };
    state.images = [];
    state.view = [];
    emit('images:updated', null);
    countEl.textContent = '—';
    if (err.status === 404) {
      bannerEl.classList.remove('hidden');
      if (albumId) {
        bannerEl.innerHTML = '<span>当前相簿已不存在，正在重新加载相簿列表…</span>';
        emit('album:missing');
      } else {
        bannerEl.innerHTML = '<span>当前工作区不可用，正在重新加载工作区列表…</span>';
        emit('workspace:missing');
      }
      return { ok: false, missing: true, kind: albumId ? 'album' : 'workspace' };
    }
    showBannerError(`无法连接本地服务：${err.message}。请确认 server.py 正在运行。`);
    return { ok: false, error: err };
  }
}
