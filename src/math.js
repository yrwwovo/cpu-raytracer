// 三维向量与随机数工具。
// 场景规模很小，统一用 [x, y, z] 数组表示向量，牺牲一点性能换取可读性。

export function vec(x = 0, y = 0, z = 0) {
  return [x, y, z];
}

export function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

/** 逐分量相乘，用于颜色与反照率。 */
export function mulv(a, b) {
  return [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
}

export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function length(a) {
  return Math.sqrt(dot(a, a));
}

export function normalize(a) {
  const len = length(a);
  return len > 0 ? [a[0] / len, a[1] / len, a[2] / len] : [0, 0, 0];
}

export function negate(a) {
  return [-a[0], -a[1], -a[2]];
}

/** 镜面反射：R = D − 2(D·N)N，D 为入射方向，N 为单位法线。 */
export function reflect(d, n) {
  const k = 2 * dot(d, n);
  return [d[0] - k * n[0], d[1] - k * n[1], d[2] - k * n[2]];
}

/**
 * 折射：n 朝向入射侧，eta = n1 / n2。
 * 返回 null 表示发生全内反射。
 */
export function refract(d, n, eta) {
  const cosI = -dot(d, n);
  const sin2T = eta * eta * (1 - cosI * cosI);
  if (sin2T > 1) return null;
  const cosT = Math.sqrt(1 - sin2T);
  return [
    eta * d[0] + (eta * cosI - cosT) * n[0],
    eta * d[1] + (eta * cosI - cosT) * n[1],
    eta * d[2] + (eta * cosI - cosT) * n[2],
  ];
}

export function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** mulberry32：小而快的确定性随机数发生器，返回 [0, 1)。 */
export function mulberry32(seed) {
  let t = seed >>> 0;
  return function random() {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = t;
    r = Math.imul(r ^ (r >>> 15), r | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** 由像素坐标与采样序号派生种子，保证逐像素可重现且与调度顺序无关。 */
export function hash32(x, y, s, seed) {
  let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b) ^ Math.imul(s, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}
