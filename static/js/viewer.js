/* 大图查看器：信息面板、缩放拖拽、切换、全屏、下载 */

import { state, on, emit, savePref } from './state.js';
import {
  $, esc, toast, copyText, imageURL, downloadURL, thumbURL,
} from './dom.js';
import { fetchMeta, revealImage } from './api.js';
import { MetadataView } from './components/metadata-view.js';
import { findSamePromptImages, findSimilarPromptImages } from './similarity.js';
import { syncURL } from './url.js';
import { assetKey } from './assets.js';

const viewerEl = $('#viewer');
const viewerImg = $('#viewerImg');
const viewerStage = $('#viewerStage');
const zoomBtn = $('#zoomBtn');
const viewerLoading = $('#viewerLoading');
const viewerName = $('#viewerName');
const viewerPos = $('#viewerPos');
const navPrev = $('#navPrev');
const navNext = $('#navNext');
const viewerClose = $('#viewerClose');
const metadataMount = $('#metadataMount');
const rawDetails = $('#rawDetails');
const rawContent = $('#rawContent');
const revealBtn = $('#revealBtn');
const downloadBtn = $('#downloadBtn');
const fullscreenBtn = $('#fullscreenBtn');
const relatedSection = $('#relatedSection');
const relatedCount = $('#relatedCount');
const relatedStrip = $('#relatedStrip');
const relatedViewAll = $('#relatedViewAll');
const relatedTabBtns = [...document.querySelectorAll('.related-tab')];
const comparePickBtn = $('#comparePickBtn');
const slideshowCtl = $('#slideshowCtl');
const slideshowBtn = $('#slideshowBtn');
const slideshowOptsBtn = $('#slideshowOptsBtn');
const slideshowMenu = $('#slideshowMenu');
const slideshowIntervals = $('#slideshowIntervals');
const slideshowShuffle = $('#slideshowShuffle');
const slideshowFavOnly = $('#slideshowFavOnly');

const metadataView = new MetadataView({
  promptIds: { positive: 'positivePrompt', negative: 'negativePrompt' },
});
metadataView.mount(metadataMount);

let viewerList = null;
let viewerIndex = -1;
let imageOnlyMode = false;
let rawCache = null;
const preloaded = new Map();

let relatedMode = 'same';
let slideshowPlaying = false;
let slideshowTimer = 0;
let slideshowBaseList = null;
let slideshowAutoImmersive = false;
let slideshowMenuOpen = false;
const savedSlideshowInterval = parseInt(localStorage.getItem('cg.slideshowInterval'), 10);
const slideshowPrefs = {
  interval: Number.isFinite(savedSlideshowInterval) ? Math.min(60, Math.max(1, savedSlideshowInterval)) : 3,
  shuffle: localStorage.getItem('cg.slideshowShuffle') === '1',
  favOnly: localStorage.getItem('cg.slideshowFavOnly') === '1',
};

/* ------------------------------- 查看器 ----------------------------- */

function currentImage() {
  const list = viewerList || state.view;
  return list[viewerIndex];
}

function displayViewer() {
  closeSlideshowMenu();
  viewerEl.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  showCurrent();
}

function openViewer(index) {
  if (index < 0 || index >= state.view.length) return;
  imageOnlyMode = false;
  viewerEl.classList.remove('image-only');
  viewerList = state.view;
  viewerIndex = index;
  displayViewer();
}

function openFullscreenImage(img) {
  if (!img) return;
  imageOnlyMode = true;
  viewerEl.classList.add('image-only');
  viewerList = [img];
  viewerIndex = 0;
  displayViewer();
}

function openViewerByName(name) {
  let list = state.view;
  let idx = list.findIndex((img) => assetKey(img) === name || img.name === name);
  if (idx < 0) {
    // 深链里的图片不在当前筛选结果中时，退回整个图库中定位
    list = state.images;
    idx = list.findIndex((img) => assetKey(img) === name || img.name === name);
  }
  if (idx < 0) {
    toast('图片不存在或已被移动');
    syncURL();
    return;
  }
  imageOnlyMode = false;
  viewerEl.classList.remove('image-only');
  viewerList = list;
  viewerIndex = idx;
  displayViewer();
}

function openPendingDeepLink() {
  if (!state.pendingImage) return;
  const name = state.pendingImage;
  state.pendingImage = '';
  openViewerByName(name);
}

