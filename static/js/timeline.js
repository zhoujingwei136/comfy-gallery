/* 首页时间轴：按天或按月聚合当前结果，点击快速定位到该时间段 */

import { state, on, savePref } from './state.js';
import { $ } from './dom.js';

const el = $('#timeline');
const topbar = $('.topbar');
const stickyFilters = $('#stickyFilters');
const gridEl = $('#grid');
const MODE_KEY = 'cg.timelineMode';

let modePref = localStorage.getItem(MODE_KEY) || 'auto';
let groups = [];
let activeKey = '';
let rafId = 0;

function pad(n) {
  return String(n).padStart(2, '0');
}

function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function monthKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function resolveMode(images) {
  if (modePref === 'day' || modePref === 'month') return modePref;
  let min = Infinity;
  let max = -Infinity;
  for (const img of images) {
    if (img.mtime < min) min = img.mtime;
    if (img.mtime > max) max = img.mtime;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return 'month';
  return (max - min) > 60 * 864e5 ? 'month' : 'day';
}

function updateTopbarHeight() {
  if (!topbar) return;
  const h = Math.round(topbar.getBoundingClientRect().height);
  document.documentElement.style.setProperty('--topbar-h', `${h}px`);
}

function setActive(key) {
  activeKey = key;
  for (const btn of el.querySelectorAll('.timeline-chip')) {
    const on = btn.dataset.key === key;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function jumpTo(group) {
  if (!group) return;
  const gridTop = gridEl.getBoundingClientRect().top + window.scrollY;
  const headerOffset = (topbar?.offsetHeight || 0) + (stickyFilters?.offsetHeight || 0) + 14;
  const target = Math.max(0, gridTop + (group.minY || 0) - headerOffset);
  setActive(group.key);
  window.scrollTo({ top: target, behavior: 'smooth' });
}

function build() {
  rafId = 0;
  updateTopbarHeight();
  const images = state.view;
  if (!images.length) {
    groups = [];
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  const mode = resolveMode(images);
  const multiYear = new Set(images.map((img) => new Date(img.mtime).getFullYear())).size > 1;
  const map = new Map();
  for (const img of images) {
    const key = mode === 'day' ? dayKey(img.mtime) : monthKey(img.mtime);
    let group = map.get(key);
    if (!group) {
      group = { key, mtime: img.mtime, count: 0, minY: Infinity };
      map.set(key, group);
    }
    group.count += 1;
    if (img.mtime < group.mtime) group.mtime = img.mtime;
    const y = Number.isFinite(img._layoutY) ? img._layoutY : 0;
    if (y < group.minY) group.minY = y;
  }
  groups = [...map.values()].sort((a, b) => b.key.localeCompare(a.key));
  if (groups.length < 2) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  el.innerHTML = '';
  const inner = document.createElement('div');
  inner.className = 'timeline-inner';

  const label = document.createElement('span');
  label.className = 'timeline-label';
  label.textContent = '时间轴';

  const track = document.createElement('div');
  track.className = 'timeline-track';
  track.setAttribute('role', 'group');
  track.setAttribute('aria-label', mode === 'day' ? '按天时间轴' : '按月时间轴');

  for (const group of groups) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'timeline-chip';
    btn.dataset.key = group.key;
    btn.setAttribute('aria-pressed', 'false');
    const d = new Date(group.mtime);
    btn.title = mode === 'day'
      ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} · ${group.count} 张`
      : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 · ${group.count} 张`;

    const text = document.createElement('span');
    text.className = 'timeline-chip-label';
    if (mode === 'day') {
      text.textContent = multiYear
        ? `${String(d.getFullYear()).slice(2)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
        : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    } else {
      text.textContent = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    }
    const count = document.createElement('span');
    count.className = 'timeline-chip-count';
    count.textContent = String(group.count);
    btn.append(text, count);
    btn.addEventListener('click', () => jumpTo(group));
    track.appendChild(btn);
  }

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'timeline-mode';
  toggle.textContent = mode === 'day' ? '按天' : '按月';
  toggle.title = `当前${mode === 'day' ? '按天' : '按月'}显示，点击切换为${mode === 'day' ? '按月' : '按天'}`;
  toggle.setAttribute('aria-label', toggle.title);
  toggle.addEventListener('click', () => {
    modePref = mode === 'day' ? 'month' : 'day';
    savePref(MODE_KEY, modePref);
    build();
  });

  inner.append(label, track, toggle);
  el.append(inner);
  el.classList.remove('hidden');
  if (activeKey && groups.some((g) => g.key === activeKey)) setActive(activeKey);
}

function schedule() {
  if (rafId) return;
  rafId = requestAnimationFrame(build);
}

export function initTimeline() {
  updateTopbarHeight();
  if (window.ResizeObserver && topbar) {
    new ResizeObserver(updateTopbarHeight).observe(topbar);
  } else {
    window.addEventListener('resize', updateTopbarHeight);
  }
  on('view:updated', schedule);
  on('gallery:layout', schedule);
  on('images:updated', schedule);
}
