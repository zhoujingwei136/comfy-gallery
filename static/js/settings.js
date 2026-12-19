/* 设置弹窗：工作区管理、缓存管理 */

import { state, emit, on } from './state.js';
import { $, esc, toast, fmtSize } from './dom.js';
import {
  fetchCacheInfo,
  cleanCache,
  addWorkspace,
  renameWorkspace,
  removeWorkspace,
  reloadAnnotations,
} from './api.js';
import {
  applyWorkspacePayload,
  runWorkspaceMutation,
  switchWorkspace,
} from './workspaces.js';
import { reloadAlbumsFromDisk } from './albums.js';
import { applyStorageStatus, reloadOutcome } from './storage.js';

const settingsBtn = $('#settingsBtn');
const settingsDialog = $('#settingsDialog');
const rootInput = $('#rootInput');
const wsNameInput = $('#wsNameInput');
const wsAddBtn = $('#wsAddBtn');
const wsAddSection = $('#wsAddSection');
const wsAddHint = $('#wsAddHint');
const wsReadonlyHint = $('#wsReadonlyHint');
const wsListEl = $('#wsList');
const cacheInfoEl = $('#cacheInfo');
const cacheStatusEl = $('#cacheStatus');
const cleanCacheBtn = $('#cleanCache');
const annotationReloadBox = $('#annotationReloadBox');
const annotationStatusEl = $('#annotationStatus');
const reloadAnnotationsBtn = $('#reloadAnnotations');
const albumReloadBox = $('#albumReloadBox');
const albumStatusEl = $('#albumStatus');
const reloadAlbumsBtn = $('#reloadAlbums');

function currentWorkspace() {
  return state.workspaces.find((ws) => ws.id === state.wsId) || null;
}

async function loadCacheInfo() {
  if (!cacheInfoEl) return;
  try {
    const d = await fetchCacheInfo();
    cacheInfoEl.textContent = `${d.thumb_count} 张 · ${fmtSize(d.thumb_bytes)} · 索引 ${fmtSize(d.index_bytes)} · 上限 ${fmtSize(d.limit_bytes)}`;
  } catch {
    cacheInfoEl.textContent = '读取失败';
  }
}

function syncLocalControls() {
  const local = state.isLocal === true;
  if (wsAddSection) wsAddSection.classList.toggle('hidden', !local);
  if (wsAddHint) wsAddHint.classList.toggle('hidden', !local);
  if (wsReadonlyHint) wsReadonlyHint.classList.toggle('hidden', local);
  if (annotationReloadBox) annotationReloadBox.classList.toggle('hidden', !local);
  if (albumReloadBox) albumReloadBox.classList.toggle('hidden', !local);
  if (cleanCacheBtn) cleanCacheBtn.classList.toggle('hidden', !local);
}

function renderWorkspaceList() {
  if (!wsListEl) return;
  syncLocalControls();
  wsListEl.innerHTML = '';
  if (!state.workspaces.length) {
    const empty = document.createElement('div');
    empty.className = 'ws-empty';
    empty.textContent = '还没有工作区';
    wsListEl.appendChild(empty);
    return;
  }
  const canManage = state.isLocal === true;
  for (const ws of state.workspaces) {
    const current = ws.id === state.wsId;
    const row = document.createElement('div');
    row.className = `ws-row${current ? ' current' : ''}`;
    row.dataset.id = ws.id;
    const nameHtml = canManage
      ? `<input class="ws-name" type="text" maxlength="60" spellcheck="false" autocomplete="off"
          value="${esc(ws.name)}" aria-label="工作区名称" title="修改名称后按回车或离开输入框保存">`
      : `<span class="ws-name-text" title="${esc(ws.name)}">${esc(ws.name)}</span>`;
    const removeHtml = canManage
      ? '<button type="button" class="ghost-btn ws-remove">删除</button>'
      : '';
    row.innerHTML = `
      <span class="ws-badge">${current ? '当前' : ''}</span>
      ${nameHtml}
      <span class="ws-path" title="${esc(ws.root)}">${esc(ws.root)}</span>
      ${removeHtml}`;
    if (canManage) {
      const input = row.querySelector('.ws-name');
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          input.blur();
        }
      });
      input.addEventListener('change', async () => {
        const name = input.value.trim();
        if (!name) {
          input.value = ws.name;
          toast('名称不能为空');
          return;
        }
        if (name === ws.name) return;
        input.disabled = true;
        try {
          const data = await runWorkspaceMutation(async () => {
            const res = await renameWorkspace(ws.id, name);
            // 保留默认重载：当前相簿或工作区里的 wsName、缩略图覆盖层需要同步刷新
            await applyWorkspacePayload(res);
            return res;
          });
          renderWorkspaceList();
          toast(`已重命名为：${data.workspace.name}`);
        } catch (err) {
          input.value = ws.name;
          toast(err.message);
        } finally {
          input.disabled = false;
        }
      });
      row.querySelector('.ws-remove').addEventListener('click', () => removeWorkspaceEntry(ws));
    }
    wsListEl.appendChild(row);
  }
}

