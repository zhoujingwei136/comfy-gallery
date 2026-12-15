/* 地址栏状态：刷新、分享链接时恢复当前视图 */

import { state, DEFAULT_TILE_SIZE } from './state.js';
import { normalizeAssetRef } from './assets.js';

export function readURLState() {
  const params = new URLSearchParams(location.search);
  if (params.has('album')) state.albumId = params.get('album') || '';
  if (params.has('ws')) state.wsId = params.get('ws') || '';
  if (params.has('q')) state.q = params.get('q') || '';
  state.inPrompt = params.get('p') === '1';
  if (params.has('model')) state.model = params.get('model') || '';
  if (params.has('sampler')) state.sampler = params.get('sampler') || '';
  if (params.has('orient')) state.orient = params.get('orient') || '';
  if (params.has('date')) state.date = params.get('date') || 'all';
  if (state.date === 'custom') {
    state.dateFrom = params.get('from') || '';
    state.dateTo = params.get('to') || '';
  }
  if (params.has('sort')) {
    const sort = params.get('sort');
    if (['name', 'mtime', 'size', 'pixels', 'rating'].includes(sort)) state.sort = sort;
  }
  if (params.has('order')) {
    state.order = params.get('order') === 'asc' ? 'asc' : 'desc';
  }
  if (params.has('random')) state.random = params.get('random') === '1';
  if (params.has('size')) {
    const size = parseInt(params.get('size'), 10);
    if (Number.isFinite(size)) state.tileSize = Math.min(420, Math.max(120, size));
  }
  if (params.has('cluster')) state.clusterName = normalizeAssetRef(params.get('cluster') || '');
  state.clusterMode = params.get('cmode') === 'similar' ? 'similar' : 'same';
  state.favoriteOnly = params.get('fav') === '1';
  if (['1', '2', '3', '4', 'unrated'].includes(params.get('rating') || '')) {
    state.rating = params.get('rating');
  }
  if (params.has('tag')) state.tag = params.get('tag') || '';
  if (params.has('image')) state.pendingImage = normalizeAssetRef(params.get('image') || '');
}

export function syncURL() {
  const params = new URLSearchParams();
  if (state.albumId) params.set('album', state.albumId);
  else if (state.workspaces.length > 1 && state.wsId) params.set('ws', state.wsId);
  if (state.q) params.set('q', state.q);
  if (state.inPrompt) params.set('p', '1');
  if (state.model) params.set('model', state.model);
  if (state.sampler) params.set('sampler', state.sampler);
  if (state.orient) params.set('orient', state.orient);
  if (state.date && state.date !== 'all') params.set('date', state.date);
  if (state.date === 'custom') {
    if (state.dateFrom) params.set('from', state.dateFrom);
    if (state.dateTo) params.set('to', state.dateTo);
  }
  if (state.sort !== 'mtime') params.set('sort', state.sort);
  if (state.order !== 'desc') params.set('order', state.order);
  if (state.random) params.set('random', '1');
  if (state.tileSize !== DEFAULT_TILE_SIZE) params.set('size', String(state.tileSize));
  if (state.clusterName) {
    params.set('cluster', state.clusterName);
    if (state.clusterMode === 'similar') params.set('cmode', 'similar');
  }
  if (state.favoriteOnly) params.set('fav', '1');
  if (state.rating) params.set('rating', state.rating);
  if (state.tag) params.set('tag', state.tag);
  if (state.openImageName) params.set('image', state.openImageName);
  const qs = params.toString();
  try {
    history.replaceState(null, '', qs ? `${location.pathname}?${qs}` : location.pathname);
  } catch { /* 忽略 */ }
}
