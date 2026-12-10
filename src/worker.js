// Worker 渲染端：主线程把「场景 + 相机 + 配置」发过来一次，之后只派瓦片任务。
// 渲染逻辑复用 tile.js 里的纯函数，所以主线程/Worker 两条路径的像素结果完全一致。

import { renderTile } from './tile.js';

let scene = null;
let camera = null;
let cfg = null;

self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === 'setup') {
    scene = msg.scene;
    camera = msg.camera;
    cfg = msg.cfg;
    return;
  }
  if (msg.type === 'tile') {
    const accum = renderTile(scene, camera, cfg, msg.job);
    self.postMessage(
      { type: 'done', generation: msg.generation, job: msg.job, accum },
      [accum.buffer],
    );
  }
};
