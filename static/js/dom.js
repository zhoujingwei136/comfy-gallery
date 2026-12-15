/* DOM 查询与通用格式化工具 */

import { state } from './state.js';

export const $ = (sel) => document.querySelector(sel);

const toastEl = $('#toast');

export function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function toast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

export async function copyText(text) {
  if (!text) { toast('没有可复制的内容'); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('已复制'); }
    catch { toast('复制失败'); }
    ta.remove();
  }
}

export function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function pad(n) { return String(n).padStart(2, '0'); }

export function fmtDate(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtShortDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtShortDateTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function wsQuery(img) {
  const wsId = (img && img.wsId) || state.wsId;
  return wsId ? `ws=${encodeURIComponent(wsId)}` : '';
}

export function thumbURL(img) {
  const ws = wsQuery(img);
  return `/api/thumb?name=${encodeURIComponent(img.name)}&v=${img.mtime}${ws ? `&${ws}` : ''}`;
}

export function imageURL(img) {
  const ws = wsQuery(img);
  return `/api/image?name=${encodeURIComponent(img.name)}&v=${img.mtime}${ws ? `&${ws}` : ''}`;
}

export function downloadURL(img) {
  const ws = wsQuery(img);
  return `/download/${encodeURIComponent(img.name)}${ws ? `?${ws}` : ''}`;
}

export function aspectOf(img) {
  const w = img.width || 1;
  const h = img.height || 1;
  return w / h;
}

export function dateValue(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
