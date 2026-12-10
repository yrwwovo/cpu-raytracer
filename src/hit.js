// 场景级求交：平面（无限大，不进 BVH）+ BVH 覆盖的有限图元，取最近命中。

import { add, scale, sub, normalize } from './math.js';
import { intersectPlane } from './intersect.js';
import { traverseBVH } from './bvh.js';

/**
 * 求最近命中。返回 { t, point, normal, material, object, prim } 或 null。
 * normal 为几何法线（球朝外、三角形朝外、平面按定义），朝向着色器再按视线翻转。
 */
export function intersectScene(scene, ray, tMin = 1e-3, tMax = Infinity) {
  let bestT = tMax;
  let bestPlane = null;

  for (let i = 0; i < scene.planes.length; i++) {
    const plane = scene.planes[i];
    const t = intersectPlane(ray, plane.point, plane.normal, tMin, bestT);
    if (t > 0) {
      bestT = t;
      bestPlane = plane;
    }
  }

  let bestPrim = null;
  if (scene.bvh) {
    const out = { t: bestT, prim: null };
    if (traverseBVH(scene.bvh, scene.prims, ray, tMin, bestT, out)) {
      bestT = out.t;
      bestPrim = out.prim;
      bestPlane = null;
    }
  }

  if (bestPrim) {
    const point = add(ray.origin, scale(ray.dir, bestT));
    const normal =
      bestPrim.kind === 0 ? normalize(sub(point, bestPrim.center)) : bestPrim.normal;
    return {
      t: bestT,
      point,
      normal,
      material: bestPrim.material,
      object: bestPrim.object,
      prim: bestPrim,
    };
  }

  if (bestPlane) {
    return {
      t: bestT,
      point: add(ray.origin, scale(ray.dir, bestT)),
      normal: bestPlane.normal,
      material: bestPlane.material,
      object: bestPlane.object,
      prim: bestPlane,
    };
  }

  return null;
}

/** 阴影射线用：只判断区间内有没有遮挡，不构造命中对象。 */
export function occluded(scene, ray, tMin, tMax) {
  for (let i = 0; i < scene.planes.length; i++) {
    const plane = scene.planes[i];
    if (intersectPlane(ray, plane.point, plane.normal, tMin, tMax) > 0) return true;
  }
  if (!scene.bvh) return false;
  const out = { t: tMax, prim: null };
  return traverseBVH(scene.bvh, scene.prims, ray, tMin, tMax, out);
}
