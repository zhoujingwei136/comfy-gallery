/* 工作区：注册表、顶栏切换与当前客户端选中的工作区 */

import { state, emit, on, savePref } from './state.js';
import { $ } from './dom.js';
import { fetchWorkspaces } from './api.js';
import { refreshDropdown } from './dropdown.js';
import { syncURL } from './url.js';
import { loadImages, showBannerError } from './data.js';

const selectEl = $('#workspaceSelect');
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

function renderOptions() {
  if (!selectEl) return;
  selectEl.innerHTML = '';
  for (const ws of state.workspaces) {
    const opt = document.createElement('option');
    opt.value = ws.id;
    opt.textContent = ws.name;
    opt.title = `${ws.name}\n${ws.root}`;
    selectEl.appendChild(opt);
  }
  selectEl.value = state.wsId;
  refreshDropdown(selectEl);
  const ref = selectEl._dd;
  const current = state.workspaces.find((ws) => ws.id === state.wsId);
  if (ref && current) {
    ref.trigger.title = `工作区：${current.name}\n${current.root}`;
    ref.trigger.setAttribute('aria-label', `切换工作区（当前：${current.name}）`);
  }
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
  renderOptions();
  return next !== prev;
}

function notifyWorkspaceChange() {
  // 各模块自己监听 workspace:changed 清理各自的临时状态
  emit('workspace:changed');
  syncURL();
}

export async function switchWorkspace(id) {
  if (!id || id === state.wsId || !state.workspaces.some((w) => w.id === id)) return;
  state.wsId = id;
  savePref('cg.ws', id);
  renderOptions();
  notifyWorkspaceChange();
  await loadImages();
}

export async function applyWorkspacePayload(data, { reloadOnChange = true } = {}) {
  const workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
  const changed = setWorkspaceList(workspaces, data.active || '', data.is_local);
  emit('workspaces:updated');
  if (changed && reloadOnChange) {
    notifyWorkspaceChange();
    await loadImages();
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

  if (selectEl) {
    selectEl.addEventListener('change', () => {
      const value = selectEl.value;
      if (value && value !== state.wsId) switchWorkspace(value);
    });
  }

  try {
    const data = await fetchWorkspaces();
    lastListRefresh = Date.now();
    setWorkspaceList(
      Array.isArray(data.workspaces) ? data.workspaces : [],
      data.active || '',
      data.is_local,
    );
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
  syncURL();
  await loadImages();
}
