import './setup.js';

import test from 'node:test';
import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'location', {
  configurable: true,
  writable: true,
  value: {
    pathname: '/',
    search: '?ws=w1&q=cat&sort=name&order=asc&size=300&fav=1',
  },
});

let replacedURL = '';
Object.defineProperty(globalThis, 'history', {
  configurable: true,
  writable: true,
  value: {
    replaceState(_data, _title, url) {
      replacedURL = url;
    },
  },
});

const { state } = await import('../../static/js/state.js');
const { readURLState, syncURL } = await import('../../static/js/url.js');

test('地址栏恢复工作区和筛选条件，并同步写回', () => {
  state.workspaces = [{ id: 'w1' }, { id: 'w2' }];
  readURLState();

  assert.equal(state.wsId, 'w1');
  assert.equal(state.q, 'cat');
  assert.equal(state.sort, 'name');
  assert.equal(state.order, 'asc');
  assert.equal(state.tileSize, 300);
  assert.equal(state.favoriteOnly, true);

  syncURL();
  assert.equal(replacedURL, '/?ws=w1&q=cat&sort=name&order=asc&size=300&fav=1');
});

test('只有一个工作区时地址栏不写 ws 参数', () => {
  state.workspaces = [{ id: 'w1' }];
  syncURL();
  assert.equal(replacedURL, '/?q=cat&sort=name&order=asc&size=300&fav=1');
});
