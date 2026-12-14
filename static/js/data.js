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
      <button class="ghost-btn" id="bannerSettings">修改目录</button>`;
    const btn = $('#bannerSettings');
    if (btn) btn.addEventListener('click', () => emit('settings:open'));
  } else {
    bannerEl.classList.add('hidden');
    bannerEl.innerHTML = '';
  }
}

export function applyImagesData(data) {
  state.root = data.root || '';
  state.dirMtime = data.dir_mtime_ns || '';
  state.images = Array.isArray(data.images) ? data.images : [];
  for (const img of state.images) img._pk = promptKey(img.positive);
  emit('images:annotate', state.images, data.annotations);

  if (state.clusterName && !state.relatedPromptKey) {
    const base = state.images.find((img) => img.name === state.clusterName);
    state.relatedPromptKey = base ? base._pk : '';
    if (!base) state.clusterName = '';
  }

  refreshBanner(data);
  // 筛选、排序、渲染由订阅者完成
  emit('images:updated', data);
  countEl.title = state.root;
}

export function initData() {
  on('images:reload', () => loadImages());
  on('images:apply', (data) => applyImagesData(data));
}

export async function loadImages({ silent = false } = {}) {
  if (!silent) countEl.textContent = '加载中…';
  try {
    const data = await fetchImagesData();
    emit('new:clear');
    applyImagesData(data);
  } catch (err) {
    state.images = [];
    state.view = [];
    emit('images:updated', null);
    countEl.textContent = '—';
    bannerEl.classList.remove('hidden');
    bannerEl.innerHTML = `<span>无法连接本地服务：${esc(err.message)}。请确认 server.py 正在运行。</span>`;
  }
}
