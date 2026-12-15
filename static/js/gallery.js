/* 瀑布流渲染与布局 */

import { state, GAP, MAX_COLS, DEFAULT_TILE_SIZE, MIN_TILE_SIZE, MAX_TILE_SIZE, emit, on, savePref } from './state.js';
import { $ } from './dom.js';
import { syncURL } from './url.js';
import { GalleryTile } from './components/gallery-tile.js';
import { assetKey } from './assets.js';
import { isSelected } from './selection.js';

const gridEl = $('#grid');
const emptyEl = $('#empty');
const emptyTextEl = $('#emptyText');
const emptyResetEl = $('#emptyReset');
const tileSizeEl = $('#tileSize');
const countEl = $('#count');

let compareSelection = [];

function updateTileMark(img) {
  img._tile?.refreshMark();
}

function updateCompareMark(img) {
  const idx = compareSelection.indexOf(assetKey(img));
  img._tile?.setCompareLetter(idx >= 0 ? (idx === 0 ? 'A' : 'B') : null);
}

function applyCompareMarks() {
  for (const img of state.view) updateCompareMark(img);
}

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
      || state.date !== 'all' || state.clusterName
      || state.favoriteOnly || state.rating || state.tag;
    if (!state.images.length) {
      emptyTextEl.textContent = state.albumId ? '这个相簿里还没有图片' : '这个目录里还没有图片';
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
    const tile = new GalleryTile(img, {
      onOpen: (image) => emit('viewer:open', state.view.indexOf(image)),
      onComparePick: (image) => emit('compare:pick', image),
      onToggleFavorite: (image) => emit('annotation:toggle-favorite', image),
      onSelect: (image) => emit('selection:toggle', image),
      showWorkspace: !!state.albumId,
    });
    tile.mount(frag);
    img._aspect = tile.aspect;
    img._el = tile.el;
    img._tile = tile;
    tile.setSelected(isSelected(img));
  }

  gridEl.appendChild(frag);
  applyCompareMarks();
  updateCount();
  layout();
}

function columnMetrics() {
  const W = gridEl.clientWidth;
  const desktop = W >= 520;
  // 电脑端滑块推到最大时固定两列大图；其余情况按目标宽度计算，且至少两列
  let cols;
  if (desktop && state.tileSize >= MAX_TILE_SIZE) {
    cols = 2;
  } else {
    cols = Math.round((W + GAP) / (state.tileSize + GAP));
  }
  const minCols = desktop ? 2 : 1;
  cols = Math.max(minCols, Math.min(cols, MAX_COLS));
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
    img._layoutY = y;
    heights[c] = y + h + GAP;
  }
  gridEl.style.height = `${Math.max(...heights)}px`;
  emit('gallery:layout');
}

export function initGallery() {
  on('view:render', renderView);
  on('annotations:changed', ({ img, images }) => {
    const changed = Array.isArray(images) ? images : (img ? [img] : []);
    for (const item of changed) updateTileMark(item);
  });
  on('compare:selection', (keys) => {
    compareSelection = Array.isArray(keys) ? keys : [];
    applyCompareMarks();
  });
  on('selection:changed', () => {
    for (const img of state.view) img._tile?.setSelected(isSelected(img));
  });

  tileSizeEl.value = String(state.tileSize);

  let tileLayoutRaf = 0;
  tileSizeEl.addEventListener('input', () => {
    state.tileSize = Math.max(MIN_TILE_SIZE, Math.min(MAX_TILE_SIZE, Number(tileSizeEl.value) || DEFAULT_TILE_SIZE));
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
