/* 工作区：注册表、顶栏切换与当前客户端选中的工作区 */

import { state, emit, on, savePref } from './state.js';
import { fetchWorkspaces } from './api.js';
import { syncURL } from './url.js';
import { loadImages, showBannerError } from './data.js';
import { applyStorageStatus } from './storage.js';

const LIST_REFRESH_MIN_INTERVAL = 5000;

let initialized = false;
let refreshPromise = null;
let lastListRefresh = 0;
let workspaceQueue = Promise.resolve();

function enqueueWorkspaceOp(task) {
  const run = workspaceQueue.then(task, task);
  workspaceQueue = run.catch(() => {});
  return run;
}

/** 工作区的增删改必须和后台列表刷新串行，避免旧响应覆盖新结果。 */
export function runWorkspaceMutation(task) {
  return enqueueWorkspaceOp(task);
}

function setWorkspaceList(workspaces, fallbackActive, isLocal) {
  const prev = state.wsId;
  state.workspaces = workspaces;
  state.isLocal = isLocal === true;
  let next = prev;
  if (!next || !workspaces.some((w) => w.id === next)) {
    next = workspaces.some((w) => w.id === fallbackActive)
      ? fallbackActive
      : (workspaces[0]?.id || '');
  }
  state.wsId = next;
  if (next) savePref('cg.ws', next);
  return next !== prev;
}

function notifyWorkspaceChange() {
  // 各模块自己监听 view:changed 清理各自的临时状态
  emit('view:changed');
  syncURL();
}

export async function switchWorkspace(id) {
  if (!id || !state.workspaces.some((w) => w.id === id)) return;
  if (id === state.wsId && !state.albumId) return;
  state.wsId = id;
  state.albumId = '';
  savePref('cg.ws', id);
  notifyWorkspaceChange();
  await loadImages();
}

export async function applyWorkspacePayload(data, { reloadOnChange = true } = {}) {
  if (data.storage) applyStorageStatus(data.storage);
  const workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
  const beforeNames = new Map(state.workspaces.map((item) => [item.id, item.name]));
  const beforeList = JSON.stringify(state.workspaces.map((item) => [item.id, item.name]));
  const changed = setWorkspaceList(workspaces, data.active || '', data.is_local);
  emit('workspaces:updated');
  if (reloadOnChange) {
    const listChanged = beforeList !== JSON.stringify(
      state.workspaces.map((item) => [item.id, item.name]),
    );
    const activeNameChanged = !!state.wsId && state.workspaces.some(
      (item) => item.id === state.wsId && item.name !== beforeNames.get(item.id),
    );
    if (changed) {
      notifyWorkspaceChange();
      await loadImages();
    } else if ((state.albumId && listChanged) || activeNameChanged) {
      // 相簿条目或当前图片上的工作区名称可能已变化，重新拉取当前视图
      await loadImages();
    }
  }
  return changed;
}

export function refreshWorkspaces({ force = false } = {}) {
  if (refreshPromise) return refreshPromise;
  if (!force && Date.now() - lastListRefresh < LIST_REFRESH_MIN_INTERVAL) return Promise.resolve(false);
  refreshPromise = enqueueWorkspaceOp(async () => {
    try {
      const data = await fetchWorkspaces();
      lastListRefresh = Date.now();
      await applyWorkspacePayload(data);
      return true;
    } catch {
      if (force) showBannerError('刷新工作区列表失败，请确认本地服务正在运行。');
      return false;
    }
  }).finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

export async function initWorkspaces() {
  if (initialized) return;
  initialized = true;

  try {
    const data = await fetchWorkspaces();
    lastListRefresh = Date.now();
    setWorkspaceList(
      Array.isArray(data.workspaces) ? data.workspaces : [],
      data.active || '',
      data.is_local,
    );
    if (data.storage) applyStorageStatus(data.storage);
    emit('workspaces:updated');
  } catch {
    /* 服务不可达时由 loadImages 统一提示 */
  }
  on('workspace:missing', () => {
    refreshWorkspaces({ force: true });
  });
  window.addEventListener('focus', () => {
    refreshWorkspaces();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshWorkspaces();
  });
}
