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
import { emit, on, state } from './state.js';

function safeInit(name, fn) {
  try {
    return fn();
  } catch (err) {
    console.error(`[comfy-gallery] 初始化失败：${name}`, err);
    toast(`${name}初始化失败`);
    return null;
  }
}

safeInit('地址状态', readURLState);
safeInit('主题', initTheme);
safeInit('下拉框', enhanceAllSelects);

safeInit('数据', initData);
safeInit('瀑布流', initGallery);
safeInit('时间轴', initTimeline);
safeInit('查看器', initViewer);
safeInit('标注', initAnnotations);
safeInit('设置', initSettings);
safeInit('筛选', initFilters);
safeInit('新图检测', initNewImages);
safeInit('对比', initCompare);
safeInit('统计', initStats);
safeInit('回到顶端', initBackToTop);
safeInit('多选', initSelection);
safeInit('侧栏', initSidebar);

const refreshBtn = $('#refreshBtn');
on('workspaces:updated', () => {
  refreshBtn.classList.toggle('hidden', !state.isLocal);
});
refreshBtn.addEventListener('click', async () => {
  if (!state.isLocal) {
    toast('刷新索引仅限本机访问');
    return;
  }
  refreshBtn.classList.add('spinning');
  try {
    if (!state.albumId) await refreshIndex();
    const result = await loadImages({ silent: true, refresh: true });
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
  const results = await Promise.allSettled([initWorkspaces(), initAlbums()]);
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('[comfy-gallery] 工作区或相簿初始化失败', result.reason);
      toast('工作区或相簿初始化失败');
    }
  }
  safeInit('地址栏同步', syncURL);
  try {
    await loadImages();
  } catch (err) {
    console.error('[comfy-gallery] 加载图片失败', err);
    toast('加载图片失败');
  }
})();
