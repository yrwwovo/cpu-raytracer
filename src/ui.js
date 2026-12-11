// UI 层：负责 DOM、交互和渲染调度。渲染本身一行都不在这里写，
// 这样"改界面"和"改算法"永远不会互相牵制。

import {
  createCamera,
  orbitCamera,
  dollyCamera,
} from './camera.js';
import { LEVELS, flagsForLevel, ALL_FLAGS } from './presets.js';
import { sceneStats, materialAlbedo, rebuildScene } from './scene.js';
import { buildMesh, parseOBJ } from './obj.js';
import { bvhStats } from './bvh.js';

/** 三档常用分辨率：预览边拖边看，草稿日常调参数，成片用来截图。 */
export const QUALITY = {
  preview: { label: '预览', width: 320, height: 180, spp: 1 },
  draft: { label: '草稿', width: 960, height: 540, spp: 4 },
  final: { label: '成片', width: 1280, height: 720, spp: 16 },
  poster: { label: '海报', width: 1280, height: 720, spp: 32 },
};

const MAX_DEPTH = 5;

function byId(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 DOM 节点 #${id}`);
  return el;
}

/** 线性反照率转 CSS 颜色（粗略 sRGB，够做色块）。 */
function swatch(albedo) {
  const toByte = (v) => Math.round(Math.min(1, Math.max(0, Math.sqrt(v))) * 255);
  return `rgb(${toByte(albedo[0])}, ${toByte(albedo[1])}, ${toByte(albedo[2])})`;
}

