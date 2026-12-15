/* 搜索、筛选、排序、随机与同提示词聚类 */

import { state, hashString, on, emit, savePref } from './state.js';
import { $, toast, aspectOf, dateValue } from './dom.js';
import { syncURL } from './url.js';
import { refreshDropdown } from './dropdown.js';
import { parseSearchQuery, matchSearchQuery, describeSearchToken } from './search-syntax.js';
import { findSamePromptImages, findSimilarPromptImages } from './similarity.js';
import { assetKey } from './assets.js';

const searchEl = $('#search');
const searchPromptEl = $('#searchPrompt');
const sortByEl = $('#sortBy');
const orderBtn = $('#orderBtn');
const modelFilterEl = $('#modelFilter');
const samplerFilterEl = $('#samplerFilter');
const orientFilterEl = $('#orientFilter');
const dateFilterEl = $('#dateFilter');
const dateRangeEl = $('#dateRange');
const dateFromEl = $('#dateFrom');
const dateToEl = $('#dateTo');
const favOnlyEl = $('#favOnly');
const ratingFilterEl = $('#ratingFilter');
const tagFilterEl = $('#tagFilter');
const randomToggle = $('#randomToggle');
const shuffleBtn = $('#shuffleBtn');
const resetFiltersBtn = $('#resetFilters');
const activeFiltersEl = $('#activeFilters');
const relatedChipEl = $('#relatedChip');
const relatedChipText = $('#relatedChipText');
const clearRelatedBtn = $('#clearRelated');
const clusterModeBtns = [...document.querySelectorAll('.cluster-mode')];
const filtersBtn = $('#filtersBtn');
const filtersDone = $('#filtersDone');
const filtersBackdrop = $('#filtersBackdrop');

let searchTimer = 0;

export function applyFilters() {
  const tokens = parseSearchQuery(state.q);
  const now = Date.now();
  const customDate = state.date === 'custom';
  let cutoff = 0;
  let rangeFrom = -Infinity;
  let rangeTo = Infinity;

  if (customDate) {
    if (state.dateFrom) {
      const t = new Date(`${state.dateFrom}T00:00:00`).getTime();
      if (Number.isFinite(t)) rangeFrom = t;
    }
    if (state.dateTo) {
      const t = new Date(`${state.dateTo}T23:59:59.999`).getTime();
      if (Number.isFinite(t)) rangeTo = t;
    }
  } else if (state.date === 'today') {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    cutoff = d.getTime();
  } else {
    const days = { '3d': 3, '5d': 5, '7d': 7, '15d': 15, '30d': 30, '365d': 365 }[state.date];
    if (days) cutoff = now - days * 864e5;
  }

  let clusterBase = null;
  let clusterNames = null;
  if (state.clusterName) {
    const base = state.images.find(
      (img) => assetKey(img) === state.clusterName || img.name === state.clusterName,
    );
    if (base) {
      clusterBase = base;
      const matches = state.clusterMode === 'similar'
        ? findSimilarPromptImages(base, state.images)
        : findSamePromptImages(base, state.images);
      clusterNames = new Set(matches.map((m) => assetKey(m.img)));
    } else {
      state.clusterName = '';
    }
  }

  state.view = state.images.filter((img) => {
    if (tokens.length && !matchSearchQuery(img, tokens, state.inPrompt)) return false;
    if (clusterNames && !clusterNames.has(assetKey(img))) return false;
    if (state.model && img.model !== state.model) return false;
    if (state.sampler && img.sampler !== state.sampler) return false;
    if (state.favoriteOnly && !img.favorite) return false;
    if (state.rating) {
      const rating = Number(img.rating) || 0;
      if (state.rating === 'unrated') {
        if (rating > 0) return false;
      } else if (rating < Number(state.rating)) {
        return false;
      }
    }
    if (state.tag && !(img.tags || []).includes(state.tag)) return false;
    if (customDate) {
      if (img.mtime < rangeFrom || img.mtime > rangeTo) return false;
    } else if (cutoff && img.mtime < cutoff) return false;
    if (state.orient) {
      const a = aspectOf(img);
      if (state.orient === 'portrait' && a >= 0.95) return false;
      if (state.orient === 'landscape' && a <= 1.05) return false;
      if (state.orient === 'square' && (a < 0.95 || a > 1.05)) return false;
    }
    return true;
  });

  sortView();
  emit('view:render');
  emit('view:updated');
  updateFilterChips(tokens, clusterBase, clusterNames);
  syncURL();
}

