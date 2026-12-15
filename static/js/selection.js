/* 多选模式：选择状态、批量操作与批量弹窗 */

import { state, emit, on } from './state.js';
import { $, toast } from './dom.js';
import { assetKey } from './assets.js';
import {
  setFavoriteBatch,
  setRatingBatch,
  addTagBatch,
  removeTagBatch,
} from './annotations.js';
import {
  addImagesToAlbum,
  createNewAlbum,
  removeImagesFromAlbum,
} from './albums.js';
import { askAlbumName, askAlbumPicker } from './album-ui.js';

const multiSelectBtn = $('#multiSelectBtn');
const selectionBar = $('#selectionBar');
const selectionCount = $('#selectionCount');
const selFavorite = $('#selFavorite');
const selUnfavorite = $('#selUnfavorite');
const selRating = $('#selRating');
const selTag = $('#selTag');
const selAlbum = $('#selAlbum');
const selRemoveAlbum = $('#selRemoveAlbum');
const selCompare = $('#selCompare');
const selSelectAll = $('#selSelectAll');
const selClear = $('#selClear');
const selDone = $('#selDone');

const ratingDialog = $('#selectionRatingDialog');
const ratingButtons = [...document.querySelectorAll('.batch-rating-btn')];
const tagDialog = $('#selectionTagDialog');
const batchTagInput = $('#batchTagInput');
const batchTagSuggest = $('#batchTagSuggest');
const batchTagChips = $('#batchTagChips');
const batchTagAddBtn = $('#batchTagAddBtn');
const batchTagCloseBtn = $('#batchTagCloseBtn');
const batchTagDoneBtn = $('#batchTagDoneBtn');

const keys = new Set();
let active = false;
let batchTagComposing = false;
let tagSuggestItems = [];
let tagSuggestTags = [];
let tagSuggestActive = -1;

function prune() {
  const available = new Set(state.images.map(assetKey));
  for (const key of [...keys]) {
    if (!available.has(key)) keys.delete(key);
  }
}

export function getSelectedImages() {
  prune();
  return state.images.filter((img) => keys.has(assetKey(img)));
}

function updateUI() {
  prune();
  const images = getSelectedImages();
  const count = images.length;
  selectionBar?.classList.toggle('hidden', !active);
  multiSelectBtn?.classList.toggle('active', active);
  if (multiSelectBtn) multiSelectBtn.textContent = active ? '退出多选' : '多选';
  if (selectionCount) selectionCount.textContent = `已选 ${count} 张`;

  const allSelected = state.view.length > 0
    && state.view.every((img) => keys.has(assetKey(img)));
  if (selSelectAll) {
    selSelectAll.disabled = !state.view.length;
    selSelectAll.textContent = allSelected ? '取消全选' : '全选当前结果';
  }
  selRemoveAlbum?.classList.toggle('hidden', !state.albumId);
  selCompare?.classList.toggle('hidden', count !== 2);

  for (const el of [selFavorite, selUnfavorite, selRating, selTag, selAlbum]) {
    if (el) el.disabled = count === 0;
  }
  if (selRemoveAlbum) selRemoveAlbum.disabled = count === 0;
  if (selCompare) selCompare.disabled = count !== 2;
}

export function isSelectionActive() {
  return active;
}

export function isSelected(img) {
  return keys.has(assetKey(img));
}

export function enterSelection() {
  emit('compare:cancel');
  emit('filters:close');
  active = true;
  keys.clear();
  document.body.classList.add('selection-mode');
  emit('selection:changed');
}

export function exitSelection() {
  if (!active && !keys.size) return;
  active = false;
  keys.clear();
  document.body.classList.remove('selection-mode');
  emit('selection:changed');
}

export function toggleSelection(img) {
  if (!active || !img) return;
  const key = assetKey(img);
  if (keys.has(key)) keys.delete(key);
  else keys.add(key);
  emit('selection:changed');
}