function closeViewer() {
  const wasImageOnly = imageOnlyMode;
  stopSlideshow({ restoreList: false, restoreImmersive: false });
  closeSlideshowMenu();
  resetZoom();
  viewerEl.classList.remove('immersive', 'image-only');
  updateFullscreenUI();
  viewerEl.classList.add('hidden');
  document.body.style.overflow = '';
  viewerImg.removeAttribute('src');
  rawCache = null;
  rawContent.textContent = '展开后加载…';
  rawDetails.open = false;
  imageOnlyMode = false;
  viewerList = null;
  viewerIndex = -1;
  metadataView.resetExpansion();
  if (!wasImageOnly && state.openImageName) {
    state.openImageName = '';
    syncURL();
  }
  emit('viewer:closed');
}

function showCurrent() {
  const list = viewerList || state.view;
  const img = list[viewerIndex];
  if (!img) return;

  if (!imageOnlyMode) {
    state.openImageName = state.albumId ? assetKey(img) : img.name;
    syncURL();
  }

  viewerName.textContent = img.file;
  viewerName.title = img.wsName ? `${img.wsName} / ${img.name}` : img.name;
  viewerPos.textContent = `${viewerIndex + 1} / ${list.length}`;
  navPrev.disabled = false;
  navNext.disabled = false;

  downloadBtn.href = downloadURL(img);
  downloadBtn.download = img.file;
  downloadBtn.removeAttribute('aria-disabled');

  resetZoom();
  clearTouchTap();
  viewerLoading.classList.remove('hidden');
  viewerImg.classList.remove('loaded');
  viewerImg.alt = img.file;
  viewerImg.src = imageURL(img);
  viewerImg.onload = () => {
    viewerLoading.classList.add('hidden');
    viewerImg.classList.add('loaded');
    if (zoomBtn.classList.contains('visible')) positionZoomButton();
  };
  viewerImg.onerror = () => {
    viewerLoading.classList.add('hidden');
    toast('图片加载失败');
  };

  metadataView.setImage(img, null, { keepExpansion: true });
  renderRelated(img);
  emit('viewer:show', img);
  rawCache = null;
  rawContent.textContent = '展开后加载…';
  rawDetails.open = false;

  // 预加载相邻图片
  for (const d of [1, -1]) {
    const nb = list[viewerIndex + d];
    if (nb && !preloaded.has(nb.name)) {
      const pre = new Image();
      pre.src = imageURL(nb);
      preloaded.set(nb.name, pre);
      if (preloaded.size > 12) {
        const first = preloaded.keys().next().value;
        preloaded.delete(first);
      }
    }
  }
}

function nav(delta) {
  if (viewerIndex < 0) return;
  const list = viewerList || state.view;
  const n = list.length;
  if (!n) return;
  viewerIndex = (viewerIndex + delta + n) % n;
  showCurrent();
}

/* ----------------------------- 幻灯片 ------------------------------- */

