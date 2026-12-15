/* 全局状态、常量与轻量事件总线 */

export const GAP = 14;
export const MAX_COLS = 10;
export const DEFAULT_TILE_SIZE = 252;
export const MIN_TILE_SIZE = 120;
export const MAX_TILE_SIZE = 420;

const storedSize = parseInt(localStorage.getItem('cg.tileSize'), 10);

export const state = {
  wsId: localStorage.getItem('cg.ws') || '',
  workspaces: [],
  isLocal: false,
  albumId: '',
  albums: [],
  albumName: '',
  albumMissing: 0,
  annotationsEpoch: null,
  root: '',
  images: [],
  view: [],
  sort: localStorage.getItem('cg.sort') || 'mtime',
  order: localStorage.getItem('cg.order') || 'desc',
  dirMtime: '',
  q: '',
  inPrompt: false,
  model: '',
  sampler: '',
  orient: '',
  date: 'all',
  dateFrom: '',
  dateTo: '',
  tileSize: Number.isFinite(storedSize) ? Math.min(MAX_TILE_SIZE, Math.max(MIN_TILE_SIZE, storedSize)) : DEFAULT_TILE_SIZE,
  random: localStorage.getItem('cg.random') === '1',
  randomSeed: Number(localStorage.getItem('cg.randomSeed')) || Date.now(),
  clusterName: '',
  clusterMode: 'same',
  favoriteOnly: false,
  rating: '',
  tag: '',
  pendingImage: '',
  openImageName: '',
};

export function promptKey(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function savePref(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* 忽略 */ }
}

/* 模块之间只通过事件通信，避免互相直接引用形成循环依赖 */
const listeners = new Map();

export function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => listeners.get(event)?.delete(handler);
}

export function emit(event, ...args) {
  const set = listeners.get(event);
  if (!set) return;
  for (const handler of [...set]) handler(...args);
}
