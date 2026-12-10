// 图元求交：球、平面、三角形、轴对齐包围盒。
// 统一约定：命中返回 t（> tMin 且 < tMax），未命中返回 -1，避免热路径上分配对象。

import { dot, sub, cross } from './math.js';

/** 球：解 |O + tD − C|² = r²，取较近的正根。 */
export function intersectSphere(ray, center, radius, tMin, tMax) {
  const oc = sub(ray.origin, center);
  const a = dot(ray.dir, ray.dir);
  const halfB = dot(oc, ray.dir);
  const c = dot(oc, oc) - radius * radius;
  const disc = halfB * halfB - a * c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  const t0 = (-halfB - sq) / a;
  if (t0 > tMin && t0 < tMax) return t0;
  const t1 = (-halfB + sq) / a;
  if (t1 > tMin && t1 < tMax) return t1;
  return -1;
}

/** 平面：点 P、法线 N，解 (P − O)·N / (D·N)。 */
export function intersectPlane(ray, point, normal, tMin, tMax) {
  const denom = dot(ray.dir, normal);
  if (Math.abs(denom) < 1e-9) return -1;
  const t = dot(sub(point, ray.origin), normal) / denom;
  return t > tMin && t < tMax ? t : -1;
}

/** 三角形：Möller–Trumbore，不剔除背面（玻璃球需要从内部看到表面）。 */
export function intersectTriangle(ray, v0, v1, v2, tMin, tMax) {
  const e1 = sub(v1, v0);
  const e2 = sub(v2, v0);
  const pvec = cross(ray.dir, e2);
  const det = dot(e1, pvec);
  if (Math.abs(det) < 1e-12) return -1;
  const invDet = 1 / det;
  const tvec = sub(ray.origin, v0);
  const u = dot(tvec, pvec) * invDet;
  if (u < 0 || u > 1) return -1;
  const qvec = cross(tvec, e1);
  const v = dot(ray.dir, qvec) * invDet;
  if (v < 0 || u + v > 1) return -1;
  const t = dot(e2, qvec) * invDet;
  return t > tMin && t < tMax ? t : -1;
}

/**
 * 射线与 AABB 求交（slab 法）。返回进入距离；未命中返回 Infinity。
 * bounds 为 [minX, minY, minZ, maxX, maxY, maxZ]。
 */
export function aabbHitT(ray, bounds, tMin, tMax) {
  let t0 = tMin;
  let t1 = tMax;
  const o = ray.origin;
  const d = ray.dir;
  for (let i = 0; i < 3; i++) {
    const inv = 1 / d[i];
    let near = (bounds[i] - o[i]) * inv;
    let far = (bounds[i + 3] - o[i]) * inv;
    if (near > far) {
      const tmp = near;
      near = far;
      far = tmp;
    }
    if (near > t0) t0 = near;
    if (far < t1) t1 = far;
    if (!(t0 <= t1)) return Infinity;
  }
  return t0;
}

/** 便于测试与调试：返回包围盒是否被命中。 */
export function intersectAABB(ray, bounds, tMin, tMax) {
  return aabbHitT(ray, bounds, tMin, tMax) !== Infinity;
}
