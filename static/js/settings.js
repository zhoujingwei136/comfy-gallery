/* 设置弹窗：图片目录、文件夹浏览、缓存管理 */

import { state, emit, on } from './state.js';
import { $, esc, toast, fmtSize } from './dom.js';
import { fetchCacheInfo, cleanCache, browseDir, saveRoot } from './api.js';

const settingsBtn = $('#settingsBtn');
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

let browsePath = '';

async function loadCacheInfo() {
  if (!cacheInfoEl) return;
  try {
    const d = await fetchCacheInfo();
    cacheInfoEl.textContent = `${d.thumb_count} 张 · ${fmtSize(d.thumb_bytes)} · 索引 ${fmtSize(d.index_bytes)} · 上限 ${fmtSize(d.limit_bytes)}`;
  } catch {
    cacheInfoEl.textContent = '读取失败';
  }
}

async function browse(path) {
  dirList.innerHTML = '<div class="dir-empty">读取中…</div>';
  try {
    const data = await browseDir(path);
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
      row.innerHTML = '<span class="folder">↰</span><span class="dir-name">..</span>';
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

async function openSettings() {
  emit('filters:close');
  document.body.classList.add('dialog-open');
  rootInput.value = state.root;
  if (!settingsDialog.open) settingsDialog.showModal();
  brParent.disabled = true;
  browse(state.root || '/');
  if (cacheStatusEl) cacheStatusEl.textContent = '';
  loadCacheInfo();
}

async function saveSettings() {
  const root = rootInput.value.trim();
  if (!root) { toast('请输入目录路径'); return; }
  setSave.disabled = true;
  setSave.textContent = '保存中…';
  try {
    const data = await saveRoot(root);
    settingsDialog.close();
    toast(`已切换目录，共 ${data.count} 张图片`);
    emit('images:reload');
  } catch (err) {
    toast(err.message);
  } finally {
    setSave.disabled = false;
    setSave.textContent = '保存并刷新';
  }
}

export function initSettings() {
  settingsBtn.addEventListener('click', openSettings);

  if (cleanCacheBtn) {
    cleanCacheBtn.addEventListener('click', async () => {
      cleanCacheBtn.disabled = true;
      cleanCacheBtn.textContent = '清理中…';
      try {
        const d = await cleanCache();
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

  on('settings:open', openSettings);
}
