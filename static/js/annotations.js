/* 收藏、评分与标签：数据持久化与状态同步，界面交给 AnnotationPanel 组件 */

import { state, on, emit } from './state.js';
import { $, toast } from './dom.js';
import { saveAnnotationsBatch } from './api.js';
import { AnnotationPanel } from './components/annotation-panel.js';
import { assetKey } from './assets.js';

const SAVE_DELAY = 100;

let panel = null;
let currentImg = null;
const pendingSaves = new Set();
let saveTimer = 0;
let saveRunning = false;

function normalizeAnnotation(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const favorite = !!raw.favorite;
  let rating = Number(raw.rating) || 0;
  rating = Math.max(0, Math.min(5, Math.round(rating)));
  const tags = [];
  const seen = new Set();
  if (Array.isArray(raw.tags)) {
    for (const item of raw.tags) {
      if (typeof item !== 'string') continue;
      const tag = item.trim().slice(0, 32);
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
      if (tags.length >= 20) break;
    }
  }
  if (!favorite && rating === 0 && !tags.length) return null;
  return { favorite, rating, tags };
}

function snapshot(img) {
  return {
    favorite: !!img.favorite,
    rating: Number(img.rating) || 0,
    tags: Array.isArray(img.tags) ? img.tags.slice() : [],
  };
}

function sameSnapshot(img, reference) {
  return JSON.stringify(snapshot(img)) === JSON.stringify(reference);
}

function setImageAnnotation(img, annotation) {
  const ann = normalizeAnnotation(annotation) || { favorite: false, rating: 0, tags: [] };
  img.favorite = ann.favorite;
  img.rating = ann.rating;
  img.tags = ann.tags.slice();
  img._saved = snapshot(img);
}

export function applyAnnotations(images, map) {
  const notes = map && typeof map === 'object' ? map : null;
  for (const img of images) setImageAnnotation(img, notes ? notes[img.name] : img);
}

function normalizeTag(raw) {
  return String(raw || '').trim().replace(/^#+/, '').trim().slice(0, 32);
}

function notifyChanged(images, { tagsChanged = false } = {}) {
  if (!images.length) return;
  if (currentImg && images.some((img) => assetKey(currentImg) === assetKey(img))) {
    renderForImage(currentImg, { resetInput: false });
  }
  if (tagsChanged) renderTagSuggestions();
  emit('annotations:changed', { img: images[0], images, tagsChanged });
}

function armSaveTimer() {
  if (saveTimer || saveRunning || !pendingSaves.size) return;
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    void flushPendingSaves();
  }, SAVE_DELAY);
}

function scheduleSave(images) {
  let added = false;
  for (const img of images) {
    if (!img) continue;
    pendingSaves.add(img);
    added = true;
  }
  if (added) armSaveTimer();
}

function restoreToSaved(images) {
  const restored = [];
  let tagsChanged = false;
  for (const img of images) {
    if (!img || !img._saved) continue;
    const beforeTags = snapshot(img).tags;
    img.favorite = img._saved.favorite;
    img.rating = img._saved.rating;
    img.tags = img._saved.tags.slice();
    if (JSON.stringify(beforeTags) !== JSON.stringify(img.tags)) tagsChanged = true;
    restored.push(img);
  }
  if (restored.length) {
    notifyChanged(restored, { tagsChanged });
    emit('annotations:batch-reverted', { images: restored });
  }
}

async function flushPendingSaves() {
  if (saveRunning || !pendingSaves.size) return;
  const batch = [...pendingSaves];
  pendingSaves.clear();
  const items = batch.filter((img) => img._saved && !sameSnapshot(img, img._saved));
  if (!items.length) return;

  saveRunning = true;
  const sent = items.map((img) => ({ img, payload: snapshot(img) }));
  try {
    const res = await saveAnnotationsBatch(
      sent.map(({ img, payload }) => ({
        ws: img.wsId,
        name: img.name,
        annotation: payload,
      })),
    );
    const rows = Array.isArray(res?.annotations) ? res.annotations : [];
    if (rows.length !== sent.length) throw new Error('批量保存响应格式错误');

    // 先完整校验响应，再写入本地状态，避免响应异常时只回写了一部分图片
    const normalized = [];
    for (let i = 0; i < sent.length; i += 1) {
      const { img } = sent[i];
      const row = rows[i];
      if (!row || row.ws !== img.wsId || row.name !== img.name) {
        throw new Error('批量保存响应格式错误');
      }
      const ann = normalizeAnnotation(row.annotation)
        || { favorite: false, rating: 0, tags: [] };
      normalized.push({ favorite: ann.favorite, rating: ann.rating, tags: ann.tags.slice() });
    }

    const serverChanged = [];
    let serverTagsChanged = false;
    for (let i = 0; i < sent.length; i += 1) {
      const { img, payload } = sent[i];
      const saved = normalized[i];
      img._saved = { favorite: saved.favorite, rating: saved.rating, tags: saved.tags.slice() };
      if (!sameSnapshot(img, payload)) continue;
      const before = snapshot(img);
      img.favorite = saved.favorite;
      img.rating = saved.rating;
      img.tags = saved.tags.slice();
      const tagsDiffer = JSON.stringify(before.tags) !== JSON.stringify(img.tags);
      if (
        tagsDiffer
        || before.favorite !== img.favorite
        || before.rating !== img.rating
      ) {
        if (tagsDiffer) serverTagsChanged = true;
        serverChanged.push(img);
      }
    }
    if (serverChanged.length) notifyChanged(serverChanged, { tagsChanged: serverTagsChanged });
  } catch (err) {
    const rollback = [...new Set([...items, ...pendingSaves])];
    pendingSaves.clear();
    clearTimeout(saveTimer);
    saveTimer = 0;
    restoreToSaved(rollback);
    if (err && err.status === 409) {
      toast('标注已在别处重新加载，正在刷新');
      emit('images:reload');
    } else {
      toast('收藏/标签保存失败');
    }
  } finally {
    saveRunning = false;
    armSaveTimer();
  }
}

