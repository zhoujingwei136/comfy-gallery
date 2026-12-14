/* 应用入口：只负责初始化顺序与模块装配 */

import { $, toast } from './dom.js';
import { readURLState } from './url.js';
import { enhanceAllSelects } from './dropdown.js';
import { initTheme } from './theme.js';
import { initFilters } from './filters.js';
import { initGallery } from './gallery.js';
import { initViewer } from './viewer.js';
import { initSettings } from './settings.js';
import { initNewImages } from './new-images.js';
import { initAnnotations } from './annotations.js';
import { initCompare } from './compare.js';
import { initTimeline } from './timeline.js';
import { initStats } from './stats.js';
import { initBackToTop } from './back-to-top.js';
import { initData, loadImages } from './data.js';
import { refreshIndex } from './api.js';

readURLState();
initTheme();
enhanceAllSelects();

initData();
initGallery();
initTimeline();
initViewer();
initAnnotations();
initSettings();
initFilters();
initNewImages();
initCompare();
initStats();
initBackToTop();

const refreshBtn = $('#refreshBtn');
refreshBtn.addEventListener('click', async () => {
  refreshBtn.classList.add('spinning');
  try {
    await refreshIndex();
    await loadImages({ silent: true });
    toast('已刷新');
  } catch {
    toast('刷新失败');
  } finally {
    setTimeout(() => refreshBtn.classList.remove('spinning'), 400);
  }
});

loadImages();
