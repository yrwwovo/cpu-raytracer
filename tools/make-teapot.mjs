// 生成 models/teapot.obj：一个由回转体 + 弯曲管（壶嘴/壶把）拼出来的茶壶。
// 生成脚本与加载器分开：OBJ 是"外部资源"，运行时只走 obj.js 的解析路径，
// 这样答辩时"加载模型"和"造模型"是两件独立的事。

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const positions = [];
const faces = [];

const push = (p) => positions.push([p[0], p[1], p[2]]);
const face = (a, b, c) => faces.push([a, b, c]);
const quad = (a, b, c, d) => {
  face(a, b, c);
  face(a, c, d);
};

/* --------------------------- 回转体（壶身 / 壶盖 / 盖钮） --------------------------- */

function lathe({ center, a, b, from, to, segs = 48, rings = 24 }) {
  const first = positions.length;
  for (let i = 0; i <= rings; i++) {
    const th = from + ((to - from) * i) / rings;
    const y = center[1] + b * Math.cos(th);
    const r = a * Math.sin(th);
    for (let j = 0; j < segs; j++) {
      const ph = (2 * Math.PI * j) / segs;
      push([center[0] + r * Math.cos(ph), y, center[2] + r * Math.sin(ph)]);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const j2 = (j + 1) % segs;
      const a0 = first + i * segs + j;
      const b0 = first + i * segs + j2;
      const a1 = first + (i + 1) * segs + j;
      const b1 = first + (i + 1) * segs + j2;
      quad(a0, b0, b1, a1);
    }
  }
  return { first, segs, rings };
}

/** 沿一条折线扫掠圆截面（壶嘴、壶把）。 */
function tube(samples, radii, segs = 16) {
  const first = positions.length;
  const up = [0, 1, 0];
  for (let i = 0; i < samples.length; i++) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    let tangent = [next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]];
    const tl = Math.hypot(...tangent) || 1;
    tangent = tangent.map((v) => v / tl);
    let n = [
      tangent[1] * up[2] - tangent[2] * up[1],
      tangent[2] * up[0] - tangent[0] * up[2],
      tangent[0] * up[1] - tangent[1] * up[0],
    ];
    let nl = Math.hypot(...n);
    if (nl < 1e-6) {
      n = [1, 0, 0];
      nl = 1;
    }
    n = n.map((v) => v / nl);
    const binormal = [
      tangent[1] * n[2] - tangent[2] * n[1],
      tangent[2] * n[0] - tangent[0] * n[2],
      tangent[0] * n[1] - tangent[1] * n[0],
    ];
    const r = radii[i];
    for (let j = 0; j < segs; j++) {
      const ph = (2 * Math.PI * j) / segs;
      const c = Math.cos(ph) * r;
      const s = Math.sin(ph) * r;
      push([
        samples[i][0] + n[0] * c + binormal[0] * s,
        samples[i][1] + n[1] * c + binormal[1] * s,
        samples[i][2] + n[2] * c + binormal[2] * s,
      ]);
    }
  }
  for (let i = 0; i < samples.length - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const j2 = (j + 1) % segs;
      const a0 = first + i * segs + j;
      const b0 = first + i * segs + j2;
      const a1 = first + (i + 1) * segs + j;
      const b1 = first + (i + 1) * segs + j2;
      quad(a0, b0, b1, a1);
    }
  }
  return { first, segs, rings: samples.length };
}

/* --------------------------------- 组装 --------------------------------- */

// 壶身：压扁的球，底部略微收进
lathe({ center: [0, 0.5, 0], a: 0.56, b: 0.44, from: 0.02, to: Math.PI - 0.02, segs: 48, rings: 26 });
// 壶盖：顶部的浅球冠
lathe({ center: [0, 0.88, 0], a: 0.3, b: 0.16, from: 0, to: Math.PI / 2, segs: 32, rings: 8 });
// 盖钮：小球
lathe({ center: [0, 1.0, 0], a: 0.08, b: 0.075, from: 0, to: Math.PI, segs: 16, rings: 10 });

// 壶嘴：从壶身右上方伸出，向上翘起并收细
{
  const samples = [];
  const radii = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = 0.36 + 0.86 * t * t * (3 - 2 * t);
    const y = 0.5 + 0.5 * t * t;
    const z = 0;
    samples.push([x, y, z]);
    radii.push(0.145 * (1 - t) + 0.055 * t);
  }
  tube(samples, radii, 16);
}

// 壶把：左侧一条回旋的管
{
  const samples = [];
  const radii = [];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = Math.PI * t;
    const x = -0.5 - 0.52 * Math.sin(ang);
    const y = 0.66 - 0.46 * (1 - Math.cos(ang)) * 0.5 - 0.1 * t;
    samples.push([x, y, 0]);
    radii.push(0.075);
  }
  tube(samples, radii, 14);
}

/* --------------------------------- 输出 --------------------------------- */

const lines = ['# teapot.obj · 由 tools/make-teapot.mjs 生成', `# ${positions.length} vertices, ${faces.length} triangles`];
for (const p of positions) lines.push(`v ${p[0].toFixed(5)} ${p[1].toFixed(5)} ${p[2].toFixed(5)}`);
for (const f of faces) lines.push(`f ${f[0] + 1} ${f[1] + 1} ${f[2] + 1}`);

const out = 'models/teapot.obj';
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, lines.join('\n') + '\n');
console.log(`${out}: ${positions.length} vertices, ${faces.length} triangles`);
