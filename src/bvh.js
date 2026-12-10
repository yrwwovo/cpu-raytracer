// 中位数切分 BVH：把有限的图元（球、三角形）组织成二叉树，避免逐图元遍历。
// 平面是无限大的，不参与 BVH，由 hit.js 单独测试。

import { aabbHitT, intersectSphere, intersectTriangle } from './intersect.js';

const LEAF_SIZE = 4;
const MAX_DEPTH = 24;

/** 单个图元的 AABB：[minX, minY, minZ, maxX, maxY, maxZ]。 */
export function primBounds(prim) {
  if (prim.kind === 0) {
    const c = prim.center;
    const r = prim.radius;
    return [c[0] - r, c[1] - r, c[2] - r, c[0] + r, c[1] + r, c[2] + r];
  }
  const v0 = prim.v0;
  const v1 = prim.v1;
  const v2 = prim.v2;
  return [
    Math.min(v0[0], v1[0], v2[0]),
    Math.min(v0[1], v1[1], v2[1]),
    Math.min(v0[2], v1[2], v2[2]),
    Math.max(v0[0], v1[0], v2[0]),
    Math.max(v0[1], v1[1], v2[1]),
    Math.max(v0[2], v1[2], v2[2]),
  ];
}

function primCentroid(prim) {
  if (prim.kind === 0) return prim.center;
  return [
    (prim.v0[0] + prim.v1[0] + prim.v2[0]) / 3,
    (prim.v0[1] + prim.v1[1] + prim.v2[1]) / 3,
    (prim.v0[2] + prim.v1[2] + prim.v2[2]) / 3,
  ];
}

function unionBounds(list, prims) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const idx of list) {
    const pb = primBounds(prims[idx]);
    for (let i = 0; i < 3; i++) {
      if (pb[i] < b[i]) b[i] = pb[i];
      if (pb[i + 3] > b[i + 3]) b[i + 3] = pb[i + 3];
    }
  }
  return b;
}

/**
 * 构建 BVH。返回根节点；图元为空时返回 null。
 * 节点形如 { bounds, leaf, prims } 或 { bounds, leaf, left, right }。
 */
export function buildBVH(prims) {
  if (!prims || prims.length === 0) return null;
  const indices = prims.map((_, i) => i);
  return build(prims, indices, 0);
}

function build(prims, list, depth) {
  const bounds = unionBounds(list, prims);
  if (list.length <= LEAF_SIZE || depth >= MAX_DEPTH) {
    return { leaf: true, bounds, prims: list };
  }

  // 选包围盒最长的轴做中位数切分
  const ext = [bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]];
  let axis = 0;
  if (ext[1] > ext[axis]) axis = 1;
  if (ext[2] > ext[axis]) axis = 2;

  const centroids = new Map();
  for (const idx of list) centroids.set(idx, primCentroid(prims[idx]));
  list.sort((a, b) => centroids.get(a)[axis] - centroids.get(b)[axis]);

  const mid = list.length >> 1;
  return {
    leaf: false,
    bounds,
    left: build(prims, list.slice(0, mid), depth + 1),
    right: build(prims, list.slice(mid), depth + 1),
  };
}

/**
 * 遍历 BVH，把最近命中写入 out（{ t, prim }）。返回是否命中。
 * 先访问较近的孩子，命中后可提前剪掉较远分支。
 */
export function traverseBVH(node, prims, ray, tMin, tMax, out) {
  if (!node) return false;
  const state = { bestT: tMax, bestPrim: null };
  visit(node, prims, ray, tMin, state);
  if (!state.bestPrim) return false;
  out.t = state.bestT;
  out.prim = state.bestPrim;
  return true;
}

function visit(node, prims, ray, tMin, state) {
  if (aabbHitT(ray, node.bounds, tMin, state.bestT) === Infinity) return;

  if (node.leaf) {
    for (const idx of node.prims) {
      const prim = prims[idx];
      const t =
        prim.kind === 0
          ? intersectSphere(ray, prim.center, prim.radius, tMin, state.bestT)
          : intersectTriangle(ray, prim.v0, prim.v1, prim.v2, tMin, state.bestT);
      if (t > 0 && t < state.bestT) {
        state.bestT = t;
        state.bestPrim = prim;
      }
    }
    return;
  }

  const tl = aabbHitT(ray, node.left.bounds, tMin, state.bestT);
  const tr = aabbHitT(ray, node.right.bounds, tMin, state.bestT);
  if (tl < tr) {
    if (tl !== Infinity) visit(node.left, prims, ray, tMin, state);
    if (tr < state.bestT) visit(node.right, prims, ray, tMin, state);
  } else {
    if (tr !== Infinity) visit(node.right, prims, ray, tMin, state);
    if (tl < state.bestT) visit(node.left, prims, ray, tMin, state);
  }
}

/** 统计节点数 / 叶子数 / 最大深度，用于调试面板与测试。 */
export function bvhStats(node, depth = 0, acc = { nodes: 0, leaves: 0, depth: 0 }) {
  if (!node) return acc;
  acc.nodes++;
  if (depth > acc.depth) acc.depth = depth;
  if (node.leaf) {
    acc.leaves++;
  } else {
    bvhStats(node.left, depth + 1, acc);
    bvhStats(node.right, depth + 1, acc);
  }
  return acc;
}
