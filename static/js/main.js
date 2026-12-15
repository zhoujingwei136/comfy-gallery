/* 应用入口：只负责初始化顺序与模块装配 */

import { $, toast } from './dom.js';
import { readURLState, syncURL } from './url.js';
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
import { initWorkspaces } from './workspaces.js';
import { initAlbums } from './albums.js';
import { initSidebar } from './sidebar.js';
import { initSelection } from './selection.js';
import { initData, loadImages } from './data.js';
import { refreshIndex } from './api.js';
import { emit, state } from './state.js';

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
initSelection();
initSidebar();

const refreshBtn = $('#refreshBtn');
refreshBtn.addEventListener('click', async () => {
  refreshBtn.classList.add('spinning');
  try {
    if (!state.albumId) await refreshIndex();
    const result = await loadImages({ silent: true });
    if (!result) return;
    if (result.ok) {
      toast('已刷新');
    } else if (result.missing) {
      toast(result.kind === 'album' ? '当前相簿已不存在' : '当前工作区不可用');
    } else if (!result.stale) {
      toast('刷新失败');
    }
  } catch (err) {
    if (err.status === 404) emit('workspace:missing');
    else toast('刷新失败');
  } finally {
    setTimeout(() => refreshBtn.classList.remove('spinning'), 400);
  }
});

(async () => {
  await Promise.all([initWorkspaces(), initAlbums()]);
  syncURL();
  await loadImages();
})();
