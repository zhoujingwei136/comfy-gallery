import './setup.js';

import test from 'node:test';
import assert from 'node:assert/strict';

const classes = new Set(['hidden']);
const bannerEl = {
  innerHTML: '',
  classList: {
    add(name) { classes.add(name); },
    remove(name) { classes.delete(name); },
    toggle(name, force) {
      const on = force === undefined ? !classes.has(name) : force;
      if (on) classes.add(name); else classes.delete(name);
      return on;
    },
    contains(name) { return classes.has(name); },
  },
};

globalThis.document = {
  querySelector: (sel) => (sel === '#storageBanner' ? bannerEl : null),
  querySelectorAll: () => [],
  addEventListener() {},
  createElement: () => ({ classList: { add() {}, remove() {} }, style: {}, appendChild() {} }),
};

const { applyStorageStatus, reloadOutcome } = await import('../../static/js/storage.js');

test('只读保护状态在顶部横幅展示文件名与备份路径，恢复后隐藏', () => {
  const backup = '/data/annotations.json.corrupt-20261219-120000';
  applyStorageStatus({
    config: { read_only: false, backup: null },
    annotations: { read_only: true, backup },
    albums: { read_only: false, backup: null },
  });
  assert.equal(bannerEl.classList.contains('hidden'), false);
  assert.match(bannerEl.innerHTML, /annotations\.json/);
  assert.match(bannerEl.innerHTML, /已进入只读保护/);
  assert.ok(bannerEl.innerHTML.includes(backup));
  assert.match(bannerEl.innerHTML, /重新加载/);
  assert.match(bannerEl.innerHTML, /打开设置/);

  applyStorageStatus({
    config: { read_only: false, backup: null },
    annotations: { read_only: false, backup: null },
    albums: { read_only: false, backup: null },
  });
  assert.equal(bannerEl.classList.contains('hidden'), true);
  assert.equal(bannerEl.innerHTML, '');
});

test('重新加载后仍为只读时返回失败提示而不是成功文案', () => {
  const bad = reloadOutcome('标注文件', {
    read_only: true,
    backup_path: '/data/annotations.json.corrupt-x',
  }, '已重新加载，共 0 条标注');
  assert.equal(bad.ok, false);
  assert.match(bad.message, /标注文件仍无法读取/);
  assert.match(bad.message, /annotations\.json\.corrupt-x/);

  const good = reloadOutcome('相簿文件', {
    read_only: false,
    backup_path: null,
  }, '已重新加载，共 2 个相簿');
  assert.deepEqual(good, { ok: true, message: '已重新加载，共 2 个相簿' });
});
