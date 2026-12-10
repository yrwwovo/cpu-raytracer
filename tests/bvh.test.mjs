import test from 'node:test';
import assert from 'node:assert/strict';

import { buildBVH, bvhStats, primBounds, traverseBVH } from '../src/bvh.js';
import { intersectSphere, intersectTriangle } from '../src/intersect.js';
import { mulberry32 } from '../src/math.js';

test('BVH：随机球群上与暴力求交给出同一个最近命中', () => {
  const rand = mulberry32(0xbadc0de);
  const prims = [];
  for (let i = 0; i < 80; i++) {
    prims.push({
      kind: 0,
      center: [(rand() - 0.5) * 20, (rand() - 0.5) * 8 + 4, (rand() - 0.5) * 20],
      radius: 0.2 + rand() * 1.2,
      material: 0,
      object: i,
    });
  }
  // 混入一个三角形，验证叶子里的两种图元都能被访问到
  prims.push({
    kind: 1,
    v0: [-3, 0, -3],
    v1: [3, 0, -3],
    v2: [0, 2, -3],
    normal: [0, 0.55, 0.83],
    material: 0,
    object: 99,
  });

  const root = buildBVH(prims);
  const stats = bvhStats(root);
  assert.ok(stats.nodes > 0 && stats.leaves > 0);
  assert.ok(stats.depth <= 24);

  const bruteNearest = (ray) => {
    let best = Infinity;
    let bestPrim = null;
    for (const prim of prims) {
      const t =
        prim.kind === 0
          ? intersectSphere(ray, prim.center, prim.radius, 1e-3, Infinity)
          : intersectTriangle(ray, prim.v0, prim.v1, prim.v2, 1e-3, Infinity);
      if (t > 0 && t < best) {
        best = t;
        bestPrim = prim;
      }
    }
    return { t: best, prim: bestPrim };
  };

  for (let i = 0; i < 300; i++) {
    const origin = [(rand() - 0.5) * 26, 1 + rand() * 6, 12 + rand() * 6];
    const target = [(rand() - 0.5) * 10, rand() * 4, (rand() - 0.5) * 10];
    const dir = [target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]];
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const ray = { origin, dir: [dir[0] / len, dir[1] / len, dir[2] / len] };

    const expected = bruteNearest(ray);
    const out = { t: Infinity, prim: null };
    const found = traverseBVH(root, prims, ray, 1e-3, Infinity, out);

    assert.equal(found, expected.prim !== null, `ray ${i} 命中与否不一致`);
    if (found) {
      assert.equal(out.prim.object, expected.prim.object, `ray ${i} 命中物体不一致`);
      assert.ok(Math.abs(out.t - expected.t) < 1e-6, `ray ${i} 距离不一致`);
    }
  }
});

test('BVH：父节点包围盒包住所有子节点', () => {
  const rand = mulberry32(7);
  const prims = Array.from({ length: 33 }, (_, i) => ({
    kind: 0,
    center: [rand() * 10, rand() * 10, rand() * 10],
    radius: 0.1 + rand(),
    material: 0,
    object: i,
  }));
  const root = buildBVH(prims);

  const visit = (node) => {
    if (!node) return;
    if (node.prims) {
      for (const idx of node.prims) {
        const b = primBounds(prims[idx]);
        for (let k = 0; k < 3; k++) {
          assert.ok(b[k] >= node.bounds[k] - 1e-9, '子图元越出父包围盒');
          assert.ok(b[k + 3] <= node.bounds[k + 3] + 1e-9, '子图元越出父包围盒');
        }
      }
    }
    visit(node.left);
    visit(node.right);
  };
  visit(root);
});

test('BVH：空输入返回 null，单图元也能正常求交', () => {
  assert.equal(buildBVH([]), null);
  assert.equal(buildBVH(null), null);

  const prims = [{ kind: 0, center: [0, 0, 0], radius: 1, material: 0, object: 0 }];
  const root = buildBVH(prims);
  const out = { t: Infinity, prim: null };
  const found = traverseBVH(root, prims, { origin: [0, 0, 5], dir: [0, 0, -1] }, 1e-3, Infinity, out);
  assert.ok(found);
  assert.ok(Math.abs(out.t - 4) < 1e-6);
  assert.equal(bvhStats(null).nodes, 0);
});
