/* 大图查看器：信息面板、缩放拖拽、切换、全屏、下载 */

import { state, promptKey, on, emit } from './state.js';
import {
  $, esc, toast, copyText, fmtSize, fmtDate, imageURL, downloadURL, thumbURL,
} from './dom.js';
import { fetchMeta, revealImage } from './api.js';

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
const fileFacts = $('#fileFacts');
const paramFacts = $('#paramFacts');
const paramsSection = $('#paramsSection');
const positivePromptEl = $('#positivePrompt');
const negativePromptEl = $('#negativePrompt');
const promptSection = $('#promptSection');
const negSection = $('#negSection');
const rawDetails = $('#rawDetails');
const rawContent = $('#rawContent');
const revealBtn = $('#revealBtn');
const downloadBtn = $('#downloadBtn');
const fullscreenBtn = $('#fullscreenBtn');
const relatedSection = $('#relatedSection');
const relatedCount = $('#relatedCount');
const relatedStrip = $('#relatedStrip');
const relatedViewAll = $('#relatedViewAll');

let viewerIndex = -1;
let rawCache = null;
const preloaded = new Map();

/* ------------------------------- 查看器 ----------------------------- */

function openViewer(index) {
  if (index < 0 || index >= state.view.length) return;
  viewerIndex = index;
  viewerEl.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  showCurrent();
}

function closeViewer() {
  resetZoom();
  viewerEl.classList.remove('immersive');
  updateFullscreenUI();
  viewerEl.classList.add('hidden');
  document.body.style.overflow = '';
  viewerImg.removeAttribute('src');
  rawCache = null;
  rawContent.textContent = '展开后加载…';
  rawDetails.open = false;
}

