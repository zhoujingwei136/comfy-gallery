/* 主题：跟随系统 / 浅色 / 深色 */

import { $, toast } from './dom.js';

const THEME_KEY = 'cg.theme';
const THEME_LABELS = { auto: '跟随系统', light: '浅色', dark: '深色' };

let themeMode = 'auto';

export function initTheme() {
  const themeBtn = $('#themeBtn');
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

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
}