function syncSlideshowPrefsUI() {
  if (slideshowIntervals) {
    for (const btn of slideshowIntervals.querySelectorAll('[data-interval]')) {
      const on = Number(btn.dataset.interval) === slideshowPrefs.interval;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  if (slideshowShuffle) slideshowShuffle.checked = slideshowPrefs.shuffle;
  if (slideshowFavOnly) slideshowFavOnly.checked = slideshowPrefs.favOnly;
}

function syncSlideshowUI() {
  syncSlideshowPrefsUI();
  if (!slideshowBtn) return;
  slideshowBtn.classList.toggle('playing', slideshowPlaying);
  slideshowBtn.title = slideshowPlaying ? '暂停幻灯片（P）' : '幻灯片播放（P）';
  slideshowBtn.setAttribute('aria-label', slideshowPlaying ? '暂停幻灯片' : '幻灯片播放');
}

function openSlideshowMenu() {
  if (!slideshowMenu) return;
  slideshowMenuOpen = true;
  slideshowMenu.classList.remove('hidden');
  slideshowOptsBtn?.setAttribute('aria-expanded', 'true');
}

function closeSlideshowMenu() {
  if (!slideshowMenu) return;
  slideshowMenuOpen = false;
  slideshowMenu.classList.add('hidden');
  slideshowOptsBtn?.setAttribute('aria-expanded', 'false');
}

function scheduleSlideshow() {
  clearTimeout(slideshowTimer);
  slideshowTimer = 0;
  if (!slideshowPlaying) return;
  slideshowTimer = setTimeout(() => {
    slideshowTimer = 0;
    if (!slideshowPlaying) return;
    if (viewerEl.classList.contains('hidden')) {
      stopSlideshow({ restoreList: false, restoreImmersive: false });
      return;
    }
    const list = viewerList || state.view;
    if (list && list.length > 1) nav(1);
    scheduleSlideshow();
  }, slideshowPrefs.interval * 1000);
}

function startSlideshow() {
  if (imageOnlyMode || viewerEl.classList.contains('hidden')) return;
  const base = viewerList || state.view;
  const current = currentImage();
  if (!base || !base.length || !current) return;

  let list = base.slice();
  if (slideshowPrefs.favOnly) list = list.filter((img) => img.favorite);
  if (!list.length) {
    toast(slideshowPrefs.favOnly ? '没有已收藏的图片可播放' : '没有可播放的图片');
    return;
  }
  if (slideshowPrefs.shuffle) {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    const currentKey = assetKey(current);
    const currentIdx = list.findIndex((img) => assetKey(img) === currentKey);
    if (currentIdx > 0) list.unshift(list.splice(currentIdx, 1)[0]);
  }

  slideshowBaseList = base;
  viewerList = list;
  const currentKey = assetKey(current);
  const idx = list.findIndex((img) => assetKey(img) === currentKey);
  viewerIndex = idx >= 0 ? idx : 0;
  slideshowPlaying = true;
  if (assetKey(viewerList[viewerIndex]) !== currentKey) {
    showCurrent();
  } else {
    viewerPos.textContent = `${viewerIndex + 1} / ${viewerList.length}`;
  }
  if (!viewerEl.classList.contains('immersive')) {
    viewerEl.classList.add('immersive');
    updateFullscreenUI();
    slideshowAutoImmersive = true;
  } else {
    slideshowAutoImmersive = false;
  }
  syncSlideshowUI();
  scheduleSlideshow();
}

function stopSlideshow({ restoreList = true, restoreImmersive = true } = {}) {
  const wasPlaying = slideshowPlaying;
  clearTimeout(slideshowTimer);
  slideshowTimer = 0;
  slideshowPlaying = false;
  if (wasPlaying && restoreList && slideshowBaseList) {
    const cur = currentImage();
    viewerList = slideshowBaseList;
    if (cur) {
      const idx = viewerList.findIndex((img) => assetKey(img) === assetKey(cur));
      if (idx >= 0) viewerIndex = idx;
    }
    const total = (viewerList || []).length;
    if (viewerPos && total) viewerPos.textContent = `${viewerIndex + 1} / ${total}`;
  }
  slideshowBaseList = null;
  if (restoreImmersive && slideshowAutoImmersive && !viewerEl.classList.contains('hidden')) {
    viewerEl.classList.remove('immersive');
    updateFullscreenUI();
  }
  slideshowAutoImmersive = false;
  syncSlideshowUI();
}

function toggleSlideshow() {
  if (slideshowPlaying) stopSlideshow();
  else startSlideshow();
}

function restartSlideshowIfPlaying() {
  syncSlideshowPrefsUI();
  if (!slideshowPlaying) return;
  stopSlideshow({ restoreList: true, restoreImmersive: true });
  startSlideshow();
}

/* ---------------------------- 放大与拖拽 ---------------------------- */

const SAFE_TOP = 54;
let zoomed = false;
let zoomPan = { x: 0, y: 0 };
let zoomSize = { w: 0, h: 0, iw: 0, ih: 0 };
let zoomScale = 1;
let dragState = null;
let suppressImageClick = false;
let zoomResizeTimer = 0;

function updateZoomButton() {
  zoomBtn.classList.toggle('is-zoomed', zoomed);
  zoomBtn.title = zoomed ? '缩小（再次点击图片）' : '放大预览（点击图片）';
  zoomBtn.setAttribute('aria-label', zoomed ? '缩小' : '放大预览');
}

function resetZoom() {
  zoomed = false;
  zoomScale = 1;
  dragState = null;
  viewerStage.classList.remove('zoomed', 'dragging');
  viewerImg.classList.remove('zoomed');
  for (const prop of ['width', 'height', 'transform', 'top', 'left', 'maxWidth', 'maxHeight']) {
    viewerImg.style[prop] = '';
  }
  zoomBtn.classList.remove('visible');
  updateZoomButton();
}

function setZoomPan() {
  const { w, h, iw, ih } = zoomSize;
  const minX = Math.min(0, w - iw);
  const minY = Math.min(0, h - ih);
  zoomPan.x = Math.min(0, Math.max(minX, zoomPan.x));
  zoomPan.y = Math.min(0, Math.max(minY, zoomPan.y));
  viewerImg.style.transform = `translate(${zoomPan.x}px, ${zoomPan.y}px)`;
}

function getCoverSize() {
  const nw = viewerImg.naturalWidth;
  const nh = viewerImg.naturalHeight;
  if (!nw || !nh) return null;
  const w = viewerStage.clientWidth;
  const h = Math.max(120, viewerStage.clientHeight - SAFE_TOP);
  const scale = Math.max(w / nw, h / nh);
  return { w, h, iw: Math.round(nw * scale), ih: Math.round(nh * scale) };
}

function applyZoom(scale = 1) {
  const cover = getCoverSize();
  if (!cover) return;
  zoomScale = scale;
  const iw = Math.round(cover.iw * scale);
  const ih = Math.round(cover.ih * scale);
  zoomSize = { w: cover.w, h: cover.h, iw, ih };
  viewerImg.style.width = `${iw}px`;
  viewerImg.style.height = `${ih}px`;
  viewerImg.style.maxWidth = 'none';
  viewerImg.style.maxHeight = 'none';
  viewerImg.style.left = '0px';
  viewerImg.style.top = `${SAFE_TOP}px`;
  zoomPan = { x: (cover.w - iw) / 2, y: (cover.h - ih) / 2 };
  setZoomPan();
  zoomed = true;
  viewerStage.classList.add('zoomed');
  viewerImg.classList.add('zoomed');
  updateZoomButton();
  positionZoomButton();
}

function zoomIn() {
  if (zoomed || !viewerImg.naturalWidth) return;
  applyZoom(1);
  zoomBtn.classList.add('visible');
}

function zoomOut() {
  if (!zoomed) return;
  resetZoom();
  zoomBtn.classList.add('visible');
  positionZoomButton();
}

function toggleZoom() {
  if (zoomed) zoomOut();
  else zoomIn();
}

function positionZoomButton() {
  const r = viewerImg.getBoundingClientRect();
  const s = viewerStage.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const size = 38;
  let top = r.top - s.top + 10;
  top = Math.max(SAFE_TOP + 4, Math.min(top, s.height - size - 10));
  let right = s.right - r.right + 10;
  right = Math.max(10, Math.min(right, s.width - size - 10));
  zoomBtn.style.top = `${top}px`;
  zoomBtn.style.right = `${right}px`;
}

function endDrag(e) {
  if (!dragState) return;
  const moved = dragState.moved;
  dragState = null;
  viewerStage.classList.remove('dragging');
  try { viewerImg.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
  if (moved) {
    suppressImageClick = true;
    setTimeout(() => { suppressImageClick = false; }, 120);
  }
}

/* --------------------------- 元数据与提示词聚类 ---------------------- */

function syncRelatedTabs() {
  for (const btn of relatedTabBtns) {
    const active = btn.dataset.mode === relatedMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
}

function renderRelated(img) {
  syncRelatedTabs();
  if (!img || (!String(img.positive || '').trim() && !String(img.negative || '').trim())) {
    relatedSection.classList.add('hidden');
    return;
  }
  const isSimilar = relatedMode === 'similar';
  const matches = isSimilar
    ? findSimilarPromptImages(img, state.images)
    : findSamePromptImages(img, state.images);
  relatedSection.classList.remove('hidden');
  relatedCount.textContent = `共 ${matches.length} 张`;
  relatedViewAll.classList.toggle('hidden', matches.length <= 1);
  relatedStrip.innerHTML = '';

  const others = matches.filter((m) => assetKey(m.img) !== assetKey(img)).slice(0, 6);
  if (!others.length) {
    const empty = document.createElement('div');
    empty.className = 'related-empty';
    empty.textContent = isSimilar
      ? '暂无其他相似提示词图片（已排除相同提示词）'
      : '暂无其他相同提示词图片';
    relatedStrip.appendChild(empty);
    return;
  }
  for (const { img: item, score } of others) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'related-thumb';
    const pct = (Math.round(score * 1000) / 10).toString();
    btn.title = isSimilar
      ? `${item.file} · 相似度 ${pct}%`
      : item.file;
    btn.setAttribute('aria-label', item.file);
    const thumb = document.createElement('img');
    thumb.loading = 'lazy';
    thumb.decoding = 'async';
    thumb.src = thumbURL(item);
    thumb.alt = '';
    btn.appendChild(thumb);
    btn.addEventListener('click', () => emit('viewer:open-name', assetKey(item)));
    relatedStrip.appendChild(btn);
  }
}

async function loadRaw() {
  const img = currentImage();
  if (!img) return;
  if (rawCache) { rawContent.innerHTML = rawCache; return; }
  if (!img.has_prompt) { rawContent.textContent = '这张图片没有内嵌生成信息。'; return; }
  rawContent.textContent = '读取中…';
  try {
    const data = await fetchMeta(img.name, img.wsId);
    const parts = [];
    if (data.prompt) {
      parts.push(`<div class="raw-label">prompt</div>${esc(JSON.stringify(data.prompt, null, 2))}`);
    }
    if (data.workflow) {
      parts.push(`<div class="raw-label">workflow</div>${esc(JSON.stringify(data.workflow, null, 2))}`);
    }
    rawCache = parts.join('\n') || '没有可显示的原始数据。';
    rawContent.innerHTML = rawCache;
  } catch {
    rawContent.textContent = '读取失败。';
  }
}

/* ----------------------------- 全屏看图 ----------------------------- */

function updateFullscreenUI() {
  const on = viewerEl.classList.contains('immersive');
  fullscreenBtn.classList.toggle('is-full', !!on);
  const label = on ? '退出全屏（Shift+F）' : '全屏（Shift+F）';
  fullscreenBtn.title = label;
  fullscreenBtn.setAttribute('aria-label', on ? '退出全屏' : '全屏');
  // 退出沉浸模式后信息面板重新可见，重新测量提示词是否需要折叠按钮
  if (!on && !viewerEl.classList.contains('hidden')) {
    requestAnimationFrame(() => {
      if (viewerEl.classList.contains('immersive') || viewerEl.classList.contains('hidden')) return;
      const img = currentImage();
      if (img) metadataView.setImage(img, null, { keepExpansion: true });
    });
  }
  // 预览区尺寸变了，放大状态下重新计算铺满比例
  if (zoomed) {
    setTimeout(() => {
      if (zoomed) applyZoom(zoomScale);
    }, 140);
  }
}

function toggleViewerFullscreen() {
  // 始终使用网页内沉浸模式，避免 Safari 把元素全屏开成新窗口/Space
  viewerEl.classList.toggle('immersive');
  updateFullscreenUI();
}

/* ---------------------------- 触屏手势 ---------------------------- */

const touchPointers = new Map();
let touchStart = null;
let pinchState = null;
let lastTouchTap = null;
let tapTimer = 0;

function clearTouchTap() {
  clearTimeout(tapTimer);
  tapTimer = 0;
  lastTouchTap = null;
}

function applyPinchZoom(scale, mid) {
  if (!pinchState) return;
  const { cover } = pinchState;
  if (scale <= 1.01) {
    if (zoomed) zoomOut();
    zoomScale = 1;
    return;
  }
  if (!zoomed) {
    zoomed = true;
    viewerStage.classList.add('zoomed');
    viewerImg.classList.add('zoomed');
    viewerImg.style.maxWidth = 'none';
    viewerImg.style.maxHeight = 'none';
    viewerImg.style.left = '0px';
    viewerImg.style.top = `${SAFE_TOP}px`;
    updateZoomButton();
    zoomBtn.classList.add('visible');
  }
  zoomScale = Math.min(4, scale);
  const iw = Math.round(cover.iw * zoomScale);
  const ih = Math.round(cover.ih * zoomScale);
  zoomSize = { w: cover.w, h: cover.h, iw, ih };
  viewerImg.style.width = `${iw}px`;
  viewerImg.style.height = `${ih}px`;
  const rect = viewerStage.getBoundingClientRect();
  const lx = mid.x - rect.left;
  const ly = mid.y - rect.top - SAFE_TOP;
  zoomPan.x = lx - pinchState.normX * iw;
  zoomPan.y = ly - pinchState.normY * ih;
  setZoomPan();
  positionZoomButton();
}

function startPinch() {
  const pts = [...touchPointers.values()];
  if (pts.length < 2) return;
  const [p0, p1] = pts;
  const dist = Math.max(1, Math.hypot(p0.x - p1.x, p0.y - p1.y));
  const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const cover = getCoverSize();
  if (!cover) return;
  const scale = zoomed ? zoomScale : 1;
  const startW = cover.iw * scale;
  const startH = cover.ih * scale;
  const pan = zoomed
    ? { x: zoomPan.x, y: zoomPan.y }
    : { x: (cover.w - startW) / 2, y: (cover.h - startH) / 2 };
  const rect = viewerStage.getBoundingClientRect();
  const lx = mid.x - rect.left;
  const ly = mid.y - rect.top - SAFE_TOP;
  pinchState = {
    dist,
    scale,
    cover,
    normX: (lx - pan.x) / Math.max(1, startW),
    normY: (ly - pan.y) / Math.max(1, startH),
  };
}

function handleTouchTap(e) {
  const now = performance.now();
  if (lastTouchTap && now - lastTouchTap.time < 300
    && Math.hypot(e.clientX - lastTouchTap.x, e.clientY - lastTouchTap.y) < 32) {
    clearTouchTap();
    if (!zoomed) zoomIn();
    else zoomOut();
    return;
  }
  clearTouchTap();
  lastTouchTap = { time: now, x: e.clientX, y: e.clientY };
  tapTimer = setTimeout(() => {
    tapTimer = 0;
    lastTouchTap = null;
    if (viewerEl.classList.contains('hidden')) return;
    toggleZoom();
  }, 260);
}

function handleTouchPointerEnd(e, cancelled = false) {
  if (!touchPointers.has(e.pointerId)) return;
  const start = touchStart;
  const wasPinching = !!pinchState;
  const dragMoved = !!dragState?.moved;
  touchPointers.delete(e.pointerId);
  try { viewerImg.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }

  if (wasPinching) {
    if (touchPointers.size < 2) {
      pinchState = null;
      if (zoomed && zoomScale <= 1.01) zoomOut();
      if (!cancelled) {
        suppressImageClick = true;
        setTimeout(() => { suppressImageClick = false; }, 350);
      }
    }
    return;
  }

  if (dragState) {
    dragState = null;
    viewerStage.classList.remove('dragging');
  }
  if (start && start.id === e.pointerId) {
    touchStart = null;
    if (cancelled) return;
    const moved = dragMoved || start.moved;
    suppressImageClick = true;
    setTimeout(() => { suppressImageClick = false; }, 350);
    if (!moved) handleTouchTap(e);
  }
}

/* ------------------------------- 事件 ------------------------------- */

export function initViewer() {
  on('viewer:open', openViewer);
  on('viewer:open-name', openViewerByName);
  on('viewer:open-fullscreen', openFullscreenImage);
  on('viewer:close', closeViewer);
  on('view:updated', openPendingDeepLink);
  on('view:changed', () => {
    state.pendingImage = '';
    state.openImageName = '';
    closeViewer();
  });

  viewerClose.addEventListener('click', closeViewer);
  navPrev.addEventListener('click', (e) => { e.stopPropagation(); nav(-1); });
  navNext.addEventListener('click', (e) => { e.stopPropagation(); nav(1); });

  viewerStage.addEventListener('click', (e) => {
    // 点击空白区域关闭；图片本身的点击用于缩放
    if (e.target === viewerStage) closeViewer();
  });

  revealBtn.addEventListener('click', async () => {
    const img = currentImage();
    if (!img) return;
    try {
      await revealImage(img.name, img.wsId);
    } catch { toast('打开失败'); }
  });

  downloadBtn.addEventListener('click', () => {
    if (downloadBtn.getAttribute('href')) toast('开始下载');
  });

  relatedViewAll.addEventListener('click', () => {
    const img = currentImage();
    if (img) emit('cluster:open', img, relatedMode);
  });
  for (const btn of relatedTabBtns) {
    btn.addEventListener('click', () => {
      relatedMode = btn.dataset.mode === 'similar' ? 'similar' : 'same';
      const img = currentImage();
      if (img) renderRelated(img);
    });
  }

  viewerImg.addEventListener('mouseenter', () => {
    if (!viewerImg.naturalWidth) return;
    positionZoomButton();
    zoomBtn.classList.add('visible');
  });

  viewerImg.addEventListener('mouseleave', (e) => {
    if (e.relatedTarget === zoomBtn) return;
    zoomBtn.classList.remove('visible');
  });

  zoomBtn.addEventListener('mouseleave', (e) => {
    if (e.relatedTarget === viewerImg) return;
    zoomBtn.classList.remove('visible');
  });

  zoomBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleZoom();
  });

  viewerImg.addEventListener('click', (e) => {
    e.stopPropagation();
    if (suppressImageClick) {
      suppressImageClick = false;
      return;
    }
    toggleZoom();
  });

  viewerImg.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { viewerImg.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      if (touchPointers.size === 1) {
        touchStart = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
        if (zoomed) {
          dragState = { sx: e.clientX, sy: e.clientY, px: zoomPan.x, py: zoomPan.y, moved: false };
          viewerStage.classList.add('dragging');
        }
      } else if (touchPointers.size === 2) {
        if (touchStart) touchStart.moved = true;
        if (dragState) {
          dragState = null;
          viewerStage.classList.remove('dragging');
        }
        startPinch();
      }
      return;
    }
    if (!zoomed || e.button !== 0) return;
    dragState = { sx: e.clientX, sy: e.clientY, px: zoomPan.x, py: zoomPan.y, moved: false };
    viewerStage.classList.add('dragging');
    try { viewerImg.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  });

  viewerImg.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      const point = touchPointers.get(e.pointerId);
      if (point) {
        point.x = e.clientX;
        point.y = e.clientY;
      }
      if (touchStart && touchStart.id === e.pointerId && !touchStart.moved) {
        if (Math.hypot(e.clientX - touchStart.x, e.clientY - touchStart.y) > 8) {
          touchStart.moved = true;
        }
      }
      if (pinchState && touchPointers.size >= 2) {
        const pts = [...touchPointers.values()];
        const [p0, p1] = pts;
        const dist = Math.max(1, Math.hypot(p0.x - p1.x, p0.y - p1.y));
        const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
        applyPinchZoom(pinchState.scale * (dist / pinchState.dist), mid);
        return;
      }
      if (!dragState) return;
    } else if (!dragState) {
      if (e.pointerType === 'mouse' && !zoomBtn.classList.contains('visible')) {
        positionZoomButton();
        zoomBtn.classList.add('visible');
      }
      return;
    }
    const dx = e.clientX - dragState.sx;
    const dy = e.clientY - dragState.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragState.moved = true;
    zoomPan.x = dragState.px + dx;
    zoomPan.y = dragState.py + dy;
    setZoomPan();
  });

  viewerImg.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') handleTouchPointerEnd(e, false);
    else endDrag(e);
  });
  viewerImg.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'touch') handleTouchPointerEnd(e, true);
    else endDrag(e);
  });

  // 触控板双指滑动 / 鼠标滚轮：放大时平移，未放大时左右切换
  // 一次连续手势（包括惯性阶段）最多切换一张，静默 220ms 后视为手势结束
  let swipeX = 0;
  let swipeY = 0;
  let swipeLast = 0;
  let swipeUsed = false;
  let swipeIdleTimer = 0;

  function resetSwipeGesture() {
    swipeX = 0;
    swipeY = 0;
    swipeUsed = false;
  }

  viewerStage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewerStage.clientHeight : 1;

    if (zoomed) {
      zoomPan.x -= e.deltaX * unit;
      zoomPan.y -= e.deltaY * unit;
      setZoomPan();
      return;
    }

    const now = performance.now();
    if (now - swipeLast > 220) resetSwipeGesture();
    swipeLast = now;

    clearTimeout(swipeIdleTimer);
    swipeIdleTimer = setTimeout(resetSwipeGesture, 220);

    // 本次手势已经切换过，惯性事件不再触发
    if (swipeUsed) return;

    swipeX += e.deltaX * unit;
    swipeY += e.deltaY * unit;

    if (Math.abs(swipeX) > 60 && Math.abs(swipeX) > Math.abs(swipeY) * 1.5) {
      const dir = swipeX > 0 ? 1 : -1;
      swipeUsed = true;
      swipeX = 0;
      swipeY = 0;
      nav(dir);
    } else if (Math.abs(swipeY) > 40) {
      // 竖向滚动时清空累计，避免和后续横向手势混在一起
      swipeX = 0;
      swipeY = 0;
    }
  }, { passive: false });

  window.addEventListener('resize', () => {
    clearTimeout(zoomResizeTimer);
    zoomResizeTimer = setTimeout(() => {
      if (zoomed) applyZoom(zoomScale);
      if (zoomBtn.classList.contains('visible')) positionZoomButton();
    }, 120);
  });

  fullscreenBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleViewerFullscreen();
  });

  comparePickBtn.addEventListener('click', () => {
    const img = currentImage();
    if (img) emit('compare:start', img);
  });

  slideshowBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeSlideshowMenu();
    toggleSlideshow();
  });
  slideshowOptsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (slideshowMenuOpen) closeSlideshowMenu();
    else openSlideshowMenu();
  });
  slideshowIntervals?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-interval]');
    if (!btn) return;
    const value = Number(btn.dataset.interval);
    if (!Number.isFinite(value)) return;
    slideshowPrefs.interval = Math.min(60, Math.max(1, value));
    savePref('cg.slideshowInterval', slideshowPrefs.interval);
    syncSlideshowPrefsUI();
    if (slideshowPlaying) scheduleSlideshow();
  });
  slideshowShuffle?.addEventListener('change', () => {
    slideshowPrefs.shuffle = slideshowShuffle.checked;
    savePref('cg.slideshowShuffle', slideshowPrefs.shuffle ? '1' : '0');
    restartSlideshowIfPlaying();
  });
  slideshowFavOnly?.addEventListener('change', () => {
    slideshowPrefs.favOnly = slideshowFavOnly.checked;
    savePref('cg.slideshowFavOnly', slideshowPrefs.favOnly ? '1' : '0');
    restartSlideshowIfPlaying();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!slideshowMenuOpen) return;
    if (slideshowCtl && slideshowCtl.contains(e.target)) return;
    closeSlideshowMenu();
  }, true);

  rawDetails.addEventListener('toggle', () => {
    if (rawDetails.open) loadRaw();
  });

  document.querySelectorAll('[data-copy-raw]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const img = currentImage();
      if (!img) return;
      const which = btn.dataset.copyRaw;
      try {
        const data = await fetchMeta(img.name, img.wsId);
        copyText(data[which] ? JSON.stringify(data[which], null, 2) : '');
      } catch { toast('读取失败'); }
    });
  });

  document.addEventListener('keydown', (e) => {
    // 筛选抽屉打开时，Esc 交给筛选模块处理
    if (e.key === 'Escape' && document.body.classList.contains('filters-open')) return;

    const active = document.activeElement;
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(active?.tagName) || !!active?.isContentEditable;
    const viewerOpen = !viewerEl.classList.contains('hidden');
    if (!viewerOpen) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      if (slideshowMenuOpen) closeSlideshowMenu();
      else closeViewer();
      return;
    }

    // Cmd/Ctrl+C：没有选中文字时复制当前正向提示词
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && !inField) {
      const selection = window.getSelection?.()?.toString?.() || '';
      if (selection.trim()) return;
      const img = currentImage();
      if (img && !imageOnlyMode) {
        e.preventDefault();
        copyText(img.positive || '');
      }
      return;
    }

    if (inField) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;

    if (e.key === 'ArrowLeft') { e.preventDefault(); nav(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); nav(1); }
    else if ((e.key === 'f' || e.key === 'F') && plain) {
      e.preventDefault();
      if (imageOnlyMode) {
        closeViewer();
      } else if (e.shiftKey) {
        toggleViewerFullscreen();
      } else {
        const img = currentImage();
        if (img) {
          const nextFav = !img.favorite;
          emit('annotation:toggle-favorite', img);
          toast(nextFav ? '已收藏' : '已取消收藏');
        }
      }
    } else if ((e.key === 'p' || e.key === 'P') && plain) {
      e.preventDefault();
      if (!imageOnlyMode) toggleSlideshow();
    } else if (!imageOnlyMode && plain && /^[1-5]$/.test(e.key)) {
      e.preventDefault();
      const img = currentImage();
      if (img) {
        const n = Number(e.key);
        const clearing = (Number(img.rating) || 0) === n;
        emit('annotation:rate', img, n);
        toast(clearing ? '已清除评分' : `${n} 星`);
      }
    } else if (!imageOnlyMode && plain && (e.key === 't' || e.key === 'T')) {
      e.preventDefault();
      if (viewerEl.classList.contains('immersive')) toggleViewerFullscreen();
      requestAnimationFrame(() => emit('viewer:focus-tag'));
    } else if (!imageOnlyMode && plain && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      const img = currentImage();
      if (img) emit('compare:start', img);
    }
  });

  updateFullscreenUI();
  syncSlideshowUI();
}
