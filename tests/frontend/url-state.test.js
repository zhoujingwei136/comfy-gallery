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

test('相簿视图地址栏写 album 参数，不写 ws', () => {
  state.workspaces = [{ id: 'w1' }];
  state.albumId = 'al_demo';
  syncURL();
  assert.equal(replacedURL, '/?album=al_demo&q=cat&sort=name&order=asc&size=300&fav=1');
  state.albumId = '';
});

test('兼容旧 %00 图片标识，新地址使用可读分隔符', () => {
  location.search = '?image=ws_a%00x.png&cluster=ws_b%00y.png';
  state.albumId = '';
  state.clusterName = '';
  state.pendingImage = '';
  state.openImageName = '';
  readURLState();
  assert.equal(state.pendingImage, 'ws_a::x.png');
  assert.equal(state.clusterName, 'ws_b::y.png');

  state.openImageName = 'ws_a::x.png';
  syncURL();
  assert.match(replacedURL, /image=ws_a%3A%3Ax\.png/);
  assert.ok(!replacedURL.includes('%00'));
  state.openImageName = '';
  state.clusterName = '';
  state.pendingImage = '';
});
