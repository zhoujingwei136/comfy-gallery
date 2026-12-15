import './setup.js';

import test from 'node:test';
import assert from 'node:assert/strict';

const fakeEl = {
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  style: {},
  addEventListener() {},
  setAttribute() {},
  appendChild() {},
  textContent: '',
  title: '',
  innerHTML: '',
  value: '',
};
globalThis.document = {
  querySelector: () => fakeEl,
  querySelectorAll: () => [],
  addEventListener() {},
  createElement: () => fakeEl,
};

const { state } = await import('../../static/js/state.js');
const { applyWorkspacePayload } = await import('../../static/js/workspaces.js');

test('工作区重命名后重新加载当前视图，名称未变时不重复加载', async () => {
  state.workspaces = [{ id: 'w1', name: '旧名称' }];
  state.wsId = 'w1';
  state.albumId = '';
  state.images = [];
  state.isLocal = true;
  state.root = '';

  let imageLoads = 0;
  globalThis.fetch = async (url) => {
    if (url.startsWith('/api/images')) imageLoads += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        kind: 'workspace',
        ws: 'w1',
        wsName: '新名称',
        root: '/images',
        exists: true,
        dir_mtime_ns: '1',
        images: [],
        annotations_epoch: 1,
      }),
    };
  };

  await applyWorkspacePayload({
    workspaces: [{ id: 'w1', name: '新名称' }],
    active: 'w1',
    is_local: true,
  });
  assert.equal(state.workspaces[0].name, '新名称');
  assert.equal(imageLoads, 1);

  // 内容未变化时，重复应用同一列表不应再请求图片
  await applyWorkspacePayload({
    workspaces: [{ id: 'w1', name: '新名称' }],
    active: 'w1',
    is_local: true,
  });
  assert.equal(imageLoads, 1);
});
