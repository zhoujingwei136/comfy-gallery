import './setup.js';

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  diceScore,
  findSamePromptImages,
  findSimilarPromptImages,
} from '../../static/js/similarity.js';

test('Dice 系数计算', () => {
  assert.equal(diceScore(new Set(['a', 'b']), new Set(['b', 'c'])), 0.5);
  assert.equal(diceScore(new Set(), new Set(['a'])), 0);
});

test('相同提示词忽略空白差异并按时间倒序', () => {
  const base = { name: 'a.png', positive: 'cat on a mat', mtime: 10 };
  const same = { name: 'b.png', positive: '  cat  on a mat ', mtime: 20 };
  const other = { name: 'c.png', positive: 'dog on a mat', mtime: 30 };
  const result = findSamePromptImages(base, [base, same, other]);
  assert.deepEqual(result.map((item) => item.img.name), ['b.png', 'a.png']);
});

test('相似提示词找出近似版本并排除完全相同', () => {
  const base = {
    name: 'base.png',
    positive: 'cat dog bird fish mouse horse tiger lion bear wolf',
    mtime: 1,
  };
  const similar = {
    name: 'similar.png',
    positive: 'cat dog bird fish mouse horse tiger lion bear fox',
    mtime: 2,
  };
  const exact = {
    name: 'exact.png',
    positive: 'cat dog bird fish mouse horse tiger lion bear wolf',
    mtime: 3,
  };
  const result = findSimilarPromptImages(base, [base, similar, exact]);
  assert.deepEqual(result.map((item) => item.img.name), ['similar.png']);
  assert.ok(result[0].score >= 0.9);
});
