import test from 'node:test';
import assert from 'node:assert/strict';

import {
  add,
  cross,
  dot,
  length,
  mulberry32,
  normalize,
  reflect,
  refract,
  scale,
  sub,
  hash32,
} from '../src/math.js';

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('向量基础运算', () => {
  assert.deepEqual(add([1, 2, 3], [4, 5, 6]), [5, 7, 9]);
  assert.deepEqual(sub([1, 2, 3], [4, 5, 6]), [-3, -3, -3]);
  assert.deepEqual(scale([1, -2, 0.5], 2), [2, -4, 1]);
  assert.equal(dot([1, 2, 3], [4, 5, 6]), 32);
  assert.deepEqual(cross([1, 0, 0], [0, 1, 0]), [0, 0, 1]);
  assert.ok(close(length([3, 4, 0]), 5));
});

test('归一化保持方向、零向量不炸', () => {
  const n = normalize([0, 3, 4]);
  assert.ok(close(length(n), 1));
  assert.ok(close(n[1], 0.6));
  const zero = normalize([0, 0, 0]);
  assert.ok(Number.isFinite(zero[0]));
});

test('反射：法向入射原路返回', () => {
  const d = [0, -1, 0];
  const r = reflect(d, [0, 1, 0]);
  assert.ok(close(r[0], 0) && close(r[1], 1) && close(r[2], 0));
});

test('折射：垂直入射不偏折，超过临界角返回 null', () => {
  const straight = refract([0, -1, 0], [0, 1, 0], 1 / 1.5);
  assert.ok(straight && close(straight[0], 0) && close(straight[1], -1));

  // 从玻璃射向空气，掠射角超过临界角 → 全内反射
  const grazing = normalize([1, -0.2, 0]);
  assert.equal(refract(grazing, [0, 1, 0], 1.5), null);
});

test('随机数：同种子同序列，值域 [0,1)', () => {
  const a = mulberry32(123);
  const b = mulberry32(123);
  for (let i = 0; i < 100; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test('像素哈希：同输入稳定、不同输入不同', () => {
  assert.equal(hash32(3, 4, 5, 6), hash32(3, 4, 5, 6));
  assert.notEqual(hash32(3, 4, 5, 6), hash32(3, 4, 5, 7));
  const v = hash32(1, 2, 3, 4);
  assert.ok(v >= 0 && v <= 0xffffffff);
});
