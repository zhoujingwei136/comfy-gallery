/* 瀑布流渲染与布局 */

import { state, GAP, MAX_COLS, DEFAULT_TILE_SIZE, emit, on, savePref } from './state.js';
import { $, fmtShortDate, thumbURL, aspectOf } from './dom.js';
import { syncURL } from './url.js';

const gridEl = $('#grid');
const emptyEl = $('#empty');
const emptyTextEl = $('#emptyText');
const emptyResetEl = $('#emptyReset');
const tileSizeEl = $('#tileSize');

const countEl = $('#count');

function updateCount() {
  if (!state.images.length) {
    countEl.textContent = '0 张';
  } else if (state.view.length === state.images.length) {
    countEl.textContent = `${state.images.length} 张`;
  } else {
    countEl.textContent = `${state.view.length} / ${state.images.length} 张`;
  }
}

export function renderView() {
  gridEl.innerHTML = '';
  gridEl.style.height = '0px';

  if (!state.view.length) {
    updateCount();
    emptyEl.classList.remove('hidden');
    const filtering = state.q || state.model || state.sampler || state.orient
      || state.date !== 'all' || state.relatedPromptKey;
    if (!state.images.length) {
      emptyTextEl.textContent = '这个目录里还没有图片';
      emptyResetEl.classList.add('hidden');
    } else {
      emptyTextEl.textContent = '没有符合条件的图片';
      emptyResetEl.classList.toggle('hidden', !filtering);
    }
    return;
  }

  emptyEl.classList.add('hidden');
  const frag = document.createDocumentFragment();

  for (const img of state.view) {
    const tile = document.createElement('button');
    tile.className = 'tile';
    tile.type = 'button';
    tile.setAttribute('aria-label', img.name);

    const el = document.createElement('img');
    el.alt = '';
    el.loading = 'lazy';
    el.decoding = 'async';
    el.src = thumbURL(img);
    if (el.complete && el.naturalWidth) el.classList.add('loaded');
    else el.addEventListener('load', () => el.classList.add('loaded'), { once: true });
    el.addEventListener('error', () => {
      el.classList.add('loaded');
      el.style.opacity = '0.15';
    });

    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = img.file;
    const date = document.createElement('span');
    date.className = 'date';
    date.textContent = fmtShortDate(img.mtime);
    overlay.append(name, date);

    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = img.width && img.height ? `${img.width} × ${img.height}` : '';
    if (!img.has_prompt) badge.textContent = '无生成信息';

    tile.append(el, overlay, badge);
    tile.addEventListener('click', () => {
      const idx = state.view.indexOf(img);
      emit('viewer:open', idx);
    });

    img._aspect = aspectOf(img);
    img._el = tile;
    frag.appendChild(tile);
  }

  gridEl.appendChild(frag);
  updateCount();
  layout();
}

function columnMetrics() {
  const W = gridEl.clientWidth;
  let cols = Math.max(1, Math.round((W + GAP) / (state.tileSize + GAP)));
  cols = Math.min(cols, MAX_COLS);
  const w = (W - GAP * (cols - 1)) / cols;
  return { cols, w };
}

function layout() {
  if (!state.view.length) return;
  const { cols, w } = columnMetrics();
  if (w <= 0) return;
  const heights = new Array(cols).fill(0);

  for (const img of state.view) {
    const node = img._el;
    if (!node) continue;
    let h = w / img._aspect;
    h = Math.min(h, w * 2.4);
    h = Math.max(h, w * 0.55);

    let c = 0;
    for (let i = 1; i < cols; i++) {
      if (heights[i] < heights[c] - 0.5) c = i;
    }
    const x = c * (w + GAP);
    const y = heights[c];
    node.style.width = `${w}px`;
    node.style.height = `${h}px`;
    node.style.transform = `translate(${x}px, ${y}px)`;
    heights[c] = y + h + GAP;
  }
  gridEl.style.height = `${Math.max(...heights)}px`;
}

export function initGallery() {
  on('view:render', renderView);

  tileSizeEl.value = String(state.tileSize);

  let tileLayoutRaf = 0;
  tileSizeEl.addEventListener('input', () => {
    state.tileSize = Math.max(120, Math.min(420, Number(tileSizeEl.value) || DEFAULT_TILE_SIZE));
    savePref('cg.tileSize', state.tileSize);
    if (tileLayoutRaf) return;
    tileLayoutRaf = requestAnimationFrame(() => {
      tileLayoutRaf = 0;
      layout();
    });
  });
  // 拖动结束再写地址栏，避免每一帧都 replaceState
  tileSizeEl.addEventListener('change', syncURL);

  emptyResetEl.addEventListener('click', () => emit('filters:reset-all'));

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(layout, 120);
  });
}
