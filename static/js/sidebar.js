/* 左侧视图导航：工作区、相簿与当前相簿标题栏 */

import { state, emit, on } from './state.js';
import { $, toast } from './dom.js';
import {
  refreshWorkspaces,
  switchWorkspace,
} from './workspaces.js';
import {
  createNewAlbum,
  deleteAlbumById,
  openAlbum,
  refreshAlbums,
  renameAlbumById,
} from './albums.js';
import { askAlbumName } from './album-ui.js';

const sidebarToggle = $('#sidebarToggle');
const sidebarCloseBtn = $('#sidebarCloseBtn');
const sidebarBackdrop = $('#sidebarBackdrop');
const workspacesEl = $('#sidebarWorkspaces');
const albumsEl = $('#sidebarAlbums');
const newAlbumBtn = $('#newAlbumBtn');
const albumHeader = $('#albumHeader');
const albumHeaderName = $('#albumHeaderName');
const albumHeaderMeta = $('#albumHeaderMeta');
const albumRenameBtn = $('#albumRenameBtn');
const albumDeleteBtn = $('#albumDeleteBtn');

function isMobile() {
  return window.matchMedia('(max-width: 900px)').matches;
}

function setSidebarOpen(open, { persist = true } = {}) {
  document.body.classList.toggle('sidebar-open', open);
  sidebarToggle?.classList.toggle('active', open);
  sidebarToggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
  sidebarBackdrop?.classList.toggle('hidden', !(open && isMobile()));
  if (persist && !isMobile()) {
    try {
      localStorage.setItem('cg.sidebar', open ? '1' : '0');
    } catch { /* 忽略 */ }
  }
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function renderWorkspaceList() {
  if (!workspacesEl) return;
  workspacesEl.innerHTML = '';
  if (!state.workspaces.length) {
    const empty = document.createElement('div');
    empty.className = 'sidebar-empty';
    empty.textContent = '还没有工作区';
    workspacesEl.appendChild(empty);
    return;
  }
  for (const ws of state.workspaces) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sidebar-item';
    btn.title = ws.root;
    if (!state.albumId && ws.id === state.wsId) btn.classList.add('active');
    const icon = document.createElement('span');
    icon.className = 'sidebar-item-icon';
    icon.textContent = '▸';
    const name = document.createElement('span');
    name.className = 'sidebar-item-name';
    name.textContent = ws.name;
    btn.append(icon, name);
    btn.addEventListener('click', async () => {
      if (isMobile()) setSidebarOpen(false, { persist: false });
      await switchWorkspace(ws.id);
    });
    workspacesEl.appendChild(btn);
  }
}

function renderAlbumList() {
  if (!albumsEl) return;
  albumsEl.innerHTML = '';
  if (!state.albums.length) {
    const empty = document.createElement('div');
    empty.className = 'sidebar-empty';
    empty.textContent = '还没有相簿';
    albumsEl.appendChild(empty);
    return;
  }
  for (const album of state.albums) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sidebar-item';
    if (album.id === state.albumId) btn.classList.add('active');
    const icon = document.createElement('span');
    icon.className = 'sidebar-item-icon';
    icon.textContent = '▧';
    const name = document.createElement('span');
    name.className = 'sidebar-item-name';
    name.textContent = album.name;
    const count = document.createElement('span');
    count.className = 'sidebar-item-count';
    count.textContent = String(album.count ?? 0);
    btn.append(icon, name, count);
    btn.addEventListener('click', async () => {
      if (isMobile()) setSidebarOpen(false, { persist: false });
      await openAlbum(album.id);
    });
    albumsEl.appendChild(btn);
  }
}

function renderAlbumHeader() {
  if (!albumHeader) return;
  const active = !!state.albumId;
  albumHeader.classList.toggle('hidden', !active);
  if (!active) return;
  const album = state.albums.find((item) => item.id === state.albumId);
  if (albumHeaderName) {
    albumHeaderName.textContent = state.albumName || album?.name || '相簿';
  }
  if (albumHeaderMeta) {
    const missing = Number(state.albumMissing) || 0;
    albumHeaderMeta.textContent = `${state.images.length} 张${missing ? ` · ${missing} 张不可用` : ''}`;
  }
}

function renderAll() {
  renderWorkspaceList();
  renderAlbumList();
  renderAlbumHeader();
}

async function createAlbumFlow() {
  const name = await askAlbumName({ title: '新建相簿' });
  if (!name) return;
  try {
    const album = await createNewAlbum(name);
    await openAlbum(album.id);
    if (isMobile()) setSidebarOpen(false, { persist: false });
    toast(`已创建相簿：${album.name}`);
  } catch (err) {
    toast(err.message);
  }
}

async function renameAlbumFlow() {
  if (!state.albumId) return;
  const album = state.albums.find((item) => item.id === state.albumId);
  const name = await askAlbumName({
    title: '重命名相簿',
    value: album?.name || state.albumName || '',
  });
  if (!name) return;
  try {
    await renameAlbumById(state.albumId, name);
    toast('相簿已重命名');
  } catch (err) {
    toast(err.message);
  }
}

async function deleteAlbumFlow() {
  if (!state.albumId) return;
  const album = state.albums.find((item) => item.id === state.albumId);
  const name = album?.name || state.albumName || '这个相簿';
  if (!window.confirm(`删除相簿「${name}」？\n只会删除相簿，不会删除原图、收藏、评分和标签。`)) return;
  try {
    await deleteAlbumById(state.albumId);
    toast('相簿已删除');
  } catch (err) {
    toast(err.message);
  }
}

export function initSidebar() {
  const stored = (() => {
    try { return localStorage.getItem('cg.sidebar'); } catch { return null; }
  })();
  const initiallyOpen = isMobile() ? false : stored !== '0';
  setSidebarOpen(initiallyOpen, { persist: false });

  sidebarToggle?.addEventListener('click', () => {
    const open = !document.body.classList.contains('sidebar-open');
    if (open) {
      emit('filters:close');
      refreshWorkspaces();
      refreshAlbums();
    }
    setSidebarOpen(open);
  });
  sidebarCloseBtn?.addEventListener('click', () => setSidebarOpen(false));
  sidebarBackdrop?.addEventListener('click', () => setSidebarOpen(false, { persist: false }));
  newAlbumBtn?.addEventListener('click', createAlbumFlow);
  albumRenameBtn?.addEventListener('click', renameAlbumFlow);
  albumDeleteBtn?.addEventListener('click', deleteAlbumFlow);

  window.addEventListener('resize', () => {
    const open = document.body.classList.contains('sidebar-open');
    sidebarBackdrop?.classList.toggle('hidden', !(open && isMobile()));
  });

  on('workspaces:updated', renderWorkspaceList);
  on('albums:updated', () => {
    renderAlbumList();
    renderAlbumHeader();
  });
  on('view:changed', renderAll);
  on('images:updated', renderAlbumHeader);

  renderAll();
}
