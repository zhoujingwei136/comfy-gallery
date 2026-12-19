/* 只读保护状态：顶部常驻提示与重新加载结果文案 */

import { $, esc } from './dom.js';
import { emit } from './state.js';

const STORAGE_ORDER = ['config', 'annotations', 'albums'];
const STORAGE_FILES = {
  config: 'config.json',
  annotations: 'annotations.json',
  albums: 'albums.json',
};

const storageState = {
  config: { read_only: false, backup: null },
  annotations: { read_only: false, backup: null },
  albums: { read_only: false, backup: null },
};
let renderedHtml = null;

function normalizeEntry(raw, previous) {
  const fallback = previous || { read_only: false, backup: null };
  if (!raw || typeof raw !== 'object') return fallback;
  const backupValue = raw.backup !== undefined ? raw.backup : raw.backup_path;
  return {
    read_only: raw.read_only === true,
    backup: backupValue === undefined ? fallback.backup : (backupValue || null),
  };
}

function renderStorageBanner() {
  const bannerEl = $('#storageBanner');
  if (!bannerEl) return;
  const active = STORAGE_ORDER.filter((key) => storageState[key].read_only);
  if (!active.length) {
    bannerEl.classList.add('hidden');
    if (renderedHtml !== '') {
      bannerEl.innerHTML = '';
      renderedHtml = '';
    }
    return;
  }
  const lines = active.map((key) => {
    const file = STORAGE_FILES[key];
    const entry = storageState[key];
    const backup = entry.backup
      ? `，备份在 <code>${esc(entry.backup)}</code>`
      : '（未能创建备份）';
    const hint = key === 'config'
      ? '请修复文件内容后重启服务'
      : '请修复文件内容后在本机设置中点击“重新加载”';
    return `<div><strong>${esc(file)}</strong> 已进入只读保护${backup}；${hint}。</div>`;
  }).join('');
  const needsSettings = active.some((key) => key !== 'config');
  const html = `<div class="banner-lines">${lines}</div>${needsSettings
    ? '<button class="ghost-btn" id="storageBannerSettings" type="button">打开设置</button>'
    : ''}`;
  if (renderedHtml === html) return;
  renderedHtml = html;
  bannerEl.innerHTML = html;
  bannerEl.classList.remove('hidden');
  if (needsSettings) {
    const settingsBtn = $('#storageBannerSettings');
    if (settingsBtn) settingsBtn.addEventListener('click', () => emit('settings:open'));
  }
}

/** 应用 /api/workspaces、/api/status、重新加载接口返回的 storage 状态。 */
export function applyStorageStatus(storage) {
  if (!storage || typeof storage !== 'object') return;
  for (const key of STORAGE_ORDER) {
    if (!(key in storage)) continue;
    storageState[key] = normalizeEntry(storage[key], storageState[key]);
  }
  renderStorageBanner();
}

/** 重新加载后仍为只读时，返回失败提示而不是“已重新加载”。 */
export function reloadOutcome(label, data, successMessage) {
  if (data && data.read_only === true) {
    const backup = data.backup_path || data.backup;
    const backupNote = backup ? `，备份在 ${backup}` : '';
    return {
      ok: false,
      message: `${label}仍无法读取${backupNote}；请检查修复后的文件内容后重试`,
    };
  }
  return { ok: true, message: successMessage };
}
