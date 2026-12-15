import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseSearchQuery,
  matchSearchQuery,
} from '../../static/js/search-syntax.js';

test('解析字段条件、排除和带空格的引号值', () => {
  const tokens = parseSearchQuery('model:abc -tag:wip steps>=20 prompt:"hello world"');
  assert.equal(tokens.length, 4);

  const [model, tag, steps, prompt] = tokens;
  assert.deepEqual(
    {
      type: model.type,
      field: model.field,
      op: model.op,
      value: model.value,
      negate: model.negate,
    },
    { type: 'field', field: 'model', op: ':', value: 'abc', negate: false },
  );
  assert.equal(tag.field, 'tag');
  assert.equal(tag.value, 'wip');
  assert.equal(tag.negate, true);
  assert.equal(steps.field, 'steps');
  assert.equal(steps.op, '>=');
  assert.equal(steps.value, '20');
  assert.equal(prompt.field, 'prompt');
  assert.equal(prompt.value, 'hello world');
});

test('组合条件、排除、数值比较和提示词模式', () => {
  const img = {
    name: 'cat_001.png',
    positive: 'a cute cat',
    negative: 'blurry',
    model: 'abc',
    sampler: 'euler',
    scheduler: 'karras',
    steps: 20,
    cfg: 7,
    seed: '123456',
    loras: [{ name: 'styleA' }],
    tags: ['favorite'],
    favorite: true,
    rating: 4,
    width: 512,
    height: 512,
    mtime: 0,
  };

  assert.equal(
    matchSearchQuery(img, parseSearchQuery('model:abc steps>=20 -tag:wip')),
    true,
  );
  assert.equal(
    matchSearchQuery(img, parseSearchQuery('tag:favorite fav:1 rating>=4')),
    true,
  );
  assert.equal(matchSearchQuery(img, parseSearchQuery('model:other')), false);
  assert.equal(matchSearchQuery(img, parseSearchQuery('steps<20')), false);
  assert.equal(matchSearchQuery(img, parseSearchQuery('lora:style')), true);

  // 普通关键词默认只匹配文件名，打开「含提示词」后才匹配提示词
  assert.equal(matchSearchQuery(img, parseSearchQuery('cat')), true);
  assert.equal(matchSearchQuery(img, parseSearchQuery('cute'), false), false);
  assert.equal(matchSearchQuery(img, parseSearchQuery('cute'), true), true);
  assert.equal(matchSearchQuery(img, parseSearchQuery('-cat')), false);
});
