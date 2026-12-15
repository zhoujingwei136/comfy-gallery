import './setup.js';

import test from 'node:test';
import assert from 'node:assert/strict';

// annotations.js 依赖的 DOM 模块在顶层会查询 toast 元素；这里只需一个最小桩
globalThis.document = {
  querySelector: () => null,
};

const { state, on } = await import('../../static/js/state.js');
const {
  applyAnnotations,
  setFavoriteBatch,
  setRatingBatch,
  addTagBatch,
} = await import('../../static/js/annotations.js');

test('批量修改合并事件和保存请求，而不是逐张发 POST', async () => {
  const images = [
    { wsId: 'ws_a', name: 'a.png', favorite: false, rating: 0, tags: [] },
    { wsId: 'ws_b', name: 'b.png', favorite: false, rating: 0, tags: [] },
  ];
  state.images = images;
  state.annotationsEpoch = 5;
  applyAnnotations(images, null);

  const requests = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({ url, body });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        annotations: body.items.map((item) => ({
          ws: item.ws,
          name: item.name,
          annotation: {
            favorite: item.favorite,
            rating: item.rating,
            tags: item.tags,
          },
        })),
      }),
    };
  };

  let events = 0;
  const off = on('annotations:changed', () => { events += 1; });
  setFavoriteBatch(images, true);
  setRatingBatch(images, 5);
  setFavoriteBatch(images, true); // 没有实际变化，不应再发事件
  addTagBatch(images, 'cat');
  await new Promise((resolve) => setTimeout(resolve, 220));
  off();

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/annotations/batch');
  assert.equal(requests[0].body.epoch, 5);
  assert.equal(requests[0].body.items.length, 2);
  assert.deepEqual(requests[0].body.items.map((item) => item.rating), [5, 5]);
  assert.deepEqual(requests[0].body.items.map((item) => item.tags), [['cat'], ['cat']]);
  assert.equal(events, 3);
  assert.equal(images[0].favorite, true);
  assert.equal(images[0].rating, 5);
  assert.deepEqual(images[0].tags, ['cat']);
  assert.deepEqual(images[0]._saved.tags, ['cat']);
});

test('批量保存失败时统一回滚并恢复标签', async () => {
  const images = [
    { wsId: 'ws_a', name: 'fail.png', favorite: false, rating: 0, tags: ['old'] },
  ];
  state.images = images;
  applyAnnotations(images, null);
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };

  let events = 0;
  const off = on('annotations:changed', () => { events += 1; });
  setFavoriteBatch(images, true);
  addTagBatch(images, 'new');
  await new Promise((resolve) => setTimeout(resolve, 220));
  off();

  assert.equal(events, 3); // 两次本地修改 + 一次回滚
  assert.equal(images[0].favorite, false);
  assert.deepEqual(images[0].tags, ['old']);
});
