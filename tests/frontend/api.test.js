import './setup.js';

import test from 'node:test';
import assert from 'node:assert/strict';

const { state } = await import('../../static/js/state.js');
const {
  fetchImagesData,
  fetchAlbum,
  saveAnnotation,
  saveAnnotationsBatch,
} = await import('../../static/js/api.js');

test('HTTP 错误保留 status，便于区分工作区 404 和网络故障', async () => {
  globalThis.fetch = async () => ({
    ok: false,
    status: 404,
    json: async () => ({ error: '工作区不存在' }),
  });
  await assert.rejects(fetchImagesData(), (err) => {
    assert.equal(err.status, 404);
    assert.equal(err.message, '工作区不存在');
    return true;
  });
});

test('网络错误没有 HTTP status，仍走连接失败提示', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(fetchImagesData(), (err) => {
    assert.equal(err.status, undefined);
    assert.match(err.message, /Failed to fetch/);
    return true;
  });
});

test('保存标注时携带当前标注 epoch', async () => {
  let captured;
  globalThis.fetch = async (_url, options) => {
    captured = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, name: 'a.png', annotation: null }),
    };
  };
  state.annotationsEpoch = 7;
  await saveAnnotation('a.png', { favorite: true, rating: 5 });
  assert.equal(captured.epoch, 7);
  assert.equal(captured.favorite, true);
  assert.equal(captured.rating, 5);
});

test('批量保存标注只发一个请求，并携带每条图片的 ws 和 epoch', async () => {
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url, body: JSON.parse(options.body) };
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, annotations: [] }),
    };
  };
  state.annotationsEpoch = 11;
  await saveAnnotationsBatch([
    {
      ws: 'ws_a',
      name: 'a.png',
      annotation: { favorite: true, rating: 4, tags: ['x'] },
    },
    {
      ws: 'ws_b',
      name: 'a.png',
      annotation: { favorite: false, rating: 2, tags: [] },
    },
  ]);
  assert.equal(captured.url, '/api/annotations/batch');
  assert.equal(captured.body.epoch, 11);
  assert.equal(captured.body.items.length, 2);
  assert.deepEqual(captured.body.items[0], {
    favorite: true,
    rating: 4,
    tags: ['x'],
    ws: 'ws_a',
    name: 'a.png',
  });
  assert.equal(captured.body.items[1].ws, 'ws_b');
});

test('相簿刷新参数只影响相簿请求 URL', async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => ({ kind: 'album', images: [] }),
    };
  };
  await fetchAlbum('al_demo');
  await fetchAlbum('al_demo', true);
  assert.equal(urls[0], '/api/album?id=al_demo');
  assert.equal(urls[1], '/api/album?id=al_demo&refresh=1');
});
