// OBJ 解析 + 三角网格装配：运行时从 models/teapot.obj 读入，转成场景里的三角形图元。
// 只支持顶点 v 与面 f（v/vt/vn 三种写法都认，纹理和材质忽略），够课程作业用。

import { cross, dot, normalize, scale, sub } from './math.js';

/**
 * 解析 OBJ 文本。返回 { positions: vec3[], faces: [i0,i1,i2][] }。
 * - 兼容 `f 1 2 3`、`f 1/2/3`、`f 1//3`、`f -1 -2 -3`
 * - 多边形按扇形三角化；越界的面直接跳过
 */
export function parseOBJ(text) {
  const positions = [];
  const faces = [];
  const lines = text.split(/\r?\n/);

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];

    if (tag === 'v') {
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const z = Number(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        positions.push([x, y, z]);
      }
    } else if (tag === 'f') {
      const index = [];
      for (let i = 1; i < parts.length; i++) {
        const token = parts[i];
        if (!token) continue;
        const head = token.split('/')[0];
        const n = Number(head);
        if (!Number.isInteger(n) || n === 0) continue;
        // OBJ 的索引从 1 开始；负数表示"从末尾往前数"
        const resolved = n > 0 ? n - 1 : positions.length + n;
        if (resolved < 0 || resolved >= positions.length) {
          index.length = 0;
          break;
        }
        index.push(resolved);
      }
      for (let i = 1; i + 1 < index.length; i++) {
        faces.push([index[0], index[i], index[i + 1]]);
      }
    }
  }

  return { positions, faces };
}

/** 网格的有向体积，用来判断面的绕序是否朝外（负数说明整体朝里，需要翻转）。 */
function signedVolume(tris) {
  let v = 0;
  for (const tri of tris) {
    v += dot(tri.v0, cross(tri.v1, tri.v2)) / 6;
  }
  return v;
}

/**
 * 把解析结果装配成场景物体：等比缩放到 size 高、底面落在 y=0、水平居中于 center，
 * 再逐面算出几何法线。返回 { object, triangles }。
 */
export function buildMesh(parsed, { name, material, center = [0, 0, 0], size = 1 }) {
  const { positions, faces } = parsed;
  if (faces.length === 0) throw new Error(`OBJ 里没有可用的三角面：${name}`);

  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (const p of positions) {
    for (let i = 0; i < 3; i++) {
      if (p[i] < min[i]) min[i] = p[i];
      if (p[i] > max[i]) max[i] = p[i];
    }
  }
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const k = size / extent;
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const place = (p) => [
    center[0] + (p[0] - cx) * k,
    center[1] + (p[1] - min[1]) * k,
    center[2] + (p[2] - cz) * k,
  ];

  let tris = faces.map(([i0, i1, i2]) => {
    const v0 = place(positions[i0]);
    const v1 = place(positions[i1]);
    const v2 = place(positions[i2]);
    return { v0, v1, v2, normal: normalize(cross(sub(v1, v0), sub(v2, v0))) };
  });

  // 绕序整体朝里时翻一次：按有向体积判断，比逐面猜中心可靠
  if (signedVolume(tris) < 0) {
    tris = tris.map(({ v0, v1, v2, normal }) => ({
      v0,
      v1: v2,
      v2: v1,
      normal: scale(normal, -1),
    }));
  }

  const radius = Math.hypot((max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2) * k;

  return {
    object: { name, type: 'mesh', tris, center, radius, material },
    triangles: tris,
  };
}