export function clearSelection() {
  if (!keys.size) return;
  keys.clear();
  emit('selection:changed');
}

export function selectAllVisible() {
  if (!active || !state.view.length) return;
  const visibleKeys = state.view.map(assetKey);
  const allSelected = visibleKeys.every((key) => keys.has(key));
  if (allSelected) {
    for (const key of visibleKeys) keys.delete(key);
  } else {
    for (const key of visibleKeys) keys.add(key);
  }
  emit('selection:changed');
}

function requireSelected() {
  const images = getSelectedImages();
  if (!images.length) {
    toast('请选择图片');
    return [];
  }
  return images;
}

function favoriteSelected(favorite) {
  const images = requireSelected();
  if (!images.length) return;
  const changed = setFavoriteBatch(images, favorite);
  if (favorite) {
    toast(changed ? `已收藏 ${changed} 张` : '选中的图片都已收藏');
  } else {
    toast(changed ? `已取消收藏 ${changed} 张` : '选中的图片都未收藏');
  }
}

function openRatingDialog() {
  if (!requireSelected().length) return;
  if (ratingDialog && !ratingDialog.open) ratingDialog.showModal();
}

function openTagDialog() {
  if (!requireSelected().length) return;
  if (batchTagInput) batchTagInput.value = '';
  closeTagSuggest();
  renderBatchTagChips();
  if (tagDialog && !tagDialog.open) tagDialog.showModal();
}

function closeTagSuggest() {
  batchTagSuggest?.classList.add('hidden');
  if (batchTagSuggest) batchTagSuggest.innerHTML = '';
  batchTagInput?.setAttribute('aria-expanded', 'false');
  tagSuggestItems = [];
  tagSuggestTags = [];
  tagSuggestActive = -1;
}

function selectedTagStats() {
  const selected = getSelectedImages();
  const stats = new Map();
  for (const img of selected) {
    const seen = new Set();
    for (const raw of img.tags || []) {
      const tag = String(raw || '').trim();
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = stats.get(key) || { tag, count: 0 };
      entry.count += 1;
      stats.set(key, entry);
    }
  }
  return [...stats.values()].sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'),
  );
}

function renderBatchTagChips() {
  if (!batchTagChips) return;
  batchTagChips.innerHTML = '';
  const stats = selectedTagStats();
  if (!stats.length) {
    const empty = document.createElement('span');
    empty.className = 'tag-empty';
    empty.textContent = '选中的图片还没有标签';
    batchTagChips.appendChild(empty);
    return;
  }
  for (const { tag, count } of stats) {
    const chip = document.createElement('span');
    chip.className = 'tag-chip batch-tag-chip';
    const name = document.createElement('span');
    name.className = 'batch-tag-name';
    name.textContent = tag;
    const countEl = document.createElement('span');
    countEl.className = 'batch-tag-count';
    countEl.textContent = `×${count}`;
    countEl.title = `${count} 张选中图片有该标签`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'batch-tag-remove';
    remove.title = `从选中图片移除标签 ${tag}`;
    remove.setAttribute('aria-label', `移除标签 ${tag}`);
    remove.textContent = '✕';
    remove.addEventListener('click', () => removeBatchTag(tag));
    chip.append(name, countEl, remove);
    batchTagChips.appendChild(chip);
  }
}

