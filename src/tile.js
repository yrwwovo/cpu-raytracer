// 渲染一块瓦片：对块内每个像素、每个采样计算颜色。
// 纯函数，不碰 DOM，主线程与 Worker 共用同一份实现（保证结果一致）。

import { rayGenerator } from './camera.js';
import { hash32, mulberry32 } from './math.js';
import { trace } from './shade.js';

/**
 * @param scene   场景
 * @param camera  相机
 * @param cfg     { width, height, spp, flags, maxDepth, seed }
 * @param tile    { x, y, w, h, pass }  pass 即“第几次采样”
 * @returns Float32Array，长度 w*h*3，为这一遍采样的颜色和
 */
export function renderTile(scene, camera, cfg, tile) {
  const { width, height, spp, flags, maxDepth, seed } = cfg;
  const { x, y, w, h, pass } = tile;
  const out = new Float32Array(w * h * 3);
  const rayAt = rayGenerator(camera, width / height);

  // 分层抖动：spp 是完全平方数时，把第 pass 次采样固定到对应子格，
  // 否则退化为纯随机抖动（仍是无偏的蒙特卡洛估计）。
  const grid = Math.max(1, Math.round(Math.sqrt(spp)));
  const stratified = grid * grid === spp;
  const cellX = pass % grid;
  const cellY = Math.floor(pass / grid);

  let o = 0;
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const X = x + px;
      const Y = y + py;
      const rng = mulberry32(hash32(X, Y, pass, seed));
      let jx = rng();
      let jy = rng();
      if (stratified) {
        jx = (cellX + jx) / grid;
        jy = (cellY + jy) / grid;
      }
      const ray = rayAt((X + jx) / width, (Y + jy) / height);
      const color = trace(scene, ray, 0, flags, maxDepth, rng);
      out[o++] = color[0];
      out[o++] = color[1];
      out[o++] = color[2];
    }
  }
  return out;
}

/** 把瓦片切分成按 pass 主序排队的任务列表：先完成第 0 遍，全图就有 1spp 可看。 */
export function buildTileJobs(width, height, spp, tileSize = 32) {
  const jobs = [];
  for (let pass = 0; pass < spp; pass++) {
    for (let y = 0; y < height; y += tileSize) {
      for (let x = 0; x < width; x += tileSize) {
        jobs.push({
          x,
          y,
          w: Math.min(tileSize, width - x),
          h: Math.min(tileSize, height - y),
          pass,
        });
      }
    }
  }
  return jobs;
}
