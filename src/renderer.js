// 渐进式渲染器：把画面切成瓦片，按 pass 主序排队，每帧只花固定预算，
// 所以界面不会卡死，而且第一遍结束后就能看到整幅（带噪点）的图像。
//
// 两种后端：
//   1) Worker 池（默认）：瓦片丢给多个 Worker 并行，主线程只做累积与成像；
//   2) 单线程：Web Worker 不可用（file://、老浏览器）或 Worker 出错时自动回退。
// 两条路径共用 tile.js 的 renderTile，像素结果完全一致。

import { buildTileJobs, renderTile } from './tile.js';
import { createEncoder } from './tonemap.js';

const WORKER_IDLE_TIMEOUT_MS = 4000;
// 每个 Worker 同时挂在途的瓦片数。只挂 1 块时，一帧 8 块、等消息往返，
// 加速比会被延迟吃掉；挂满 4 块才能让 Worker 真正跑满。
const MAX_IN_FLIGHT = 4;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const state = {
    current: null,
    generation: 0,
    imageData: null,
    encoder: null,
    encoderExposure: null,
    pool: null,
    poolFailed: false,
    lastCompleted: 0,
    lastResultAt: 0,
  };

  /* --------------------------- Worker 池 --------------------------- */

  function failPool() {
    if (!state.pool) return;
    for (const slot of state.pool) {
      try {
        slot.worker.terminate();
      } catch {
        /* 已死掉的 Worker 直接忽略 */
      }
    }
    state.pool = null;
    state.poolFailed = true;
    // 已经派出去但没回来的瓦片重置成待渲染，交给单线程补上
    const current = state.current;
    if (current) {
      for (const job of current.jobs) if (job.state === 'inflight') job.state = 'idle';
      current.cursor = 0;
      current.syncCursor = 0;
    }
  }

  function ensurePool() {
    if (state.pool) return state.pool;
    if (state.poolFailed) return null;
    if (typeof Worker === 'undefined') {
      state.poolFailed = true;
      return null;
    }
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    const count = Math.max(1, Math.min(8, cores - 1));
    const slots = [];
    for (let i = 0; i < count; i++) {
      try {
        const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        const slot = { worker, inflight: 0 };
        worker.onmessage = (event) => onWorkerMessage(slot, event.data);
        worker.onerror = () => failPool();
        slots.push(slot);
      } catch {
        break;
      }
    }
    if (slots.length === 0) {
      state.poolFailed = true;
      return null;
    }
    if (globalThis.__RT_DEBUG__) console.log('[rt] pool created', slots.length);
    state.pool = slots;
    return slots;
  }

  function onWorkerMessage(slot, msg) {
    const current = state.current;
    if (globalThis.__RT_DEBUG__) console.log('[rt] msg', msg.type, 'gen', msg.generation, 'cur', current?.generation);
    if (!current || msg.generation !== current.generation) {
      // 上一轮渲染的迟到结果：直接丢弃。注意不要动 slot.busy，
      // 它上面可能已经排了新任务。
      return;
    }
    if (msg.type !== 'done') return;
    slot.inflight = Math.max(0, slot.inflight - 1);
    state.lastResultAt = now();
    accumulate(msg.accum, msg.job);
    current.completed += 1;
    if (current.completed >= current.jobs.length) current.done = true;
  }

  /** 取下一个待渲染瓦片（按 pass 主序，跳过已完成/在途的）。 */
  function nextJob(current) {
    const jobs = current.jobs;
    while (current.cursor < jobs.length) {
      const job = jobs[current.cursor];
      current.cursor += 1;
      if (job.state === 'idle') {
        job.state = 'inflight';
        return job;
      }
    }
    return null;
  }

  /* ----------------------------- 渲染请求 ----------------------------- */

  function request(scene, camera, options) {
    const width = Math.max(1, Math.round(options.width));
    const height = Math.max(1, Math.round(options.height));
    const spp = Math.max(1, Math.round(options.spp));

    state.generation += 1;
    canvas.width = width;
    canvas.height = height;
    state.imageData = ctx.createImageData(width, height);

    const cfg = {
      width,
      height,
      spp,
      flags: options.flags,
      maxDepth: options.maxDepth,
      seed: options.seed ?? 0x5eed,
    };

    state.current = {
      generation: state.generation,
      scene,
      camera,
      width,
      height,
      spp,
      flags: options.flags,
      maxDepth: options.maxDepth,
      exposure: options.exposure ?? 1,
      seed: cfg.seed,
      accum: new Float32Array(width * height * 3),
      counts: new Uint16Array(width * height),
      jobs: buildTileJobs(width, height, spp, options.tileSize ?? 32).map((job) => ({
        ...job,
        state: 'idle',
      })),
      cursor: 0,
      syncCursor: 0,
      completed: 0,
      samples: 0,
      startedAt: now(),
      elapsed: 0,
      done: false,
    };
    state.lastCompleted = 0;
    state.lastResultAt = now();

    if (options.noWorkers) {
      // 调试/对比用：强制单线程
      state.poolFailed = true;
    }
    const pool = options.noWorkers ? null : ensurePool();
    if (pool) {
      for (const slot of pool) {
        slot.inflight = 0;
        slot.worker.postMessage({
          type: 'setup',
          generation: state.generation,
          scene,
          camera,
          cfg,
        });
      }
    }

    ctx.fillStyle = '#06080c';
    ctx.fillRect(0, 0, width, height);
    return state.current;
  }

  function accumulate(data, tile) {
    const { width, accum, counts } = state.current;
    let o = 0;
    for (let py = 0; py < tile.h; py++) {
      const row = (tile.y + py) * width + tile.x;
      for (let px = 0; px < tile.w; px++) {
        const idx = row + px;
        accum[idx * 3] += data[o++];
        accum[idx * 3 + 1] += data[o++];
        accum[idx * 3 + 2] += data[o++];
        counts[idx] += 1;
      }
    }
    state.current.samples += tile.w * tile.h;
  }

  /** 在给定毫秒预算内尽量多渲几块，返回本帧是否推进了画面。 */
  function tick(budgetMs = 12) {
    const current = state.current;
    if (!current || current.done) return { worked: false, done: true, progress: 1 };

    const start = now();
    const pool = ensurePool();

    if (pool) {
      // 每个 Worker 允许同时挂多块：一帧只派一块会让流水线等消息来回，
      // 加速比永远停在 1.x。这里把在途队列喂满，Worker 之间自然形成负载均衡。
      for (const slot of pool) {
        while (slot.inflight < MAX_IN_FLIGHT) {
          const job = nextJob(current);
          if (!job) break;
          slot.inflight += 1;
          slot.worker.postMessage({
            type: 'tile',
            generation: current.generation,
            job: { x: job.x, y: job.y, w: job.w, h: job.h, pass: job.pass },
          });
        }
      }
      // Worker 卡死（例如被系统挂起）时退化成单线程，别让进度条永远停着
      const busy = pool.some((slot) => slot.inflight > 0);
      if (busy && now() - state.lastResultAt > WORKER_IDLE_TIMEOUT_MS) failPool();
    } else {
      const jobs = current.jobs;
      let worked = false;
      while (current.syncCursor < jobs.length) {
        const job = jobs[current.syncCursor];
        current.syncCursor += 1;
        if (job.state === 'done') continue;
        job.state = 'done';
        const data = renderTile(current.scene, current.camera, current, job);
        accumulate(data, job);
        current.completed += 1;
        worked = true;
        if (now() - start >= budgetMs) break;
      }
      if (worked && current.completed >= jobs.length) current.done = true;
    }

    current.elapsed = now() - current.startedAt;
    if (current.completed >= current.jobs.length) current.done = true;

    const worked = current.completed !== state.lastCompleted;
    state.lastCompleted = current.completed;

    return {
      worked,
      done: current.done,
      progress: current.jobs.length === 0 ? 1 : current.completed / current.jobs.length,
    };
  }

  /** 把累积缓冲色调映射后写到 canvas。 */
  function present() {
    const current = state.current;
    if (!current || !state.imageData) return;

    // 曝光不变时复用查表；曝光一变就重建（8193 次 pow，可以忽略）
    if (!state.encoder || state.encoderExposure !== current.exposure) {
      state.encoder = createEncoder(current.exposure);
      state.encoderExposure = current.exposure;
    }
    const { lut, size, scale } = state.encoder;
    const last = size - 1;

    const { width, height, accum, counts } = current;
    const pixels = state.imageData.data;
    for (let i = 0, j = 0; i < width * height; i++, j += 4) {
      const n = counts[i];
      if (n === 0) {
        pixels[j] = 6;
        pixels[j + 1] = 8;
        pixels[j + 2] = 12;
        pixels[j + 3] = 255;
        continue;
      }
      const inv = 1 / n;
      for (let c = 0; c < 3; c++) {
        let idx = ((accum[i * 3 + c] * inv) * scale) | 0;
        if (idx < 0) idx = 0;
        else if (idx > last) idx = last;
        pixels[j + c] = lut[idx];
      }
      pixels[j + 3] = 255;
    }
    ctx.putImageData(state.imageData, 0, 0);
  }

  /** 中止当前渲染（保留已经累积的画面）。 */
  function abort() {
    if (state.current) {
      state.current.jobs = [];
      state.current.cursor = 0;
      state.current.syncCursor = 0;
      state.current.completed = 0;
      state.current.done = true;
      state.generation += 1; // 让在途 Worker 结果作废
    }
  }

  /** 只改曝光时不必重新采样，重算一遍映射即可。 */
  function setExposure(exposure) {
    if (state.current) state.current.exposure = exposure;
  }

  function stats() {
    const current = state.current;
    if (!current) {
      return { active: false, width: 0, height: 0, spp: 0, samples: 0, elapsed: 0, done: true, progress: 0, workers: 0 };
    }
    return {
      active: !current.done,
      width: current.width,
      height: current.height,
      spp: current.spp,
      samples: current.samples,
      elapsed: current.elapsed,
      done: current.done,
      progress: current.jobs.length === 0 ? 1 : current.completed / current.jobs.length,
      workers: state.pool ? state.pool.length : 0,
    };
  }

  function currentConfig() {
    return state.current;
  }

  return { request, tick, present, setExposure, stats, currentConfig, abort };
}
