/* 提示词相似度：按词元 Dice 系数找出同一套提示词的迭代版本 */

import { promptKey } from './state.js';

export const SIMILAR_THRESHOLD = 0.9;

let segmenter;
const tokenCache = new WeakMap();
const resultCache = new WeakMap();

function tokenize(text) {
  const value = String(text || '').toLowerCase();
  if (!value.trim()) return new Set();
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      if (!segmenter) segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
      const set = new Set();
      for (const item of segmenter.segment(value)) {
        if (item.isWordLike) set.add(item.segment);
      }
      return set;
    } catch { /* 回退到正则分词 */ }
  }
  return new Set(value.match(/[\p{L}\p{N}_]+/gu) || []);
}

export function promptTokenSet(img) {
  let set = tokenCache.get(img);
  if (!set) {
    const text = (img.positive || '').trim() || (img.negative || '').trim();
    set = tokenize(text);
    tokenCache.set(img, set);
  }
  return set;
}

export function diceScore(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of small) {
    if (large.has(token)) inter += 1;
  }
  return (2 * inter) / (a.size + b.size);
}

export function similarityScore(a, b) {
  return diceScore(promptTokenSet(a), promptTokenSet(b));
}

export function exactPromptKey(img) {
  return promptKey(img && img.positive);
}

/** 提示词完全相同的图片（包含 base 本身），按生成时间从新到旧。 */
export function findSamePromptImages(base, images) {
  if (!base || !Array.isArray(images)) return [];
  const key = exactPromptKey(base);
  if (!key) return [];
  const result = [];
  for (const img of images) {
    if (exactPromptKey(img) !== key) continue;
    result.push({ img, score: 1 });
  }
  result.sort((a, b) => (
    (b.img.mtime || 0) - (a.img.mtime || 0)
    || String(a.img.name).localeCompare(String(b.img.name), 'zh-CN', { numeric: true })
  ));
  return result;
}

/**
 * 返回与 base 提示词相似但不完全相同的图片（排除相同提示词），按相似度从高到低排序。
 */
export function findSimilarPromptImages(base, images, { threshold = SIMILAR_THRESHOLD } = {}) {
  const key = exactPromptKey(base);
  return findSimilarImages(base, images, { threshold })
    .filter((item) => exactPromptKey(item.img) !== key);
}

/**
 * 返回与 base 提示词相似的图片（含 base 本身），按相似度从高到低排序。
 */
export function findSimilarImages(base, images, { threshold = SIMILAR_THRESHOLD } = {}) {
  if (!base || !Array.isArray(images)) return [];
  const cached = resultCache.get(base);
  if (cached && cached.images === images && cached.threshold === threshold) return cached.result;

  const baseSet = promptTokenSet(base);
  const result = [];
  if (baseSet.size) {
    for (const img of images) {
      const set = promptTokenSet(img);
      if (!set.size) continue;
      const score = diceScore(baseSet, set);
      if (score >= threshold) result.push({ img, score });
    }
    result.sort((a, b) => (
      b.score - a.score
      || (b.img.mtime || 0) - (a.img.mtime || 0)
      || String(a.img.name).localeCompare(String(b.img.name), 'zh-CN', { numeric: true })
    ));
  }
  resultCache.set(base, { images, threshold, result });
  return result;
}
