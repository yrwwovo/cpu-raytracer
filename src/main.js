// 入口：把场景、相机、渲染器和 UI 拼起来，并注册一个全局错误提示——
// 答辩现场最怕"白屏无提示"，所以任何异常都直接显示在画面上。

import { createScene } from './scene.js';
import { createCamera } from './camera.js';
import { createRenderer } from './renderer.js';
import { mountUI } from './ui.js';

function showFatal(message) {
  const el = document.getElementById('progressText');
  if (el) {
    el.textContent = `出错了：${message}`;
    el.style.color = '#ff7a7a';
  }
  console.error(message);
}

window.addEventListener('error', (event) => showFatal(event.message));
window.addEventListener('unhandledrejection', (event) => showFatal(String(event.reason)));

try {
  const scene = createScene();
  const camera = createCamera(scene.camera);
  const renderer = createRenderer(document.getElementById('view'));
  const ui = mountUI({ scene, camera, renderer });

  // 控制台里可以直接改参数：app.scene.materials[1].reflectivity = 0.2
  window.app = { scene, camera, renderer, ui };
  document.getElementById('sceneBadge').textContent += ' · 就绪';
} catch (error) {
  showFatal(error instanceof Error ? error.message : String(error));
}
