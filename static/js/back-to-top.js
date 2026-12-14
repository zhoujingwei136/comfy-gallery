/* 首页回到顶端按钮：滚动超过一屏后出现 */

import { $ } from './dom.js';

const SHOW_AFTER = 480;

export function initBackToTop() {
  const btn = $('#backToTop');
  if (!btn) return;
  let rafId = 0;

  function update() {
    rafId = 0;
    btn.classList.toggle('hidden', window.scrollY < SHOW_AFTER);
  }

  window.addEventListener('scroll', () => {
    if (rafId) return;
    rafId = requestAnimationFrame(update);
  }, { passive: true });

  btn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  update();
}
