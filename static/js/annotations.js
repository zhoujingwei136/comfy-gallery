/* 收藏、评分与标签：数据持久化与状态同步，界面交给 AnnotationPanel 组件 */

import { state, on, emit } from './state.js';
import { $, toast } from './dom.js';
import { saveAnnotation } from './api.js';
import { AnnotationPanel } from './components/annotation-panel.js';

let panel = null;
let currentImg = null;
const saveChains = new Map();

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

function setImageAnnotation(img, annotation) {
  const ann = normalizeAnnotation(annotation) || { favorite: false, rating: 0, tags: [] };
  img.favorite = ann.favorite;
  img.rating = ann.rating;
  img.tags = ann.tags.slice();
  img._saved = snapshot(img);
}

export function applyAnnotations(images, map) {
  const notes = map && typeof map === 'object' ? map : {};
  for (const img of images) setImageAnnotation(img, notes[img.name]);
}

function normalizeTag(raw) {
  return String(raw || '').trim().replace(/^#+/, '').trim().slice(0, 32);
}

function queueSave(img) {
  if (saveChains.has(img.name)) return saveChains.get(img.name);
  const run = (async () => {
    try {
      while (true) {
        const payload = snapshot(img);
        if (img._saved && JSON.stringify(img._saved) === JSON.stringify(payload)) break;
        const res = await saveAnnotation(img.name, payload);
        const ann = normalizeAnnotation(res.annotation) || { favorite: false, rating: 0, tags: [] };
        img._saved = { favorite: ann.favorite, rating: ann.rating, tags: ann.tags.slice() };
        // 本地状态在请求期间没有继续变化时，采用服务端规范化后的结果
        if (JSON.stringify(snapshot(img)) === JSON.stringify(payload)) {
          img.favorite = img._saved.favorite;
          img.rating = img._saved.rating;
          img.tags = img._saved.tags.slice();
        }
      }
    } catch (err) {
      if (img._saved) {
        const beforeTags = snapshot(img).tags;
        img.favorite = img._saved.favorite;
        img.rating = img._saved.rating;
        img.tags = img._saved.tags.slice();
        const tagsChanged = JSON.stringify(beforeTags) !== JSON.stringify(img.tags);
        if (currentImg && currentImg.name === img.name) renderForImage(img, { resetInput: false });
        if (tagsChanged) {
          renderTagSuggestions();
          emit('annotations:changed', { img, tagsChanged: true });
        } else {
          emit('annotations:changed', { img, tagsChanged: false });
        }
      }
      if (err && err.status === 409) {
        toast('标注已在别处重新加载，正在刷新');
        emit('images:reload');
      } else {
        toast('收藏/标签保存失败');
      }
    } finally {
      saveChains.delete(img.name);
    }
  })();
  saveChains.set(img.name, run);
  return run;
}

function updateLocal(img, patch, { tagsChanged = false } = {}) {
  Object.assign(img, patch);
  if (currentImg && currentImg.name === img.name) renderForImage(img, { resetInput: false });
  if (tagsChanged) renderTagSuggestions();
  emit('annotations:changed', { img, tagsChanged });
  queueSave(img);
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
  on('images:updated', renderTagSuggestions);
  renderTagSuggestions();
}
