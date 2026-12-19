/* 新图检测：目录变化时只提示，不打断当前浏览 */

import { state, on, emit } from './state.js';
import { $, toast } from './dom.js';
import { fetchStatus, fetchImagesData } from './api.js';
import { applyStorageStatus } from './storage.js';

const newImagesPill = $('#newImagesPill');
const newImagesText = $('#newImagesText');
const viewerEl = $('#viewer');
const settingsDialog = $('#settingsDialog');

let pendingImages = null;
let pendingAdded = 0;

function showNewPill(added) {
  newImagesText.textContent = added > 0 ? `发现 ${added} 张新图片` : '图片目录有更新';
  newImagesPill.classList.remove('hidden');
}

function hideNewPill() {
  pendingImages = null;
  pendingAdded = 0;
  newImagesPill.classList.add('hidden');
}

export function initNewImages() {
  on('new:clear', hideNewPill);
  on('view:changed', hideNewPill);

  newImagesPill.addEventListener('click', () => {
    if (!pendingImages) return;
    const data = pendingImages;
    const added = pendingAdded;
    hideNewPill();
    emit('images:apply', data);
    if (added > 0) toast(`已加载 ${added} 张新图片`);
  });

  // 目录变化时不打断当前浏览，只显示「发现新图片」提示条
  setInterval(async () => {
    if (document.hidden || settingsDialog.open) return;
    if (!viewerEl.classList.contains('hidden')) return;
    if (state.albumId) return;
    if (document.body.classList.contains('selection-mode')) return;
    if (pendingImages) return;
    const wsId = state.wsId;
    try {
      const s = await fetchStatus();
      if (wsId !== state.wsId) return;
      if (s.storage) applyStorageStatus(s.storage);
      if (!s.dir_mtime_ns || !state.dirMtime || String(s.dir_mtime_ns) === String(state.dirMtime)) {
        return;
      }
      const nextMtime = String(s.dir_mtime_ns);
      const data = await fetchImagesData();
      if (wsId !== state.wsId) return;
      state.dirMtime = nextMtime;
      const before = new Set(state.images.map((img) => img.name));
      const after = new Set(data.images.map((img) => img.name));
      let added = 0;
      let removed = 0;
      for (const name of after) if (!before.has(name)) added++;
      for (const name of before) if (!after.has(name)) removed++;

      if (added || removed || data.images.length !== state.images.length) {
        pendingImages = data;
        pendingAdded = added;
        showNewPill(added);
      } else {
        applyImagesData(data);
      }
    } catch (err) {
      if (err.status === 404) emit('workspace:missing');
      /* 其他错误（例如服务停止）静默等待下一轮 */
    }
  }, 15000);
}