function showCurrent() {
  const img = state.view[viewerIndex];
  if (!img) return;

  viewerName.textContent = img.file;
  viewerName.title = img.name;
  viewerPos.textContent = `${viewerIndex + 1} / ${state.view.length}`;
  navPrev.disabled = false;
  navNext.disabled = false;

  downloadBtn.href = downloadURL(img);
  downloadBtn.download = img.file;
  downloadBtn.removeAttribute('aria-disabled');

  resetZoom();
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

  renderFacts(img);
  renderPrompts(img);
  renderRelated(img);
  rawCache = null;
  rawContent.textContent = '展开后加载…';
  rawDetails.open = false;

  // 预加载相邻图片
  for (const d of [1, -1]) {
    const nb = state.view[viewerIndex + d];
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
  const n = state.view.length;
  if (!n) return;
  viewerIndex = (viewerIndex + delta + n) % n;
  showCurrent();
}

/* ---------------------------- 放大与拖拽 ---------------------------- */

const SAFE_TOP = 54;
let zoomed = false;
let zoomPan = { x: 0, y: 0 };
let zoomSize = { w: 0, h: 0, iw: 0, ih: 0 };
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

function applyZoom() {
  const nw = viewerImg.naturalWidth;
  const nh = viewerImg.naturalHeight;
  if (!nw || !nh) return;
  const w = viewerStage.clientWidth;
  const h = Math.max(120, viewerStage.clientHeight - SAFE_TOP);
  const scale = Math.max(w / nw, h / nh);
  const iw = Math.round(nw * scale);
  const ih = Math.round(nh * scale);
  zoomSize = { w, h, iw, ih };
  viewerImg.style.width = `${iw}px`;
  viewerImg.style.height = `${ih}px`;
  viewerImg.style.maxWidth = 'none';
  viewerImg.style.maxHeight = 'none';
  viewerImg.style.left = '0px';
  viewerImg.style.top = `${SAFE_TOP}px`;
  zoomPan = { x: (w - iw) / 2, y: (h - ih) / 2 };
  setZoomPan();
  zoomed = true;
  viewerStage.classList.add('zoomed');
  viewerImg.classList.add('zoomed');
  updateZoomButton();
  positionZoomButton();
}

function zoomIn() {
  if (zoomed || !viewerImg.naturalWidth) return;
  applyZoom();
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

/* --------------------------- 元数据与同提示词 ------------------------ */

function kvList(container, pairs) {
  container.innerHTML = '';
  for (const [label, value, mono] of pairs) {
    if (value === null || value === undefined || value === '') continue;
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    if (mono) dd.className = 'mono';
    dd.textContent = value;
    container.append(dt, dd);
  }
}

function renderFacts(img) {
  kvList(fileFacts, [
    ['文件名', img.file],
    ['目录', img.dir && img.dir !== '.' ? img.dir : '（根目录）'],
    ['分辨率', img.width && img.height ? `${img.width} × ${img.height}` : '—'],
    ['大小', fmtSize(img.size)],
    ['生成时间', fmtDate(img.mtime)],
  ]);

  const pairs = [];
  if (img.model) pairs.push(['模型', img.model]);
  if (img.loras && img.loras.length) {
    pairs.push(['LoRA', img.loras.map((l) => l.name).join('\n')]);
  }
  if (img.sampler) pairs.push(['采样器', img.sampler]);
  if (img.scheduler) pairs.push(['调度器', img.scheduler]);
  if (img.steps != null) pairs.push(['步数', img.steps]);
  if (img.cfg != null) pairs.push(['CFG', img.cfg]);
  if (img.seed) pairs.push(['种子', img.seed, true]);
  if (img.denoise != null) pairs.push(['降噪', img.denoise]);
  if (img.clip) pairs.push(['文本编码器', img.clip]);
  if (img.vae) pairs.push(['VAE', img.vae]);
  if (img.latent_w && img.latent_h && (img.latent_w !== img.width || img.latent_h !== img.height)) {
    pairs.push(['潜空间', `${img.latent_w} × ${img.latent_h}`]);
  }
  kvList(paramFacts, pairs);
  paramsSection.classList.toggle('hidden', pairs.length === 0);
  promptSection.style.display = img.has_prompt ? '' : 'none';
  negSection.style.display = img.has_prompt ? '' : 'none';
}

function renderPrompts(img) {
  positivePromptEl.textContent = img.positive || '';
  negativePromptEl.textContent = img.negative || '';
  positivePromptEl.dataset.text = img.positive || '';
  negativePromptEl.dataset.text = img.negative || '';
}

function renderRelated(img) {
  const key = img._pk || promptKey(img.positive);
  if (!key) {
    relatedSection.classList.add('hidden');
    return;
  }
  const matches = state.images.filter((x) => (x._pk || promptKey(x.positive)) === key);
  relatedSection.classList.remove('hidden');
  relatedCount.textContent = `共 ${matches.length} 张`;
  relatedViewAll.classList.toggle('hidden', matches.length <= 1);
  relatedStrip.innerHTML = '';

  const others = matches.filter((x) => x.name !== img.name).slice(0, 6);
  if (!others.length) {
    const empty = document.createElement('div');
    empty.className = 'related-empty';
    empty.textContent = '暂无其他同提示词图片';
    relatedStrip.appendChild(empty);
    return;
  }
  for (const item of others) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'related-thumb';
    btn.title = item.file;
    btn.setAttribute('aria-label', item.file);
    const thumb = document.createElement('img');
    thumb.loading = 'lazy';
    thumb.decoding = 'async';
    thumb.src = thumbURL(item);
    thumb.alt = '';
    btn.appendChild(thumb);
    btn.addEventListener('click', () => emit('cluster:open', img));
    relatedStrip.appendChild(btn);
  }
}

async function loadRaw() {
  const img = state.view[viewerIndex];
  if (!img) return;
  if (rawCache) { rawContent.innerHTML = rawCache; return; }
  if (!img.has_prompt) { rawContent.textContent = '这张图片没有内嵌生成信息。'; return; }
  rawContent.textContent = '读取中…';
  try {
    const data = await fetchMeta(img.name);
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
  const label = on ? '退出全屏（F）' : '全屏（F）';
  fullscreenBtn.title = label;
  fullscreenBtn.setAttribute('aria-label', on ? '退出全屏' : '全屏');
  // 预览区尺寸变了，放大状态下重新计算铺满比例
  if (zoomed) {
    setTimeout(() => {
      if (zoomed) applyZoom();
    }, 140);
  }
}

function toggleViewerFullscreen() {
  // 始终使用网页内沉浸模式，避免 Safari 把元素全屏开成新窗口/Space
  viewerEl.classList.toggle('immersive');
  updateFullscreenUI();
}

/* ------------------------------- 事件 ------------------------------- */

export function initViewer() {
  on('viewer:open', openViewer);
  on('viewer:close', closeViewer);

  viewerClose.addEventListener('click', closeViewer);
  navPrev.addEventListener('click', (e) => { e.stopPropagation(); nav(-1); });
  navNext.addEventListener('click', (e) => { e.stopPropagation(); nav(1); });

  viewerStage.addEventListener('click', (e) => {
    // 点击空白区域关闭；图片本身的点击用于缩放
    if (e.target === viewerStage) closeViewer();
  });

  revealBtn.addEventListener('click', async () => {
    const img = state.view[viewerIndex];
    if (!img) return;
    try {
      await revealImage(img.name);
    } catch { toast('打开失败'); }
  });

  downloadBtn.addEventListener('click', () => {
    if (downloadBtn.getAttribute('href')) toast('开始下载');
  });

  relatedViewAll.addEventListener('click', () => {
    const img = state.view[viewerIndex];
    if (img) emit('cluster:open', img);
  });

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
    if (!zoomed || e.button !== 0) return;
    dragState = { sx: e.clientX, sy: e.clientY, px: zoomPan.x, py: zoomPan.y, moved: false };
    viewerStage.classList.add('dragging');
    try { viewerImg.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
  });

  viewerImg.addEventListener('pointermove', (e) => {
    if (!dragState) {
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

  viewerImg.addEventListener('pointerup', endDrag);
  viewerImg.addEventListener('pointercancel', endDrag);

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
      if (zoomed) applyZoom();
      if (zoomBtn.classList.contains('visible')) positionZoomButton();
    }, 120);
  });

  fullscreenBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleViewerFullscreen();
  });

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.copy;
      const el = key === 'positive' ? positivePromptEl : negativePromptEl;
      copyText(el.dataset.text || el.textContent || '');
    });
  });

  rawDetails.addEventListener('toggle', () => {
    if (rawDetails.open) loadRaw();
  });

  document.querySelectorAll('[data-copy-raw]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const img = state.view[viewerIndex];
      if (!img) return;
      const which = btn.dataset.copyRaw;
      try {
        const data = await fetchMeta(img.name);
        copyText(data[which] ? JSON.stringify(data[which], null, 2) : '');
      } catch { toast('读取失败'); }
    });
  });

  document.addEventListener('keydown', (e) => {
    // 筛选抽屉打开时，Esc 交给筛选模块处理
    if (e.key === 'Escape' && document.body.classList.contains('filters-open')) return;

    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    const viewerOpen = !viewerEl.classList.contains('hidden');
    if (!viewerOpen) return;

    if (e.key === 'Escape') { e.preventDefault(); closeViewer(); }
    else if (e.key === 'ArrowLeft' && !inField) { e.preventDefault(); nav(-1); }
    else if (e.key === 'ArrowRight' && !inField) { e.preventDefault(); nav(1); }
    else if ((e.key === 'f' || e.key === 'F') && !inField) {
      e.preventDefault();
      toggleViewerFullscreen();
    }
  });

  updateFullscreenUI();
}
