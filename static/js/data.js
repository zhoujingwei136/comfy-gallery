/* 图片索引的获取与应用 */

import { state, promptKey, on, emit } from './state.js';
import { $, esc } from './dom.js';
import { fetchImagesData } from './api.js';

const countEl = $('#count');
const bannerEl = $('#banner');

function refreshBanner(data) {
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
  state.root = data.root || '';
  state.dirMtime = data.dir_mtime_ns || '';
  state.annotationsEpoch = Number.isInteger(data.annotations_epoch)
    ? data.annotations_epoch
    : null;
  state.images = Array.isArray(data.images) ? data.images : [];
  for (const img of state.images) img._pk = promptKey(img.positive);
  emit('images:annotate', state.images, data.annotations);

  if (state.clusterName && !state.images.some((img) => img.name === state.clusterName)) {
    state.clusterName = '';
  }

  refreshBanner(data);
  // 筛选、排序、渲染由订阅者完成
  emit('images:updated', data);
  countEl.title = state.root;
}

export function initData() {
  on('images:reload', () => loadImages());
  on('images:apply', (data) => applyImagesData(data));
  on('workspace:changed', () => {
    state.images = [];
    state.view = [];
    state.dirMtime = '';
  });
}

let loadSeq = 0;

export async function loadImages({ silent = false } = {}) {
  const seq = ++loadSeq;
  const wsId = state.wsId;
  if (!silent) countEl.textContent = '加载中…';
  try {
    const data = await fetchImagesData();
    if (seq !== loadSeq || wsId !== state.wsId) return;
    emit('new:clear');
    applyImagesData(data);
  } catch (err) {
    if (seq !== loadSeq || wsId !== state.wsId) return;
    state.images = [];
    state.view = [];
    emit('images:updated', null);
    countEl.textContent = '—';
    if (err.status === 404) {
      bannerEl.classList.remove('hidden');
      bannerEl.innerHTML = '<span>当前工作区不可用，正在重新加载工作区列表…</span>';
      emit('workspace:missing');
      return;
    }
    showBannerError(`无法连接本地服务：${err.message}。请确认 server.py 正在运行。`);
  }
}
