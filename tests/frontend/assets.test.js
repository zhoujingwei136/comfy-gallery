import test from 'node:test';
import assert from 'node:assert/strict';

import { assetKey, normalizeAssetRef } from '../../static/js/assets.js';

test('不同工作区的同名图片拥有不同的图片标识', () => {
  const a = { wsId: 'ws_a', name: 'same.png' };
  const b = { wsId: 'ws_b', name: 'same.png' };
  assert.notEqual(assetKey(a), assetKey(b));
  assert.equal(assetKey(a), assetKey({ wsId: 'ws_a', name: 'same.png' }));
  assert.equal(assetKey(a), 'ws_a::same.png');
  assert.ok(!assetKey(a).includes('\u0000'));
});

test('兼容地址栏里的旧 NUL 分隔图片标识', () => {
  assert.equal(normalizeAssetRef('ws_a\u0000same.png'), 'ws_a::same.png');
  assert.equal(normalizeAssetRef('ws_a::same.png'), 'ws_a::same.png');
});
