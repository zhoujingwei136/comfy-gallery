/* 图库统计面板入口 */

import { $ } from './dom.js';
import { state, on } from './state.js';
import { StatsView } from './components/stats-view.js';

const statsBtn = $('#statsBtn');
let view = null;

function rootLabel() {
  return state.albumId
    ? `相簿：${state.albumName || state.albumId}`
    : state.root;
}

export function initStats() {
  view = new StatsView({
    onClose: () => {
      statsBtn?.classList.remove('active');
      statsBtn?.setAttribute('aria-expanded', 'false');
    },
  });
  view.mount(document.body);

  statsBtn?.addEventListener('click', () => {
    if (view.isOpen()) {
      view.close();
      return;
    }
    statsBtn.classList.add('active');
    statsBtn.setAttribute('aria-expanded', 'true');
    view.open(state.images, rootLabel());
  });

  on('images:updated', () => {
    if (view?.isOpen()) view.setData(state.images, rootLabel());
  });
  on('annotations:changed', () => {
    if (view?.isOpen()) view.setData(state.images, rootLabel());
  });
}
