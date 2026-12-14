/* ComfyUI 图库前端 */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);

  const gridEl = $('#grid');
  const emptyEl = $('#empty');
  const emptyTextEl = $('#emptyText');
  const emptyResetEl = $('#emptyReset');
  const bannerEl = $('#banner');
  const countEl = $('#count');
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
  const tileSizeEl = $('#tileSize');
  const randomToggle = $('#randomToggle');
  const shuffleBtn = $('#shuffleBtn');
  const refreshBtn = $('#refreshBtn');
  const settingsBtn = $('#settingsBtn');
  const filtersBtn = $('#filtersBtn');
  const filtersDone = $('#filtersDone');
  const filtersBackdrop = $('#filtersBackdrop');
  const activeFiltersEl = $('#activeFilters');
  const relatedChipText = $('#relatedChipText');
  const clearRelatedBtn = $('#clearRelated');
  const newImagesPill = $('#newImagesPill');
  const newImagesText = $('#newImagesText');
  const fullscreenBtn = $('#fullscreenBtn');
  const relatedSection = $('#relatedSection');
  const relatedCount = $('#relatedCount');
  const relatedStrip = $('#relatedStrip');
  const relatedViewAll = $('#relatedViewAll');
  const toastEl = $('#toast');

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

  const settingsDialog = $('#settingsDialog');
  const rootInput = $('#rootInput');
  const cacheInfoEl = $('#cacheInfo');
  const cacheStatusEl = $('#cacheStatus');
  const cleanCacheBtn = $('#cleanCache');
  const brParent = $('#brParent');
  const brPath = $('#brPath');
  const dirList = $('#dirList');
  const brCount = $('#brCount');
  const brUse = $('#brUse');
  const setSave = $('#setSave');

  const GAP = 14;
  const MAX_COLS = 10;
  const storedSize = parseInt(localStorage.getItem('cg.tileSize'), 10);

  const state = {
    root: '',
    images: [],
    view: [],
    sort: localStorage.getItem('cg.sort') || 'mtime',
    order: localStorage.getItem('cg.order') || 'desc',
    dirMtime: '',
    q: '',
    inPrompt: false,
    model: '',
    sampler: '',
    orient: '',
    date: 'all',
    dateFrom: '',
    dateTo: '',
    tileSize: Number.isFinite(storedSize) ? Math.min(420, Math.max(120, storedSize)) : 252,
    random: localStorage.getItem('cg.random') === '1',
    randomSeed: Number(localStorage.getItem('cg.randomSeed')) || Date.now(),
    relatedPromptKey: '',
    clusterName: '',
  };

  let pendingImages = null;
  let pendingAdded = 0;

  let viewerIndex = -1;
  let rawCache = null;
  let browsePath = '';
  let searchTimer = 0;
  let resizeTimer = 0;
  const preloaded = new Map();

  /* ------------------------------- 工具 ------------------------------- */

  function esc(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }

  async function copyText(text) {
    if (!text) { toast('没有可复制的内容'); return; }
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('已复制'); }
      catch { toast('复制失败'); }
      ta.remove();
    }
  }

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return '—';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function fmtDate(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtShortDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function thumbURL(img) {
    return `/api/thumb?name=${encodeURIComponent(img.name)}&v=${img.mtime}`;
  }

  function imageURL(img) {
    return `/api/image?name=${encodeURIComponent(img.name)}&v=${img.mtime}`;
  }

  function downloadURL(img) {
    return `/download/${encodeURIComponent(img.name)}`;
  }

  function aspectOf(img) {
    const w = img.width || 1;
    const h = img.height || 1;
    return w / h;
  }

  function promptKey(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  /* ---------------------------- URL 状态 ----------------------------- */

  function readURLState() {
    const params = new URLSearchParams(location.search);
    if (params.has('q')) state.q = params.get('q') || '';
    state.inPrompt = params.get('p') === '1';
    if (params.has('model')) state.model = params.get('model') || '';
    if (params.has('sampler')) state.sampler = params.get('sampler') || '';
    if (params.has('orient')) state.orient = params.get('orient') || '';
    if (params.has('date')) state.date = params.get('date') || 'all';
    if (state.date === 'custom') {
      state.dateFrom = params.get('from') || '';
      state.dateTo = params.get('to') || '';
    }
    if (params.has('sort')) {
      const sort = params.get('sort');
      if (['name', 'mtime', 'size', 'pixels'].includes(sort)) state.sort = sort;
    }
    if (params.has('order')) {
      state.order = params.get('order') === 'asc' ? 'asc' : 'desc';
    }
    if (params.has('random')) state.random = params.get('random') === '1';
    if (params.has('size')) {
      const size = parseInt(params.get('size'), 10);
      if (Number.isFinite(size)) state.tileSize = Math.min(420, Math.max(120, size));
    }
    if (params.has('cluster')) state.clusterName = params.get('cluster') || '';
  }

  function syncFilterControls() {
    searchEl.value = state.q;
    searchPromptEl.checked = state.inPrompt;
    sortByEl.value = ['name', 'mtime', 'size', 'pixels'].includes(state.sort) ? state.sort : 'mtime';
    state.sort = sortByEl.value;
    syncOrderButton();
    modelFilterEl.value = state.model;
    samplerFilterEl.value = state.sampler;
    orientFilterEl.value = state.orient;
    dateFilterEl.value = state.date;
    dateRangeEl.classList.toggle('hidden', state.date !== 'custom');
    dateFromEl.value = state.dateFrom;
    dateToEl.value = state.dateTo;
    tileSizeEl.value = String(state.tileSize);
    randomToggle.checked = state.random;
    shuffleBtn.classList.toggle('hidden', !state.random);
    [modelFilterEl, samplerFilterEl, orientFilterEl, dateFilterEl].forEach(refreshDropdown);
  }

  function syncURL() {
    const params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.inPrompt) params.set('p', '1');
    if (state.model) params.set('model', state.model);
    if (state.sampler) params.set('sampler', state.sampler);
    if (state.orient) params.set('orient', state.orient);
    if (state.date && state.date !== 'all') params.set('date', state.date);
    if (state.date === 'custom') {
      if (state.dateFrom) params.set('from', state.dateFrom);
      if (state.dateTo) params.set('to', state.dateTo);
    }
    if (state.sort !== 'mtime') params.set('sort', state.sort);
    if (state.order !== 'desc') params.set('order', state.order);
    if (state.random) params.set('random', '1');
    if (state.tileSize !== 252) params.set('size', String(state.tileSize));
    if (state.relatedPromptKey && state.clusterName) params.set('cluster', state.clusterName);
    const qs = params.toString();
    try {
      history.replaceState(null, '', qs ? `${location.pathname}?${qs}` : location.pathname);
    } catch { /* 忽略 */ }
  }

  /* ------------------------------ 主题 ------------------------------ */

  const themeBtn = $('#themeBtn');
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const THEME_KEY = 'cg.theme';
  const THEME_LABELS = { auto: '跟随系统', light: '浅色', dark: '深色' };
  const themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let themeMode = 'auto';
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'auto' || saved === 'light' || saved === 'dark') themeMode = saved;
  } catch { /* 忽略 */ }

  function applyTheme() {
    const effective = themeMode === 'auto'
      ? (themeMedia && themeMedia.matches ? 'dark' : 'light')
      : themeMode;
    document.documentElement.dataset.theme = effective;
    document.documentElement.style.colorScheme = effective;
    if (themeMeta) themeMeta.setAttribute('content', effective === 'dark' ? '#0d0f14' : '#f4f6fa');
    if (themeBtn) {
      themeBtn.dataset.mode = themeMode;
      const label = `主题：${THEME_LABELS[themeMode]}`;
      themeBtn.title = `${label}（点击切换）`;
      themeBtn.setAttribute('aria-label', label);
    }
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      themeMode = themeMode === 'auto' ? 'light' : themeMode === 'light' ? 'dark' : 'auto';
      try { localStorage.setItem(THEME_KEY, themeMode); } catch { /* 忽略 */ }
      applyTheme();
      toast(`主题：${THEME_LABELS[themeMode]}`);
    });
  }

  if (themeMedia) {
    const onSchemeChange = () => { if (themeMode === 'auto') applyTheme(); };
    if (themeMedia.addEventListener) themeMedia.addEventListener('change', onSchemeChange);
    else if (themeMedia.addListener) themeMedia.addListener(onSchemeChange);
  }

  applyTheme();

  /* ---------------------------- 自定义下拉框 ---------------------------- */

  const ddState = { open: null };

  function closeDropdown() {
    const open = ddState.open;
    if (!open) return;
    open.dd.classList.remove('open');
    open.trigger.setAttribute('aria-expanded', 'false');
    open.menu.classList.remove('open');
    ddState.open = null;
  }

  function syncDropdownLabel(ref) {
    const opt = ref.select.selectedOptions[0];
    ref.label.textContent = opt ? opt.textContent : '—';
    ref.trigger.title = opt ? (opt.title || opt.textContent) : '';
    for (const item of ref.items) {
      const selected = item.dataset.value === ref.select.value;
      item.classList.toggle('selected', selected);
      item.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
  }

  function buildDropdown(ref) {
    const { select, menu } = ref;
    menu.innerHTML = '';
    ref.items = [];
    Array.from(select.options).forEach((opt, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'dd-item';
      item.setAttribute('role', 'option');
      item.dataset.value = opt.value;
      item.title = opt.title || opt.textContent;
      const check = document.createElement('span');
      check.className = 'dd-check';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = '✓';
      const text = document.createElement('span');
      text.className = 'dd-txt';
      text.textContent = opt.textContent;
      item.append(check, text);
      item.addEventListener('click', () => chooseDropdown(ref, opt.value));
      item.addEventListener('mousemove', () => setDropdownActive(ref, index));
      menu.appendChild(item);
      ref.items.push(item);
    });
    syncDropdownLabel(ref);
  }

  function setDropdownActive(ref, index) {
    ref.active = index;
    ref.items.forEach((item, i) => item.classList.toggle('active', i === index));
    const item = ref.items[index];
    if (item) item.scrollIntoView({ block: 'nearest' });
  }

  function positionDropdown(ref) {
    const tr = ref.trigger.getBoundingClientRect();
    const { menu } = ref;
    menu.style.width = 'max-content';
    menu.style.visibility = 'hidden';
    menu.classList.add('open');
    const width = Math.min(380, Math.max(tr.width, menu.offsetWidth));
    menu.style.width = `${width}px`;
    let left = tr.left;
    if (left + width > window.innerWidth - 8) left = Math.max(8, tr.right - width);
    let top = tr.bottom + 6;
    const height = menu.offsetHeight;
    if (top + height > window.innerHeight - 8) top = Math.max(8, tr.top - 6 - height);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.visibility = '';
  }

  function openDropdown(ref) {
    if (ddState.open === ref) { closeDropdown(); return; }
    closeDropdown();
    buildDropdown(ref);
    positionDropdown(ref);
    ref.dd.classList.add('open');
    ref.trigger.setAttribute('aria-expanded', 'true');
    ref.openScrollY = window.scrollY;
    ddState.open = ref;
    const selectedIndex = Math.max(0, Array.from(ref.select.options).findIndex((o) => o.value === ref.select.value));
    setDropdownActive(ref, selectedIndex);
    ref.menu.focus({ preventScroll: true });
  }

  function chooseDropdown(ref, value) {
    ref.select.value = value;
    syncDropdownLabel(ref);
    closeDropdown();
    ref.trigger.focus({ preventScroll: true });
    ref.select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function refreshDropdown(select) {
    const ref = select._dd;
    if (!ref) return;
    if (ddState.open === ref) closeDropdown();
    buildDropdown(ref);
  }

  function enhanceSelect(select) {
    if (select._dd) { refreshDropdown(select); return; }
    select.classList.add('native-hidden');

    const dd = document.createElement('div');
    dd.className = 'dd';
    if (select.id === 'sortBy') dd.classList.add('dd-sort');
    if (select.classList.contains('filter')) dd.classList.add('dd-filter');

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'dd-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const label = document.createElement('span');
    label.className = 'dd-label';
    const chev = document.createElement('span');
    chev.className = 'dd-chev';
    chev.innerHTML = '<svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    trigger.append(label, chev);
    dd.appendChild(trigger);

    const menu = document.createElement('div');
    menu.className = 'dd-menu';
    menu.setAttribute('role', 'listbox');
    menu.tabIndex = -1;
    document.body.appendChild(menu);

    select.after(dd);

    const ref = { select, dd, trigger, label, menu, items: [], active: -1 };
    select._dd = ref;

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      openDropdown(ref);
    });
    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openDropdown(ref);
      }
    });
    menu.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setDropdownActive(ref, Math.min(ref.items.length - 1, ref.active + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setDropdownActive(ref, Math.max(0, ref.active - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setDropdownActive(ref, 0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setDropdownActive(ref, ref.items.length - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const item = ref.items[ref.active];
        if (item) chooseDropdown(ref, item.dataset.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeDropdown();
        ref.trigger.focus({ preventScroll: true });
      } else if (e.key === 'Tab') {
        closeDropdown();
      }
    });

    buildDropdown(ref);
  }

  document.addEventListener('pointerdown', (e) => {
    const open = ddState.open;
    if (!open) return;
    if (open.dd.contains(e.target) || open.menu.contains(e.target)) return;
    closeDropdown();
  }, true);

  window.addEventListener('scroll', (e) => {
    const open = ddState.open;
    if (!open) return;
    if (open.menu.contains(e.target)) return;
    // 同一滚动位置的事件（例如截图工具触发的无位移滚动）不关闭菜单
    if (window.scrollY === open.openScrollY) return;
    closeDropdown();
  }, true);

  window.addEventListener('resize', () => {
    if (ddState.open) positionDropdown(ddState.open);
  });

  function enhanceAllSelects() {
    document.querySelectorAll('.topbar select').forEach(enhanceSelect);
  }

  /* ------------------------------ 数据加载 ---------------------------- */

  async function fetchImagesData() {
    const res = await fetch('/api/images', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function applyImagesData(data) {
    state.root = data.root || '';
    state.dirMtime = data.dir_mtime_ns || '';
    state.images = Array.isArray(data.images) ? data.images : [];
    for (const img of state.images) img._pk = promptKey(img.positive);

    if (state.clusterName && !state.relatedPromptKey) {
      const base = state.images.find((img) => img.name === state.clusterName);
      state.relatedPromptKey = base ? base._pk : '';
      if (!base) state.clusterName = '';
    }

    if (state.date === 'custom') {
      ensureDateDefaults();
      dateRangeEl.classList.remove('hidden');
    }

    refreshBanner(data);
    buildFilterOptions();
    applyFilters();
    countEl.title = state.root;
  }

  async function loadImages({ silent = false } = {}) {
    if (!silent) countEl.textContent = '加载中…';
    try {
      const data = await fetchImagesData();
      hideNewPill();
      applyImagesData(data);
    } catch (err) {
      state.images = [];
      applyFilters();
      countEl.textContent = '—';
      bannerEl.classList.remove('hidden');
      bannerEl.innerHTML = `<span>无法连接本地服务：${esc(err.message)}。请确认 server.py 正在运行。</span>`;
    }
  }

  function refreshBanner(data) {
    if (data && data.exists === false) {
      bannerEl.classList.remove('hidden');
      bannerEl.innerHTML = `<span>图片目录不存在：<code>${esc(data.root)}</code></span>
        <button class="ghost-btn" id="bannerSettings">修改目录</button>`;
      const btn = $('#bannerSettings');
      if (btn) btn.addEventListener('click', openSettings);
    } else {
      bannerEl.classList.add('hidden');
      bannerEl.innerHTML = '';
    }
  }

  function buildFilterOptions() {
    const models = [...new Set(state.images.map((i) => i.model).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const samplers = [...new Set(state.images.map((i) => i.sampler).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    fillSelect(modelFilterEl, '全部模型', models, state.model, (v) => { state.model = v; });
    fillSelect(samplerFilterEl, '全部采样器', samplers, state.sampler, (v) => { state.sampler = v; });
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

  /* ------------------------------ 筛选排序 ---------------------------- */

  function applyFilters() {
    const q = state.q.trim().toLowerCase();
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

    state.view = state.images.filter((img) => {
      if (q) {
        let hit = img.name.toLowerCase().includes(q);
        if (!hit && state.inPrompt) {
          hit = (img.positive || '').toLowerCase().includes(q)
            || (img.negative || '').toLowerCase().includes(q);
        }
        if (!hit) return false;
      }
      if (state.relatedPromptKey && img._pk !== state.relatedPromptKey) return false;
      if (state.model && img.model !== state.model) return false;
      if (state.sampler && img.sampler !== state.sampler) return false;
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
    render();
    updateCount();
    updateRelatedChip();
    syncURL();
  }

  function updateRelatedChip() {
    if (state.relatedPromptKey) {
      activeFiltersEl.classList.remove('hidden');
      relatedChipText.textContent = `同提示词 · ${state.view.length} 张`;
    } else {
      activeFiltersEl.classList.add('hidden');
    }
  }

  function clearRelated() {
    state.relatedPromptKey = '';
    state.clusterName = '';
    applyFilters();
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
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
      else diff = a.mtime - b.mtime;
      if (diff === 0) diff = a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
      return diff * dir;
    });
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

  /* -------------------------------- 渲染 ------------------------------ */

  function render() {
    gridEl.innerHTML = '';
    gridEl.style.height = '0px';

    if (!state.view.length) {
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
        openViewer(idx);
      });

      img._aspect = aspectOf(img);
      img._el = tile;
      frag.appendChild(tile);
    }

    gridEl.appendChild(frag);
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
      btn.addEventListener('click', () => openCluster(img));
      relatedStrip.appendChild(btn);
    }
  }

  function openCluster(baseImg) {
    const key = baseImg._pk || promptKey(baseImg.positive);
    if (!key) return;
    state.relatedPromptKey = key;
    state.clusterName = baseImg.name;
    state.q = '';
    state.inPrompt = false;
    state.model = '';
    state.sampler = '';
    state.orient = '';
    state.date = 'all';
    state.dateFrom = '';
    state.dateTo = '';
    syncFilterControls();
    closeViewer();
    applyFilters();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function loadRaw() {
    const img = state.view[viewerIndex];
    if (!img) return;
    if (rawCache) { rawContent.innerHTML = rawCache; return; }
    if (!img.has_prompt) { rawContent.textContent = '这张图片没有内嵌生成信息。'; return; }
    rawContent.textContent = '读取中…';
    try {
      const res = await fetch(`/api/meta?name=${encodeURIComponent(img.name)}`);
      const data = await res.json();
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

  /* ------------------------------- 设置 ------------------------------- */

  async function openSettings() {
    closeFilters();
    document.body.classList.add('dialog-open');
    rootInput.value = state.root;
    if (!settingsDialog.open) settingsDialog.showModal();
    brParent.disabled = true;
    browse(state.root || '/');
    if (cacheStatusEl) cacheStatusEl.textContent = '';
    loadCacheInfo();
  }

  async function loadCacheInfo() {
    if (!cacheInfoEl) return;
    try {
      const res = await fetch('/api/cache', { cache: 'no-store' });
      const d = await res.json();
      cacheInfoEl.textContent = `${d.thumb_count} 张 · ${fmtSize(d.thumb_bytes)} · 索引 ${fmtSize(d.index_bytes)} · 上限 ${fmtSize(d.limit_bytes)}`;
    } catch {
      cacheInfoEl.textContent = '读取失败';
    }
  }

  if (cleanCacheBtn) {
    cleanCacheBtn.addEventListener('click', async () => {
      cleanCacheBtn.disabled = true;
      cleanCacheBtn.textContent = '清理中…';
      try {
        const res = await fetch('/api/cache/clean', { method: 'POST' });
        const d = await res.json();
        await loadCacheInfo();
        const msg = d.removed
          ? `已清理 ${d.removed} 个文件，释放 ${fmtSize(d.freed_bytes)}`
          : '缓存已经很干净了';
        if (cacheStatusEl) cacheStatusEl.textContent = msg;
        toast(msg);
      } catch {
        toast('清理失败');
      } finally {
        cleanCacheBtn.disabled = false;
        cleanCacheBtn.textContent = '清理缓存';
      }
    });
  }

  async function browse(path) {
    dirList.innerHTML = '<div class="dir-empty">读取中…</div>';
    try {
      const res = await fetch(`/api/browse?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      if (data.error) {
        dirList.innerHTML = `<div class="dir-empty">${esc(data.error)}</div>`;
        return;
      }
      browsePath = data.path;
      brPath.textContent = data.path;
      brPath.title = data.path;
      brCount.textContent = data.images
        ? `此文件夹含 ${data.capped ? '超过 ' : ''}${data.images} 张图片（含子文件夹）`
        : '此文件夹没有图片';
      brParent.disabled = !data.parent;

      dirList.innerHTML = '';
      if (data.parent) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'dir-row parent';
        row.innerHTML = `<span class="folder">↰</span><span class="dir-name">..</span>`;
        row.addEventListener('click', () => browse(data.parent));
        dirList.appendChild(row);
      }
      if (!data.dirs.length) {
        const e = document.createElement('div');
        e.className = 'dir-empty';
        e.textContent = '没有子文件夹';
        dirList.appendChild(e);
      }
      for (const d of data.dirs) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'dir-row';
        row.innerHTML = `<span class="folder">▸</span><span class="dir-name">${esc(d.name)}</span>`
          + `<span class="dir-count">${d.images ? d.images + ' 图' : ''}</span>`;
        row.title = d.path;
        row.addEventListener('click', () => browse(d.path));
        dirList.appendChild(row);
      }
    } catch (err) {
      dirList.innerHTML = `<div class="dir-empty">读取失败：${esc(err.message)}</div>`;
    }
  }

  async function saveSettings() {
    const root = rootInput.value.trim();
    if (!root) { toast('请输入目录路径'); return; }
    setSave.disabled = true;
    setSave.textContent = '保存中…';
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      settingsDialog.close();
      toast(`已切换目录，共 ${data.count} 张图片`);
      await loadImages();
    } catch (err) {
      toast(err.message);
    } finally {
      setSave.disabled = false;
      setSave.textContent = '保存并刷新';
    }
  }

  /* ------------------------------- 事件 ------------------------------- */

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

  sortByEl.value = ['name', 'mtime', 'size', 'pixels'].includes(state.sort) ? state.sort : 'mtime';
  state.sort = sortByEl.value;
  sortByEl.addEventListener('change', () => {
    state.sort = sortByEl.value;
    localStorage.setItem('cg.sort', state.sort);
    applyFilters();
    if (state.random) toast('随机显示中，排序暂不生效');
  });

  function syncOrderButton() {
    orderBtn.textContent = state.order === 'desc' ? '↓' : '↑';
    orderBtn.title = state.order === 'desc' ? '当前：降序（点击切换升序）' : '当前：升序（点击切换降序）';
  }
  syncOrderButton();
  orderBtn.addEventListener('click', () => {
    state.order = state.order === 'desc' ? 'asc' : 'desc';
    localStorage.setItem('cg.order', state.order);
    syncOrderButton();
    applyFilters();
    if (state.random) toast('随机显示中，排序暂不生效');
  });

  modelFilterEl.addEventListener('change', () => { state.model = modelFilterEl.value; applyFilters(); });
  samplerFilterEl.addEventListener('change', () => { state.sampler = samplerFilterEl.value; applyFilters(); });
  orientFilterEl.addEventListener('change', () => { state.orient = orientFilterEl.value; applyFilters(); });

  function dateValue(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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

  tileSizeEl.value = String(state.tileSize);
  let tileLayoutRaf = 0;
  tileSizeEl.addEventListener('input', () => {
    state.tileSize = Math.max(120, Math.min(420, Number(tileSizeEl.value) || 252));
    try { localStorage.setItem('cg.tileSize', String(state.tileSize)); } catch { /* 忽略 */ }
    if (tileLayoutRaf) return;
    tileLayoutRaf = requestAnimationFrame(() => {
      tileLayoutRaf = 0;
      layout();
    });
  });

  function syncRandomUI() {
    randomToggle.checked = state.random;
    shuffleBtn.classList.toggle('hidden', !state.random);
  }
  syncRandomUI();

  randomToggle.addEventListener('change', () => {
    state.random = randomToggle.checked;
    if (state.random) {
      state.randomSeed = Date.now();
      try { localStorage.setItem('cg.randomSeed', String(state.randomSeed)); } catch { /* 忽略 */ }
    }
    try { localStorage.setItem('cg.random', state.random ? '1' : '0'); } catch { /* 忽略 */ }
    syncRandomUI();
    applyFilters();
  });

  shuffleBtn.addEventListener('click', () => {
    state.randomSeed = Date.now();
    try { localStorage.setItem('cg.randomSeed', String(state.randomSeed)); } catch { /* 忽略 */ }
    applyFilters();
  });

  function resetFilters({ keepSort = true } = {}) {
    state.q = '';
    state.inPrompt = false;
    state.model = '';
    state.sampler = '';
    state.orient = '';
    state.date = 'all';
    state.dateFrom = '';
    state.dateTo = '';
    state.relatedPromptKey = '';
    state.clusterName = '';
    if (!keepSort) {
      state.sort = 'mtime';
      state.order = 'desc';
    }
    syncFilterControls();
    applyFilters();
  }

  $('#resetFilters').addEventListener('click', () => resetFilters());
  emptyResetEl.addEventListener('click', () => resetFilters({ keepSort: false }));

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.classList.add('spinning');
    try {
      await fetch('/api/refresh', { method: 'POST' });
      await loadImages({ silent: true });
      toast('已刷新');
    } catch {
      toast('刷新失败');
    } finally {
      setTimeout(() => refreshBtn.classList.remove('spinning'), 400);
    }
  });

  settingsBtn.addEventListener('click', openSettings);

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
      await fetch('/api/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: img.name }),
      });
    } catch { toast('打开失败'); }
  });

  downloadBtn.addEventListener('click', () => {
    if (downloadBtn.getAttribute('href')) toast('开始下载');
  });

  clearRelatedBtn.addEventListener('click', clearRelated);
  relatedViewAll.addEventListener('click', () => {
    const img = state.view[viewerIndex];
    if (img) openCluster(img);
  });

  /* --------------------------- 手机筛选抽屉 --------------------------- */

  function closeFilters() {
    document.body.classList.remove('filters-open');
    filtersBtn.setAttribute('aria-expanded', 'false');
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

  /* ---------------------------- 新图提示条 ---------------------------- */

  function showNewPill(added) {
    newImagesText.textContent = added > 0 ? `发现 ${added} 张新图片` : '图片目录有更新';
    newImagesPill.classList.remove('hidden');
  }

  function hideNewPill() {
    pendingImages = null;
    pendingAdded = 0;
    newImagesPill.classList.add('hidden');
  }

  newImagesPill.addEventListener('click', () => {
    if (!pendingImages) return;
    const data = pendingImages;
    const added = pendingAdded;
    hideNewPill();
    applyImagesData(data);
    if (added > 0) toast(`已加载 ${added} 张新图片`);
  });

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
        const res = await fetch(`/api/meta?name=${encodeURIComponent(img.name)}`);
        const data = await res.json();
        copyText(data[which] ? JSON.stringify(data[which], null, 2) : '');
      } catch { toast('读取失败'); }
    });
  });

  brParent.addEventListener('click', async () => {
    if (!browsePath) return;
    const parts = browsePath.split('/').filter(Boolean);
    if (parts.length <= 1) return;
    await browse('/' + parts.slice(0, -1).join('/'));
  });

  brUse.addEventListener('click', () => {
    if (browsePath) {
      rootInput.value = browsePath;
      toast(`已选择：${browsePath}`);
    }
  });

  setSave.addEventListener('click', saveSettings);

  settingsDialog.addEventListener('close', () => {
    document.body.classList.remove('dialog-open');
  });

  /* ------------------------------ 快捷键 ------------------------------ */

  document.addEventListener('keydown', (e) => {
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    const viewerOpen = !viewerEl.classList.contains('hidden');

    if (e.key === 'Escape' && document.body.classList.contains('filters-open')) {
      closeFilters();
      return;
    }

    if (e.key === '/' && !inField && !viewerOpen) {
      e.preventDefault();
      searchEl.focus();
      return;
    }

    if (viewerOpen) {
      if (e.key === 'Escape') { e.preventDefault(); closeViewer(); }
      else if (e.key === 'ArrowLeft' && !inField) { e.preventDefault(); nav(-1); }
      else if (e.key === 'ArrowRight' && !inField) { e.preventDefault(); nav(1); }
      else if ((e.key === 'f' || e.key === 'F') && !inField) {
        e.preventDefault();
        toggleViewerFullscreen();
      }
    }
  });

  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(layout, 120);
  });

  /* ------------------------------- 启动 ------------------------------- */

  readURLState();
  syncFilterControls();
  enhanceAllSelects();

  // 目录变化时不打断当前浏览，只显示「发现新图片」提示条
  setInterval(async () => {
    if (document.hidden || settingsDialog.open) return;
    if (!viewerEl.classList.contains('hidden')) return;
    if (pendingImages) return;
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      const s = await res.json();
      if (!s.dir_mtime_ns || !state.dirMtime || String(s.dir_mtime_ns) === String(state.dirMtime)) {
        return;
      }
      const nextMtime = String(s.dir_mtime_ns);
      const data = await fetchImagesData();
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
    } catch {
      /* 服务停止时静默失败 */
    }
  }, 15000);

  loadImages();
})();
