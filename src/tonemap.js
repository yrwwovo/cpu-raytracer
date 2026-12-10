// 色调映射：曝光 → ACES 近似曲线 → gamma 编码 → 8 位。
// 线性 HDR 直接截断会丢失高光层次，这一步是把“物理亮度”变成“好看的图”的关键。

export function acesFilm(x) {
  const a = x * (2.51 * x + 0.03);
  const b = x * (2.43 * x + 0.59) + 0.14;
  return Math.min(1, Math.max(0, a / b));
}

export function toSRGB(x) {
  const c = Math.min(1, Math.max(0, x));
  return Math.pow(c, 1 / 2.2);
}

/** 单通道编码为 0–255 的整数，避免逐像素分配数组。 */
export function encodeChannel(value, exposure) {
  return Math.round(toSRGB(acesFilm(value * exposure)) * 255);
}

export function tonemapRGB(r, g, b, exposure) {
  return [encodeChannel(r, exposure), encodeChannel(g, exposure), encodeChannel(b, exposure)];
}

/** 线性值 → 0–1 的显示值（浮点），用于导出或调试。 */
export function displayValue(value, exposure) {
  return toSRGB(acesFilm(value * exposure));
}

/**
 * 曝光固定的查表编码器：把 [0, maxValue] 的线性值预先算成 0–255。
 * present() 每帧要处理几十万像素、三次幂运算，查表能省掉绝大部分 pow。
 */
export function createEncoder(exposure, size = 8192, maxValue = 8) {
  const lut = new Uint8ClampedArray(size + 1);
  for (let i = 0; i <= size; i++) {
    lut[i] = Math.round(toSRGB(acesFilm((i / size) * maxValue * exposure)) * 255);
  }
  return { lut, size, scale: size / maxValue, maxValue };
}