async function removeWorkspaceEntry(ws) {
  if (!state.isLocal) return;
  if (!window.confirm(`删除工作区「${ws.name}」？\n只移除工作区，不会删除原图、收藏、评分和标签。`)) return;
  try {
    const data = await runWorkspaceMutation(async () => {
      const res = await removeWorkspace(ws.id);
      await applyWorkspacePayload(res);
      return res;
    });
    renderWorkspaceList();
    const name = currentWorkspace()?.name || '';
    toast(`已删除工作区：${ws.name}${name ? `，当前为「${name}」` : ''}`);
  } catch (err) {
    toast(err.message);
  }
}

async function addNewWorkspace() {
  if (!state.isLocal) return;
  const root = rootInput.value.trim();
  if (!root) {
    toast('请选择或输入图片目录');
    rootInput.focus();
    return;
  }
  wsAddBtn.disabled = true;
  wsAddBtn.textContent = '添加中…';
  try {
    const data = await runWorkspaceMutation(async () => {
      const res = await addWorkspace(root, wsNameInput.value.trim());
      await applyWorkspacePayload(res);
      return res;
    });
    renderWorkspaceList();
    rootInput.value = '';
    wsNameInput.value = '';
    settingsDialog.close();
    await switchWorkspace(data.workspace.id);
    toast(`已添加并切换到：${data.workspace.name}`);
  } catch (err) {
    toast(err.message);
  } finally {
    wsAddBtn.disabled = false;
    wsAddBtn.textContent = '添加并切换';
  }
}

function openSettings() {
  emit('filters:close');
  document.body.classList.add('dialog-open');
  rootInput.value = '';
  wsNameInput.value = '';
  renderWorkspaceList();
  if (!settingsDialog.open) settingsDialog.showModal();
  if (cacheStatusEl) cacheStatusEl.textContent = '';
  if (annotationStatusEl) annotationStatusEl.textContent = '';
  if (albumStatusEl) albumStatusEl.textContent = '';
  loadCacheInfo();
}

export function initSettings() {
  settingsBtn.addEventListener('click', openSettings);
  $('#setClose')?.addEventListener('click', () => settingsDialog.close());
  $('#setCloseBottom')?.addEventListener('click', () => settingsDialog.close());
  settingsDialog.querySelector('form')?.addEventListener('submit', (event) => {
    // 输入框里的回车用于输入法确认或提交表单，不应关闭设置弹窗
    event.preventDefault();
  });

  if (cleanCacheBtn) {
    cleanCacheBtn.addEventListener('click', async () => {
      if (!state.isLocal) {
        toast('清理缓存仅限本机访问');
        return;
      }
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

  wsAddBtn.addEventListener('click', addNewWorkspace);
  if (reloadAnnotationsBtn) {
    reloadAnnotationsBtn.addEventListener('click', async () => {
      if (!state.isLocal) return;
      if (!window.confirm('重新加载标注会放弃尚未写入磁盘的改动，继续？')) return;
      reloadAnnotationsBtn.disabled = true;
      reloadAnnotationsBtn.textContent = '加载中…';
      try {
        const data = await reloadAnnotations();
        state.annotationsEpoch = Number.isInteger(data.epoch) ? data.epoch : state.annotationsEpoch;
        if (data.storage) applyStorageStatus(data.storage);
        emit('images:reload');
        const outcome = reloadOutcome('标注文件', data, `已重新加载，共 ${data.count} 条标注`);
        if (annotationStatusEl) annotationStatusEl.textContent = outcome.message;
        toast(outcome.ok ? `已重新加载标注（${data.count} 条）` : '标注文件仍无法读取');
      } catch (err) {
        toast(err.message);
      } finally {
        reloadAnnotationsBtn.disabled = false;
        reloadAnnotationsBtn.textContent = '重新加载标注';
      }
    });
  }
  if (reloadAlbumsBtn) {
    reloadAlbumsBtn.addEventListener('click', async () => {
      if (!state.isLocal) return;
      if (!window.confirm('重新加载会用 albums.json 的内容覆盖当前相簿列表，继续？')) return;
      reloadAlbumsBtn.disabled = true;
      reloadAlbumsBtn.textContent = '加载中…';
      try {
        const data = await reloadAlbumsFromDisk();
        if (data.storage) applyStorageStatus(data.storage);
        const count = Array.isArray(data.albums) ? data.albums.length : state.albums.length;
        const outcome = reloadOutcome('相簿文件', data, `已重新加载，共 ${count} 个相簿`);
        if (albumStatusEl) albumStatusEl.textContent = outcome.message;
        toast(outcome.ok ? `已重新加载相簿（${count} 个）` : '相簿文件仍无法读取');
      } catch (err) {
        toast(err.message);
      } finally {
        reloadAlbumsBtn.disabled = false;
        reloadAlbumsBtn.textContent = '重新加载相簿';
      }
    });
  }
  wsNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      addNewWorkspace();
    }
  });
  rootInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      addNewWorkspace();
    }
  });

  settingsDialog.addEventListener('close', () => {
    document.body.classList.remove('dialog-open');
  });

  on('settings:open', openSettings);
  on('view:changed', () => {
    if (settingsDialog.open) renderWorkspaceList();
  });
  on('workspaces:updated', () => {
    if (settingsDialog.open) renderWorkspaceList();
  });
}