function removeSearchToken(token) {
  const next = `${state.q.slice(0, token.start)} ${state.q.slice(token.end)}`
    .replace(/\s+/g, ' ')
    .trim();
  state.q = next;
  searchEl.value = next;
  applyFilters();
}

function updateFilterChips(tokens, clusterBase, clusterNames) {
  const fieldTokens = tokens.filter((token) => token.type === 'field');
  if (clusterBase) {
    relatedChipEl.classList.remove('hidden');
    relatedChipText.textContent = `· ${state.view.length} 张`;
    relatedChipEl.title = state.clusterMode === 'similar'
      ? `与 ${clusterBase.file} 提示词相似但不完全相同`
      : `与 ${clusterBase.file} 提示词完全相同`;
    for (const btn of clusterModeBtns) {
      const active = btn.dataset.mode === state.clusterMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  } else {
    relatedChipEl.classList.add('hidden');
  }
  for (const chip of activeFiltersEl.querySelectorAll('.filter-chip.search-condition')) chip.remove();
  for (const token of fieldTokens) {
    const chip = document.createElement('span');
    chip.className = 'filter-chip search-condition';
    chip.title = token.raw;
    const text = document.createElement('span');
    text.textContent = describeSearchToken(token);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.title = '移除此搜索条件';
    remove.setAttribute('aria-label', `移除搜索条件 ${describeSearchToken(token)}`);
    remove.textContent = '✕';
    remove.addEventListener('click', () => removeSearchToken(token));
    chip.append(text, remove);
    activeFiltersEl.append(chip);
  }
  const hasChips = !!clusterBase || fieldTokens.length > 0;
  activeFiltersEl.classList.toggle('hidden', !hasChips);
}

function clearRelated() {
  state.clusterName = '';
  state.clusterMode = 'same';
  applyFilters();
}

function sortView() {
  if (state.random) {
    const seed = String(state.randomSeed);
    state.view.sort((a, b) => {
      const ka = hashString(`${seed}|${a.name}`);
      const kb = hashString(`${seed}|${b.name}`);
      return ka - kb || a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    });
    return;
  }

  const dir = state.order === 'asc' ? 1 : -1;
  const key = state.sort;
  state.view.sort((a, b) => {
    let diff = 0;
    if (key === 'name') diff = a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    else if (key === 'size') diff = a.size - b.size;
    else if (key === 'pixels') diff = (a.width * a.height) - (b.width * b.height);
    else if (key === 'rating') {
      diff = (Number(a.rating) || 0) - (Number(b.rating) || 0);
      if (diff === 0) diff = (a.favorite ? 1 : 0) - (b.favorite ? 1 : 0);
    } else diff = a.mtime - b.mtime;
    if (diff === 0) diff = a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    return diff * dir;
  });
}

function buildFilterOptions() {
  const models = [...new Set(state.images.map((i) => i.model).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const samplers = [...new Set(state.images.map((i) => i.sampler).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  fillSelect(modelFilterEl, '全部模型', models, state.model, (v) => { state.model = v; });
  fillSelect(samplerFilterEl, '全部采样器', samplers, state.sampler, (v) => { state.sampler = v; });
  buildTagOptions();
}

function buildTagOptions() {
  const set = new Set();
  for (const img of state.images) {
    for (const tag of img.tags || []) set.add(tag);
  }
  const tags = [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  fillSelect(tagFilterEl, '全部标签', tags, state.tag, (v) => { state.tag = v; });
}

function fillSelect(select, allLabel, values, current, onChange) {
  const prev = current;
  select.innerHTML = '';
  const all = document.createElement('option');
  all.value = '';
  all.textContent = allLabel;
  select.appendChild(all);
  for (const v of values) {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = v;
    opt.title = v;
    select.appendChild(opt);
  }
  if (values.includes(prev)) {
    select.value = prev;
  } else {
    select.value = '';
    onChange('');
  }
  refreshDropdown(select);
}

function syncOrderButton() {
  orderBtn.textContent = state.order === 'desc' ? '↓' : '↑';
  orderBtn.title = state.order === 'desc' ? '当前：降序（点击切换升序）' : '当前：升序（点击切换降序）';
}

function syncRandomUI() {
  randomToggle.checked = state.random;
  shuffleBtn.classList.toggle('hidden', !state.random);
}

export function syncFilterControls() {
  searchEl.value = state.q;
  searchPromptEl.checked = state.inPrompt;
  sortByEl.value = ['name', 'mtime', 'size', 'pixels', 'rating'].includes(state.sort) ? state.sort : 'mtime';
  state.sort = sortByEl.value;
  syncOrderButton();
  modelFilterEl.value = state.model;
  samplerFilterEl.value = state.sampler;
  orientFilterEl.value = state.orient;
  dateFilterEl.value = state.date;
  dateRangeEl.classList.toggle('hidden', state.date !== 'custom');
  dateFromEl.value = state.dateFrom;
  dateToEl.value = state.dateTo;
  favOnlyEl.checked = state.favoriteOnly;
  if (!['', '1', '2', '3', '4', 'unrated'].includes(state.rating)) state.rating = '';
  ratingFilterEl.value = state.rating;
  tagFilterEl.value = state.tag;
  randomToggle.checked = state.random;
  shuffleBtn.classList.toggle('hidden', !state.random);
  [sortByEl, modelFilterEl, samplerFilterEl, orientFilterEl, dateFilterEl, ratingFilterEl, tagFilterEl].forEach(refreshDropdown);
}

function ensureDateDefaults() {
  if (!state.dateFrom) {
    let min = Infinity;
    for (const img of state.images) {
      if (img.mtime < min) min = img.mtime;
    }
    state.dateFrom = dateValue(Number.isFinite(min) ? new Date(min) : new Date(Date.now() - 30 * 864e5));
    dateFromEl.value = state.dateFrom;
  }
  if (!state.dateTo) {
    state.dateTo = dateValue(new Date());
    dateToEl.value = state.dateTo;
  }
}

export function resetFilters({ keepSort = true } = {}) {
  state.q = '';
  state.inPrompt = false;
  state.model = '';
  state.sampler = '';
  state.orient = '';
  state.date = 'all';
  state.dateFrom = '';
  state.dateTo = '';
  state.clusterName = '';
  state.clusterMode = 'same';
  state.favoriteOnly = false;
  state.rating = '';
  state.tag = '';
  if (!keepSort) {
    state.sort = 'mtime';
    state.order = 'desc';
  }
  syncFilterControls();
  applyFilters();
}

function openCluster(baseImg, mode = 'same') {
  if (!baseImg || !(baseImg.positive || baseImg.negative)) return;
  state.clusterName = assetKey(baseImg);
  state.clusterMode = mode === 'similar' ? 'similar' : 'same';
  state.q = '';
  state.inPrompt = false;
  state.model = '';
  state.sampler = '';
  state.orient = '';
  state.date = 'all';
  state.dateFrom = '';
  state.dateTo = '';
  state.favoriteOnly = false;
  state.rating = '';
  state.tag = '';
  syncFilterControls();
  emit('viewer:close');
  applyFilters();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeFilters() {
  document.body.classList.remove('filters-open');
  filtersBtn.setAttribute('aria-expanded', 'false');
}

export function initFilters() {
  searchEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.q = searchEl.value;
      applyFilters();
    }, 120);
  });

  searchPromptEl.addEventListener('change', () => {
    state.inPrompt = searchPromptEl.checked;
    applyFilters();
  });

  sortByEl.addEventListener('change', () => {
    state.sort = sortByEl.value;
    savePref('cg.sort', state.sort);
    applyFilters();
    if (state.random) toast('随机显示中，排序暂不生效');
  });

  orderBtn.addEventListener('click', () => {
    state.order = state.order === 'desc' ? 'asc' : 'desc';
    savePref('cg.order', state.order);
    syncOrderButton();
    applyFilters();
    if (state.random) toast('随机显示中，排序暂不生效');
  });

  modelFilterEl.addEventListener('change', () => { state.model = modelFilterEl.value; applyFilters(); });
  samplerFilterEl.addEventListener('change', () => { state.sampler = samplerFilterEl.value; applyFilters(); });
  orientFilterEl.addEventListener('change', () => { state.orient = orientFilterEl.value; applyFilters(); });
  favOnlyEl.addEventListener('change', () => { state.favoriteOnly = favOnlyEl.checked; applyFilters(); });
  ratingFilterEl.addEventListener('change', () => { state.rating = ratingFilterEl.value; applyFilters(); });
  tagFilterEl.addEventListener('change', () => { state.tag = tagFilterEl.value; applyFilters(); });

  dateFilterEl.addEventListener('change', () => {
    state.date = dateFilterEl.value;
    const custom = state.date === 'custom';
    dateRangeEl.classList.toggle('hidden', !custom);
    if (custom) ensureDateDefaults();
    applyFilters();
  });

  dateFromEl.addEventListener('change', () => {
    state.dateFrom = dateFromEl.value;
    if (state.date === 'custom') applyFilters();
  });
  dateToEl.addEventListener('change', () => {
    state.dateTo = dateToEl.value;
    if (state.date === 'custom') applyFilters();
  });

  randomToggle.addEventListener('change', () => {
    state.random = randomToggle.checked;
    if (state.random) {
      state.randomSeed = Date.now();
      savePref('cg.randomSeed', state.randomSeed);
    }
    savePref('cg.random', state.random ? '1' : '0');
    syncRandomUI();
    applyFilters();
  });

  shuffleBtn.addEventListener('click', () => {
    state.randomSeed = Date.now();
    savePref('cg.randomSeed', state.randomSeed);
    applyFilters();
  });

  resetFiltersBtn.addEventListener('click', () => resetFilters());
  clearRelatedBtn.addEventListener('click', clearRelated);
  for (const btn of clusterModeBtns) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode === 'similar' ? 'similar' : 'same';
      if (!state.clusterName || state.clusterMode === mode) return;
      state.clusterMode = mode;
      applyFilters();
    });
  }

  filtersBtn.addEventListener('click', () => {
    const open = document.body.classList.toggle('filters-open');
    filtersBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  filtersDone.addEventListener('click', closeFilters);
  filtersBackdrop.addEventListener('click', closeFilters);
  window.addEventListener('resize', () => {
    if (window.innerWidth > 900) closeFilters();
  });

  document.addEventListener('keydown', (e) => {
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    const viewerOpen = !$('#viewer').classList.contains('hidden');

    if (e.key === 'Escape' && document.body.classList.contains('filters-open')) {
      closeFilters();
      return;
    }

    if (e.key === '/' && !inField && !viewerOpen) {
      e.preventDefault();
      searchEl.focus();
    }
  });

  // 图片数据更新后：补齐日期默认值、重建下拉选项、应用筛选
  on('images:updated', () => {
    if (state.date === 'custom') {
      ensureDateDefaults();
      dateRangeEl.classList.remove('hidden');
    }
    buildFilterOptions();
    applyFilters();
  });

  on('annotations:changed', ({ tagsChanged }) => {
    const queryUsesAnnotations = /(^|\s)-?(rating|stars|fav|favorite|tag)\s*(:|>=|<=|>|<)/i.test(state.q);
    const active = state.favoriteOnly || state.rating || state.tag
      || state.sort === 'rating' || queryUsesAnnotations;
    if (tagsChanged) buildTagOptions();
    if (active) applyFilters();
  });
  on('cluster:open', openCluster);
  on('filters:reset-all', () => resetFilters({ keepSort: false }));
  on('filters:close', closeFilters);
  on('view:changed', () => {
    closeFilters();
    resetFilters();
  });

  syncFilterControls();
}
