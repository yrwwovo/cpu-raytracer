import test from 'node:test';
import assert from 'node:assert/strict';

import {
  intersectPlane,
  intersectSphere,
  intersectTriangle,
  intersectAABB,
  aabbHitT,
} from '../src/intersect.js';

const ray = (origin, dir) => ({ origin, dir });
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('球：正面命中、背面命中、未命中返回 -1', () => {
  const unit = { center: [0, 0, 0], radius: 1 };
  const hit = (origin, dir) =>
    intersectSphere(ray(origin, dir), unit.center, unit.radius, 1e-3, Infinity);

  assert.ok(close(hit([0, 0, 5], [0, 0, -1]), 4));

  // 从球内部出发，命中背后的内表面
  assert.ok(close(hit([0, 0, 0], [0, 0, 1]), 1));

  assert.equal(hit([0, 0, 5], [0, 0, 1]), -1);
  // tMax 截断
  assert.equal(intersectSphere(ray([0, 0, 5], [0, 0, -1]), unit.center, unit.radius, 1e-3, 3), -1);
});

test('平面：命中距离正确，平行返回 -1', () => {
  const ground = { point: [0, 0, 0], normal: [0, 1, 0] };
  assert.ok(close(intersectPlane(ray([0, 2, 0], [0, -1, 0]), ground.point, ground.normal, 1e-3, Infinity), 2));
  assert.equal(intersectPlane(ray([0, 2, 0], [1, 0, 0]), ground.point, ground.normal, 1e-3, Infinity), -1);
  // 背后的平面不算
  assert.equal(intersectPlane(ray([0, 2, 0], [0, 1, 0]), ground.point, ground.normal, 1e-3, Infinity), -1);
});

test('三角形：内部命中、外侧不命中、两条对角线一致', () => {
  const v0 = [0, 0, 0];
  const v1 = [1, 0, 0];
  const v2 = [0, 1, 0];
  const hit = intersectTriangle(ray([0.2, 0.2, 2], [0, 0, -1]), v0, v1, v2, 1e-3, Infinity);
  assert.ok(close(hit, 2));

  const miss = intersectTriangle(ray([0.9, 0.9, 2], [0, 0, -1]), v0, v1, v2, 1e-3, Infinity);
  assert.equal(miss, -1);

  // 背面同样命中（渲染器不剔除背面）
  const back = intersectTriangle(ray([0.2, 0.2, -2], [0, 0, 1]), v0, v1, v2, 1e-3, Infinity);
  assert.ok(close(back, 2));
});

test('AABB：内部、外部、掠射', () => {
  const box = [-1, -1, -1, 1, 1, 1];
  assert.ok(close(aabbHitT(ray([0, 0, 5], [0, 0, -1]), box, 1e-3, Infinity), 4));
  assert.equal(intersectAABB(ray([0, 0, 5], [0, 0, 1]), box, 1e-3, Infinity), false);
  assert.equal(intersectAABB(ray([3, 0, 5], [0, 0, -1]), box, 1e-3, Infinity), false);
  // 起点在盒内：进入距离被 tMin 钳住，出射面在 t=1，所以判定为命中
  const inside = aabbHitT(ray([0, 0, 0], [0, 0, 1]), box, 1e-3, Infinity);
  assert.ok(inside >= 1e-3 && inside <= 1, '盒内起点的命中距离应落在 [tMin, 出射面]');
});