export function mountUI({ scene, camera: initialCamera, renderer }) {
  const dom = {
    canvas: byId('view'),
    frame: byId('frame'),
    quality: byId('quality'),
    mirror: byId('mirror'),
    depth: byId('depth'),
    depthOut: byId('depthOut'),
    reflect: byId('reflect'),
    reflectOut: byId('reflectOut'),
    hardShadow: byId('hardShadow'),
    gi: byId('gi'),
    render: byId('render'),
    cancel: byId('cancel'),
    bar: byId('bar'),
    progressText: byId('progressText'),
    progressPct: byId('progressPct'),
    exposure: byId('exposure'),
    exposureOut: byId('exposureOut'),
    fov: byId('fov'),
    fovOut: byId('fovOut'),
    resetCamera: byId('resetCamera'),
    savePng: byId('savePng'),
    teapot: byId('teapot'),
    objects: byId('objects'),
    decomp: byId('decomp'),
    playAll: byId('playAll'),
    stopPlay: byId('stopPlay'),
    sceneBadge: byId('sceneBadge'),
    modeBadge: byId('modeBadge'),
    sppBadge: byId('sppBadge'),
    statFrame: byId('statFrame'),
    statSpp: byId('statSpp'),
    statRes: byId('statRes'),
    statBvh: byId('statBvh'),
    statDepth: byId('statDepth'),
    statPrims: byId('statPrims'),
    statSpeed: byId('statSpeed'),
    statEta: byId('statEta'),
    statThreads: byId('statThreads'),
    exportPng: byId('exportPng'),
    exportSequence: byId('exportSequence'),
  };

  let camera = initialCamera;
  const sceneInfo = () => {
    const stats = sceneStats(scene);
    const bvh = bvhStats(scene.bvh) || { nodes: 0, leaves: 0, depth: 0 };
    return { stats, bvh };
  };

  const state = {
    quality: 'draft',
    level: 6,
    mirror: 1,
    maxDepth: MAX_DEPTH,
    exposure: 1,
    // 三个“光照实验”开关：硬阴影 / 间接光照 / 全局反射率缩放
    hardShadow: false,
    gi: false,
    reflectScale: 1,
    live: new Set(),
    playing: false,
    dragging: false,
    dirty: true,
    seed: 1,
    frameMs: 0,
    lastPresent: 0,
    // ?noworker=1 时强制走单线程，用于对比和排障
    noWorkers: new URLSearchParams(location.search).has('noworker'),
    // ?bench=1 时渲染完成后把结果写进 document.title，方便无头浏览器抓取
    bench: new URLSearchParams(location.search).has('bench'),
  };

  /* ----------------------------- 物体列表 ----------------------------- */
  function buildObjects() {
    const frag = document.createDocumentFragment();
    scene.objects.forEach((object, index) => {
      const material = scene.materials[object.material] ?? {};
      const albedo =
        material.type === 'checker'
          ? [0.35, 0.35, 0.35]
          : (material.albedo ?? [0.5, 0.5, 0.5]);
      const row = document.createElement('div');
      row.className = 'obj';
      row.title = '点击让相机对准该物体';
      const meta =
        object.type === 'sphere'
          ? `r ${object.radius}`
          : object.type === 'box'
            ? '12 三角'
            : object.type === 'mesh'
              ? `${object.tris.length} 三角`
              : '无限平面';
      row.innerHTML = `<i class="dot" style="background:${swatch(albedo)}"></i>
        <span>${object.name}</span><span class="meta">${meta}</span>`;
      row.addEventListener('click', () => {
        if (object.type === 'sphere' || object.type === 'box') camera.target = [...object.center];
        else if (object.type === 'mesh') {
          camera.target = [object.center[0], Math.max(0.4, object.radius * 0.6), object.center[2]];
        } else camera.target = [0, 0.4, 0];
        camera.distance =
          object.type === 'plane'
            ? 6
            : object.type === 'mesh'
              ? Math.max(2.0, object.radius * 3.2)
              : Math.max(2.2, object.radius ?? 1);
        requestPreview();
      });
      frag.appendChild(row);
    });
    dom.objects.replaceChildren(frag);
  }

  /* ----------------------------- 光照分解 ----------------------------- */
  function buildDecomp() {
    const frag = document.createDocumentFragment();
    for (const item of LEVELS) {
      const row = document.createElement('div');
      row.className = 'item';
      row.dataset.level = String(item.level);
      row.innerHTML = `
        <span class="num">${item.level}</span>
        <span class="name">${item.name}<small>${item.hint}</small></span>
        <button class="small ghost" data-act="show" title="只显示这一档">看</button>
        <label class="live" title="实时叠加进当前画面">
          <input type="checkbox" data-act="live" />
          实时
        </label>`;
      row.querySelector('[data-act="show"]').addEventListener('click', (event) => {
        event.stopPropagation();
        setLevel(item.level);
      });
      row.querySelector('input').addEventListener('change', (event) => {
        if (event.target.checked) state.live.add(item.level);
        else state.live.delete(item.level);
        render({ quality: state.quality });
      });
      frag.appendChild(row);
    }
    dom.decomp.replaceChildren(frag);
  }

  /* ----------------------------- OBJ 模型 ----------------------------- */
  // 运行时加载 models/teapot.obj：解析成三角形图元，作为一个普通物体塞进场景，
  // 之后走同一条求交/BVH/着色路径——"加载模型"与"渲染"没有任何特殊分支。
  const TEAPOT_NAME = '茶壶（OBJ）';
  let teapotLoading = false;

  async function loadTeapot() {
    if (scene.objects.some((object) => object.type === 'mesh')) return;
    teapotLoading = true;
    dom.progressText.textContent = '加载模型…';
    try {
      const response = await fetch('./models/teapot.obj');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed = parseOBJ(await response.text());
      const { object } = buildMesh(parsed, {
        name: TEAPOT_NAME,
        material: 5,
        center: [-2.8, 0, -1.0],
        size: 0.95,
      });
      scene.objects.push(object);
      rebuildScene(scene);
      // 模型放在场景边缘，加载后顺手把相机对准它，演示时一眼能看到
      camera.target = [object.center[0], 0.5, object.center[2]];
      camera.distance = 2.0;
      refreshSceneInfo();
      buildObjects();
    } finally {
      teapotLoading = false;
    }
  }

  function unloadTeapot() {
    const before = scene.objects.length;
    scene.objects = scene.objects.filter((object) => object.type !== 'mesh');
    if (scene.objects.length === before) return;
    rebuildScene(scene);
    refreshSceneInfo();
    buildObjects();
  }

  function refreshSceneInfo() {
    const { stats, bvh } = sceneInfo();
    dom.sceneBadge.textContent = `${stats.objects} 物体 · ${stats.spheres} 球 · ${stats.triangles} 三角`;
    dom.statBvh.textContent = `${bvh.nodes} / ${bvh.leaves}`;
    dom.statDepth.textContent = String(bvh.depth);
    dom.statPrims.textContent = `${stats.spheres} + ${stats.triangles}`;
  }

  function effectiveFlags() {    let flags;
    if (state.live.size === 0) {
      flags = { ...flagsForLevel(state.level) };
    } else {
      flags = { ...ALL_FLAGS };
      for (const key of Object.keys(ALL_FLAGS)) {
        flags[key] = [...state.live].some((level) => flagsForLevel(level)[key]);
      }
    }
    // 实验开关与档位正交：硬阴影、间接光照、反射率缩放都在这层叠加。
    flags.hardShadow = state.hardShadow;
    flags.gi = state.gi;
    flags.reflectScale = state.reflectScale;
    return flags;
  }

  function setLevel(level) {
    state.level = level;
    for (const row of dom.decomp.children) {
      row.classList.toggle('active', Number(row.dataset.level) === level);
    }
    render({ quality: state.quality });
  }

  /* ----------------------------- 渲染调度 ----------------------------- */
  function snapshotCamera() {
    return { ...camera, target: [...camera.target] };
  }

  // 瓦片 32/64：小图 32 让进度条更顺；成品/海报把块放大到 64，消息数少四倍，
  // Worker 模式下省掉大量 postMessage 往返。（早期按 spp 缩到 16/8，反而被消息开销拖慢。）
  function tileSizeFor(spp) {
    return spp >= 16 ? 64 : 32;
  }

  function render(options = {}) {
    const quality = options.quality ?? state.quality;
    const preset = QUALITY[quality];
    const spp = Math.max(1, Math.round(preset.spp * state.mirror));
    const previousQuality = state.quality;
    state.quality = quality;
    state.seed += 1;

    renderer.setExposure(state.exposure);
    renderer.request(scene, snapshotCamera(), {
      width: preset.width,
      height: preset.height,
      spp,
      flags: effectiveFlags(),
      maxDepth: state.maxDepth,
      exposure: state.exposure,
      seed: state.seed,
      tileSize: tileSizeFor(spp),
      noWorkers: state.noWorkers,
    });

    dom.modeBadge.textContent = `${preset.label} · ${preset.width}×${preset.height}`;
    dom.sppBadge.textContent = `0 / ${spp} spp`;
    dom.bar.style.width = '0%';
    dom.progressPct.textContent = '0%';
    dom.progressText.textContent = '渲染中…';
    if (options.transient) state.quality = previousQuality;
    ensureLoop();
  }

  let previewTimer = 0;
  function requestPreview() {
    if (previewTimer) return;
    previewTimer = setTimeout(() => {
      previewTimer = 0;
      render({ quality: 'preview' });
    }, 80);
  }

  /* ----------------------------- 主循环 ----------------------------- */
  let running = false;
  function ensureLoop() {
    if (running) return;
    running = true;
    requestAnimationFrame(loop);
  }

  function loop(now) {
    running = false;
    const info = renderer.stats();
    if (!info.active) {
      if (info.done && info.spp > 0) {
        dom.progressText.textContent = '完成';
        dom.progressPct.textContent = '100%';
        dom.bar.style.width = '100%';
        maybeFinishExport();
      }
      updateStats(info);
      if (info.done && state.bench) {
        const speed = info.samples / Math.max(1, info.elapsed / 1000);
        document.title = `BENCH ${(info.elapsed / 1000).toFixed(2)}s ${info.width}x${info.height}@${info.spp}spp workers=${info.workers} ${(speed / 1e6).toFixed(2)}Msps`;
      }
      if (state.playing) scheduleSequenceStep();
      return;
    }

    const started = performance.now();
    const result = renderer.tick(state.dragging ? 8 : 14);
    state.frameMs = performance.now() - started;
    // 色调映射要遍历整张图，别每帧都做：约 20fps 刷新一次，收尾时补一张
    if (result.worked && (result.done || now - state.lastPresent > 45)) {
      renderer.present();
      state.lastPresent = now;
    }
    updateProgress(result);
    updateStats(renderer.stats());
    requestAnimationFrame(loop);
  }

  function updateProgress(result) {
    const pct = Math.round(result.progress * 100);
    dom.bar.style.width = `${pct}%`;
    dom.progressPct.textContent = `${pct}%`;
    const info = renderer.stats();
    const done = info.samples / Math.max(1, info.width * info.height);
    dom.progressText.textContent = `${(info.elapsed / 1000).toFixed(1)}s`;
    dom.sppBadge.textContent = `${done.toFixed(2)} / ${info.spp} spp`;
  }

  function updateStats(info) {
    if (!info || !info.spp) return;
    const pixels = Math.max(1, info.width * info.height);
    const done = info.samples / pixels;
    dom.statFrame.textContent = info.done ? '—' : `${state.frameMs.toFixed(1)} ms`;
    dom.statSpp.textContent = `${done.toFixed(2)} / ${info.spp}`;
    dom.statRes.textContent = `${info.width} × ${info.height}`;
    dom.statThreads.textContent = info.workers > 0 ? `${info.workers} 个 Worker` : '单线程';
    if (info.elapsed > 80) {
      const speed = info.samples / (info.elapsed / 1000);
      dom.statSpeed.textContent = `${(speed / 1e6).toFixed(2)} M 样本/秒`;
      const remain = speed > 0 ? (pixels * info.spp - info.samples) / speed : 0;
      dom.statEta.textContent = info.done ? '—' : `${remain.toFixed(1)} s`;
    }
  }

  /* ----------------------------- 导出 ----------------------------- */
  let pending = null;

  function downloadCanvas(name, canvas = dom.canvas) {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }, 'image/png');
  }

  function waitForDone() {
    return new Promise((resolve) => {
      const check = () => {
        const info = renderer.stats();
        if (!info.active) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });
  }

  function maybeFinishExport() {
    if (!pending) return;
    const job = pending;
    pending = null;
    if (job.kind === 'png') downloadCanvas(`raytrace-1280x720.png`);
    if (job.kind === 'shot') downloadCanvas(`raytrace-level${job.level}.png`);
    if (job.next) job.next();
  }

  async function exportSequence() {
    if (state.playing) return;
    state.playing = true;
    const original = state.level;
    for (const item of LEVELS) {
      if (!state.playing) break;
      state.level = item.level;
      for (const row of dom.decomp.children) {
        row.classList.toggle('active', Number(row.dataset.level) === item.level);
      }
      render({ quality: 'draft' });
      await waitForDone();
      downloadCanvas(`raytrace-level${item.level}.png`);
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    state.playing = false;
    state.level = original;
    for (const row of dom.decomp.children) {
      row.classList.toggle('active', Number(row.dataset.level) === original);
    }
    render({ quality: 'draft' });
  }

  /* ----------------------------- 逐档演示 ----------------------------- */
  let sequence = null;

  function playAll() {
    if (sequence) return;
    const order = LEVELS.map((item) => item.level);
    let index = 0;
    state.playing = true;
    const step = () => {
      if (!sequence) return;
      if (index >= order.length) {
        stopPlay();
        return;
      }
      setLevel(order[index]);
      index += 1;
      sequence.timer = setTimeout(step, 2600);
    };
    sequence = { timer: 0 };
    step();
  }

  function stopPlay() {
    state.playing = false;
    if (sequence) {
      clearTimeout(sequence.timer);
      sequence = null;
    }
    if (dom.playAll) dom.playAll.classList.remove('on');
  }

  // 逐档演示里的“等渲染完再等 2.6s”由 loop() 的 scheduleSequenceStep 兜底
  function scheduleSequenceStep() {
    /* 由 playAll 的定时器驱动，这里留空避免重复触发 */
  }

  /* ----------------------------- 交互 ----------------------------- */
  let pointer = null;

  dom.frame.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pointer = { x: event.clientX, y: event.clientY };
    state.dragging = true;
    dom.frame.classList.add('dragging');
    dom.frame.setPointerCapture(event.pointerId);
  });

  dom.frame.addEventListener('pointermove', (event) => {
    if (!pointer) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer = { x: event.clientX, y: event.clientY };
    if (Math.abs(dx) + Math.abs(dy) < 1) return;
    orbitCamera(camera, dx, dy);
    state.dirty = true;
    requestPreview();
  });

  const endDrag = () => {
    if (!pointer) return;
    pointer = null;
    state.dragging = false;
    dom.frame.classList.remove('dragging');
    render({ quality: state.quality });
  };
  dom.frame.addEventListener('pointerup', endDrag);
  dom.frame.addEventListener('pointercancel', endDrag);

  dom.frame.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      dollyCamera(camera, event.deltaY);
      requestPreview();
    },
    { passive: false },
  );

  window.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if (event.key === 'Tab') {
      event.preventDefault();
      document.body.classList.toggle('focus');
    } else if (event.key === 'p' || event.key === 'P') {
      downloadCanvas(`raytrace-${Date.now()}.png`);
    } else if (event.key >= '1' && event.key <= '6') {
      setLevel(Number(event.key));
    }
  });

  /* ----------------------------- 控件绑定 ----------------------------- */
  dom.quality.addEventListener('change', () => render({ quality: dom.quality.value }));

  dom.mirror.addEventListener('change', () => {
    state.mirror = Number(dom.mirror.value);
    render({ quality: state.quality });
  });

  // 递归深度：0 = 只算直接光照，5 = 全反射/折射。拖动时先出预览，松手再按当前档位出图。
  let depthTimer = 0;
  dom.depth.addEventListener('input', () => {
    state.maxDepth = Number(dom.depth.value);
    dom.depthOut.textContent = String(state.maxDepth);
    if (depthTimer) clearTimeout(depthTimer);
    depthTimer = setTimeout(() => {
      depthTimer = 0;
      render({ quality: 'preview', transient: true });
    }, 120);
  });
  dom.depth.addEventListener('change', () => {
    if (depthTimer) clearTimeout(depthTimer);
    depthTimer = 0;
    // 键盘改值/程序改值时不一定有 input 事件，这里再同步一次读数
    state.maxDepth = Number(dom.depth.value);
    dom.depthOut.textContent = String(state.maxDepth);
    render({ quality: state.quality });
  });

  dom.render.addEventListener('click', () => render({ quality: dom.quality.value }));

  // 光照实验：反射率缩放拖动时出预览，松手按当前档位重渲；硬阴影与间接光照是开关，直接重渲。
  let reflectTimer = 0;
  dom.reflect.addEventListener('input', () => {
    state.reflectScale = Number(dom.reflect.value);
    dom.reflectOut.textContent = `×${state.reflectScale.toFixed(2)}`;
    if (reflectTimer) clearTimeout(reflectTimer);
    reflectTimer = setTimeout(() => {
      reflectTimer = 0;
      render({ quality: 'preview', transient: true });
    }, 140);
  });
  dom.reflect.addEventListener('change', () => {
    if (reflectTimer) clearTimeout(reflectTimer);
    reflectTimer = 0;
    state.reflectScale = Number(dom.reflect.value);
    dom.reflectOut.textContent = `×${state.reflectScale.toFixed(2)}`;
    render({ quality: state.quality });
  });

  dom.hardShadow.addEventListener('change', () => {
    state.hardShadow = dom.hardShadow.checked;
    render({ quality: state.quality });
  });

  dom.gi.addEventListener('change', () => {
    state.gi = dom.gi.checked;
    render({ quality: state.quality });
  });

  dom.cancel.addEventListener('click', () => {
    renderer.abort();
    dom.progressText.textContent = '已取消';
    dom.progressPct.textContent = '—';
  });

  // 茶壶：勾选时异步拉取 OBJ，取消时从场景里移除并重建 BVH。
  dom.teapot.addEventListener('change', async () => {
    if (teapotLoading) return;
    dom.teapot.disabled = true;
    try {
      if (dom.teapot.checked) await loadTeapot();
      else unloadTeapot();
      dom.progressText.textContent = '就绪';
      render({ quality: state.quality });
    } catch (error) {
      dom.teapot.checked = false;
      dom.progressText.textContent = '模型加载失败';
      console.error('[rt] 加载 OBJ 失败', error);
    } finally {
      dom.teapot.disabled = false;
    }
  });

  dom.exposure.addEventListener('input', () => {
    state.exposure = Number(dom.exposure.value);
    dom.exposureOut.textContent = state.exposure.toFixed(2);
    renderer.setExposure(state.exposure);
    renderer.present();
  });

  dom.fov.addEventListener('input', () => {
    camera.fovY = Number(dom.fov.value);
    dom.fovOut.textContent = `${camera.fovY}°`;
    requestPreview();
  });

  dom.resetCamera.addEventListener('click', () => {
    camera = createCamera(scene.camera);
    dom.fov.value = String(camera.fovY);
    dom.fovOut.textContent = `${camera.fovY}°`;
    render({ quality: state.quality });
  });

  dom.savePng.addEventListener('click', () => downloadCanvas(`raytrace-${Date.now()}.png`));

  dom.exportPng.addEventListener('click', () => {
    pending = { kind: 'png' };
    render({ quality: 'final' });
  });

  dom.exportSequence.addEventListener('click', () => {
    exportSequence().catch((error) => console.error(error));
  });

  dom.playAll.addEventListener('click', () => {
    dom.playAll.classList.add('on');
    playAll();
  });
  dom.stopPlay.addEventListener('click', stopPlay);

  /* ----------------------------- 初始化 ----------------------------- */
  refreshSceneInfo();
  dom.fov.value = String(camera.fovY);
  dom.fovOut.textContent = `${camera.fovY}°`;

  buildObjects();
  buildDecomp();
  setLevel(state.level);

  // 相机状态暴露给调试（控制台里可以直接看）
  return {
    get camera() {
      return camera;
    },
    render,
    setLevel,
  };
}