function commitBatch(images, { tagsChanged = false } = {}) {
  if (!images.length) return;
  notifyChanged(images, { tagsChanged });
  scheduleSave(images);
}

function updateLocal(img, patch, { tagsChanged = false } = {}) {
  Object.assign(img, patch);
  commitBatch([img], { tagsChanged });
}

export function setFavoriteBatch(images, favorite) {
  const changed = [];
  for (const img of images) {
    if (!!img.favorite === favorite) continue;
    img.favorite = favorite;
    changed.push(img);
  }
  commitBatch(changed);
  return changed.length;
}

export function setRatingBatch(images, rawRating) {
  const rating = Math.max(0, Math.min(5, Math.round(Number(rawRating) || 0)));
  const changed = [];
  for (const img of images) {
    if ((Number(img.rating) || 0) === rating) continue;
    img.rating = rating;
    changed.push(img);
  }
  commitBatch(changed);
  return changed.length;
}

export function addTagBatch(images, raw) {
  const tag = normalizeTag(raw);
  if (!tag) return 0;
  const changed = [];
  for (const img of images) {
    const tags = Array.isArray(img.tags) ? img.tags : [];
    if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) continue;
    if (tags.length >= 20) continue;
    img.tags = [...tags, tag];
    changed.push(img);
  }
  commitBatch(changed, { tagsChanged: true });
  return changed.length;
}

export function removeTagBatch(images, raw) {
  const tag = normalizeTag(raw);
  if (!tag) return 0;
  const changed = [];
  for (const img of images) {
    const tags = Array.isArray(img.tags) ? img.tags : [];
    const next = tags.filter((t) => t.toLowerCase() !== tag.toLowerCase());
    if (next.length === tags.length) continue;
    img.tags = next;
    changed.push(img);
  }
  commitBatch(changed, { tagsChanged: true });
  return changed.length;
}

function addTag(img, raw) {
  const tag = normalizeTag(raw);
  if (!tag) return false;
  const tags = Array.isArray(img.tags) ? img.tags : [];
  if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
    toast('标签已存在');
    return false;
  }
  if (tags.length >= 20) {
    toast('最多添加 20 个标签');
    return false;
  }
  updateLocal(img, { tags: [...tags, tag] }, { tagsChanged: true });
  return true;
}

function removeTag(img, tag) {
  const tags = Array.isArray(img.tags) ? img.tags : [];
  const next = tags.filter((t) => t !== tag);
  if (next.length === tags.length) return;
  updateLocal(img, { tags: next }, { tagsChanged: true });
}

function rateImage(img, n) {
  if (!img) return;
  const value = Math.max(1, Math.min(5, Math.round(Number(n) || 0)));
  if (!value) return;
  const next = (Number(img.rating) || 0) === value ? 0 : value;
  updateLocal(img, { rating: next });
}

function renderTagSuggestions() {
  const set = new Set();
  for (const img of state.images) {
    for (const tag of img.tags || []) set.add(tag);
  }
  const tags = [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  panel?.setSuggestions(tags);
}

function renderForImage(img, { resetInput = true } = {}) {
  currentImg = img;
  panel?.setImage(img, { resetInput });
}

export function initAnnotations() {
  panel = new AnnotationPanel();
  panel.mount($('#organizeBox'));

  panel.el.addEventListener('toggle-favorite', () => {
    if (!currentImg) return;
    updateLocal(currentImg, { favorite: !currentImg.favorite });
  });

  panel.el.addEventListener('rate', (e) => {
    if (currentImg) rateImage(currentImg, e.detail);
  });

  panel.el.addEventListener('add-tag', (e) => {
    if (currentImg) addTag(currentImg, e.detail);
  });

  panel.el.addEventListener('remove-tag', (e) => {
    if (currentImg) removeTag(currentImg, e.detail);
  });

  on('annotation:toggle-favorite', (img) => {
    if (!img) return;
    updateLocal(img, { favorite: !img.favorite });
  });
  on('annotation:rate', (img, n) => rateImage(img, n));
  on('viewer:focus-tag', () => panel?.focusTagInput());
  on('images:annotate', (images, map) => applyAnnotations(images, map));
  on('viewer:show', (img) => renderForImage(img));
  on('viewer:closed', () => {
    currentImg = null;
    panel?.closeMenu();
  });
  on('images:updated', () => {
    // 图片数据被整体替换后，旧的待保存对象已经失效，避免它们覆盖新数据
    pendingSaves.clear();
    if (!saveRunning) {
      clearTimeout(saveTimer);
      saveTimer = 0;
    }
  });
  on('images:updated', renderTagSuggestions);
  renderTagSuggestions();
}