function collectExistingTags() {
  const selected = getSelectedImages();
  const presentOnAll = (tag) => selected.length > 0 && selected.every(
    (img) => (img.tags || []).some((item) => item.toLowerCase() === tag.toLowerCase()),
  );
  const set = new Set();
  for (const img of state.images) {
    for (const tag of img.tags || []) set.add(tag);
  }
  return [...set]
    .filter((tag) => !presentOnAll(tag))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function setTagSuggestActive(index) {
  tagSuggestActive = index;
  tagSuggestItems.forEach((item, i) => {
    const active = i === index;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}

function openTagSuggest() {
  if (!batchTagSuggest || !batchTagInput) return;
  if (document.activeElement !== batchTagInput) {
    closeTagSuggest();
    return;
  }
  const query = batchTagInput.value.trim().toLowerCase();
  const tags = collectExistingTags().filter(
    (tag) => !query || tag.toLowerCase().includes(query),
  );
  tagSuggestItems = [];
  tagSuggestTags = tags;
  tagSuggestActive = -1;
  batchTagSuggest.innerHTML = '';
  if (!tags.length) {
    closeTagSuggest();
    return;
  }
  for (const tag of tags) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'dd-item';
    item.setAttribute('role', 'option');
    item.dataset.value = tag;
    const text = document.createElement('span');
    text.className = 'dd-txt';
    text.textContent = tag;
    const hint = document.createElement('span');
    hint.className = 'tag-suggest-hint';
    hint.textContent = '添加';
    item.append(text, hint);
    item.addEventListener('mousedown', (event) => event.preventDefault());
    item.addEventListener('click', () => addBatchTag(tag));
    batchTagSuggest.appendChild(item);
    tagSuggestItems.push(item);
  }
  batchTagSuggest.classList.remove('hidden');
  batchTagInput.setAttribute('aria-expanded', 'true');
}

function addBatchTag(explicitTag = null) {
  const images = requireSelected();
  if (!images.length) return;
  const raw = String(explicitTag ?? batchTagInput?.value ?? '').trim();
  if (!raw) {
    toast('请输入标签');
    batchTagInput?.focus();
    return;
  }
  const changed = addTagBatch(images, raw);
  toast(changed ? `已为 ${changed} 张图片添加标签` : '选中的图片已有该标签');
  if (batchTagInput) batchTagInput.value = '';
  renderBatchTagChips();
  if (tagDialog?.open && batchTagInput) {
    batchTagInput.focus();
    openTagSuggest();
  }
}

function removeBatchTag(tag) {
  const images = requireSelected();
  if (!images.length) return;
  const changed = removeTagBatch(images, tag);
  toast(changed ? `已从 ${changed} 张图片移除标签「${tag}」` : '选中的图片没有该标签');
  renderBatchTagChips();
  if (document.activeElement === batchTagInput) openTagSuggest();
  else closeTagSuggest();
}

async function addSelectedToAlbum() {
  const images = requireSelected();
  if (!images.length) return;
  const choice = await askAlbumPicker();
  if (!choice) return;
  if (choice === '__new__') {
    const name = await askAlbumName({ title: '新建相簿' });
    if (!name) return;
    try {
      const album = await createNewAlbum(name, images);
      toast(`已创建相簿「${album.name}」并添加 ${images.length} 张图片`);
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  try {
    const data = await addImagesToAlbum(choice, images);
    const albumName = data.album?.name
      || state.albums.find((album) => album.id === choice)?.name
      || '相簿';
    toast(
      data.added
        ? `已将 ${data.added} 张图片加入「${albumName}」`
        : '选中的图片已经在相簿中',
    );
  } catch (err) {
    toast(err.message);
  }
}

async function removeSelectedFromAlbum() {
  if (!state.albumId) return;
  const images = requireSelected();
  if (!images.length) return;
  if (!window.confirm(`从当前相簿移除选中的 ${images.length} 张图片？`)) return;
  try {
    const data = await removeImagesFromAlbum(state.albumId, images);
    toast(data.removed ? `已从当前相簿移除 ${data.removed} 张图片` : '选中的图片不在当前相簿中');
    exitSelection();
  } catch (err) {
    toast(err.message);
  }
}

function compareSelected() {
  const images = getSelectedImages();
  if (images.length !== 2) return;
  exitSelection();
  emit('compare:open', images[0], images[1]);
}

export function initSelection() {
  multiSelectBtn?.addEventListener('click', () => {
    if (active) exitSelection();
    else enterSelection();
  });
  selFavorite?.addEventListener('click', () => favoriteSelected(true));
  selUnfavorite?.addEventListener('click', () => favoriteSelected(false));
  selRating?.addEventListener('click', openRatingDialog);
  selTag?.addEventListener('click', openTagDialog);
  selAlbum?.addEventListener('click', addSelectedToAlbum);
  selRemoveAlbum?.addEventListener('click', removeSelectedFromAlbum);
  selCompare?.addEventListener('click', compareSelected);
  selSelectAll?.addEventListener('click', selectAllVisible);
  selClear?.addEventListener('click', clearSelection);
  selDone?.addEventListener('click', exitSelection);

  ratingButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const images = requireSelected();
      if (!images.length) return;
      const rating = Number(btn.dataset.rating) || 0;
      const changed = setRatingBatch(images, rating);
      ratingDialog?.close();
      toast(
        rating === 0
          ? (changed ? `已清除 ${changed} 张图片的评分` : '选中的图片都没有评分')
          : (changed ? `已将 ${changed} 张图片设为 ${rating} 星` : `选中的图片都已是 ${rating} 星`),
      );
    });
  });

  batchTagAddBtn?.addEventListener('click', () => addBatchTag());
  batchTagCloseBtn?.addEventListener('click', () => tagDialog?.close());
  batchTagDoneBtn?.addEventListener('click', () => tagDialog?.close());
  tagDialog?.querySelector('form')?.addEventListener('submit', (event) => {
    // 输入框内回车只用于输入法确认或添加标签，不应提交并关闭弹窗
    event.preventDefault();
  });
  batchTagInput?.addEventListener('focus', openTagSuggest);
  batchTagInput?.addEventListener('click', openTagSuggest);
  batchTagInput?.addEventListener('input', openTagSuggest);
  batchTagInput?.addEventListener('blur', () => {
    setTimeout(() => {
      if (document.activeElement !== batchTagInput) closeTagSuggest();
    }, 0);
  });
  batchTagInput?.addEventListener('compositionstart', () => {
    batchTagComposing = true;
  });
  batchTagInput?.addEventListener('compositionend', () => {
    // 某些浏览器会在 compositionend 之后立刻触发确认输入的 keydown
    setTimeout(() => { batchTagComposing = false; }, 0);
  });
  batchTagInput?.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || batchTagComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!tagSuggestItems.length) openTagSuggest();
      if (!tagSuggestItems.length) return;
      event.preventDefault();
      const len = tagSuggestItems.length;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = tagSuggestActive < 0
        ? (step > 0 ? 0 : len - 1)
        : (tagSuggestActive + step + len) % len;
      setTagSuggestActive(next);
      tagSuggestItems[next]?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (event.key === 'Escape') {
      if (batchTagSuggest && !batchTagSuggest.classList.contains('hidden')) {
        event.preventDefault();
        event.stopPropagation();
        closeTagSuggest();
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (tagSuggestActive >= 0 && tagSuggestTags[tagSuggestActive]) {
        addBatchTag(tagSuggestTags[tagSuggestActive]);
      } else {
        addBatchTag();
      }
    }
  });
  tagDialog?.addEventListener('close', () => {
    batchTagComposing = false;
    closeTagSuggest();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!batchTagSuggest || batchTagSuggest.classList.contains('hidden')) return;
    if (event.target === batchTagInput || batchTagSuggest.contains(event.target)) return;
    closeTagSuggest();
  }, true);

  on('selection:toggle', (img) => toggleSelection(img));
  on('selection:changed', updateUI);
  on('view:changed', exitSelection);
  on('view:updated', updateUI);
  on('images:updated', () => {
    updateUI();
    if (tagDialog?.open) renderBatchTagChips();
  });
  on('annotations:batch-reverted', () => {
    if (tagDialog?.open) renderBatchTagChips();
  });
  updateUI();
}
