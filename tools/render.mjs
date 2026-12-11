// 离线渲染：不依赖浏览器，用 node:zlib 手写 PNG，把渲染管线跑通并出图。
// 用途一：验证渲染与 DOM 解耦；用途二：调参时快速出小图；用途三：当测试夹具。

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

import { createScene, sceneStats, rebuildScene } from '../src/scene.js';
import { createCamera } from '../src/camera.js';
import { buildMesh, parseOBJ } from '../src/obj.js';
import { renderTile } from '../src/tile.js';
import { tonemapRGB } from '../src/tonemap.js';
import { ALL_FLAGS, flagsForLevel } from '../src/presets.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const body = token.slice(2);
    const eq = body.indexOf('=');
    const asText = (key) => key === 'out' || key === 'obj';
    if (eq >= 0) {
      const key = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      args[key] = asText(key) ? raw : Number(raw);
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      const raw = argv[++i];
      args[body] = asText(body) ? raw : Number(raw);
    } else {
      args[body] = true;
    }
  }
  return args;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** 24 位真彩色 PNG（无滤波），足够承载渲染结果。 */
export function encodePNG(width, height, rgb) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3 + 1;
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: none
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * stride + 1);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const width = args.width ?? 640;
  const height = args.height ?? 360;
  const spp = args.spp ?? 8;
  const maxDepth = args.depth ?? 5;
  const level = args.level ?? 6;
  const exposure = args.exposure ?? 1;
  const out = args.out ?? 'preview.png';
  const flags = level === 0 ? { ...ALL_FLAGS } : { ...flagsForLevel(level) };
  // 与界面上的三个实验开关对应：硬阴影 / 间接光照 / 反射率缩放
  if (args.hard) flags.hardShadow = true;
  if (args.gi) flags.gi = true;
  if (args.reflect !== undefined) flags.reflectScale = args.reflect;

  const scene = createScene();
  // 可选：把 OBJ 网格加进场景（与界面里勾选"茶壶模型"等价）
  if (args.obj) {
    const text = readFileSync(String(args.obj), 'utf8');
    const { object } = buildMesh(parseOBJ(text), {
      name: '茶壶（OBJ）',
      material: 5,
      center: [-2.8, 0, -1.0],
      size: 0.95,
    });
    scene.objects.push(object);
    rebuildScene(scene);
  }
  const camera = createCamera(scene.camera);
  if (args.yaw !== undefined) camera.yaw = args.yaw;
  if (args.pitch !== undefined) camera.pitch = args.pitch;
  if (args.dist !== undefined) camera.distance = args.dist;
  if (args.tx !== undefined) camera.target[0] = args.tx;
  if (args.ty !== undefined) camera.target[1] = args.ty;
  if (args.tz !== undefined) camera.target[2] = args.tz;
  const cfg = { width, height, spp, flags, maxDepth, seed: 1 };

  const accum = new Float64Array(width * height * 3);
  const started = performance.now();
  for (let pass = 0; pass < spp; pass++) {
    const data = renderTile(scene, camera, cfg, { x: 0, y: 0, w: width, h: height, pass });
    for (let i = 0; i < data.length; i++) accum[i] += data[i];
    const t = performance.now();
    process.stdout.write(`\rpass ${pass + 1}/${spp}  ${(t - started).toFixed(0)}ms   `);
  }
  const elapsed = performance.now() - started;
  process.stdout.write('\n');

  const rgb = Buffer.alloc(width * height * 3);
  let brightness = 0;
  let nan = 0;
  for (let i = 0; i < width * height; i++) {
    const r = accum[i * 3] / spp;
    const g = accum[i * 3 + 1] / spp;
    const b = accum[i * 3 + 2] / spp;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) nan++;
    const encoded = tonemapRGB(r, g, b, exposure);
    rgb[i * 3] = encoded[0];
    rgb[i * 3 + 1] = encoded[1];
    rgb[i * 3 + 2] = encoded[2];
    brightness += (encoded[0] + encoded[1] + encoded[2]) / 3;
  }

  mkdirSync(dirname(out) || '.', { recursive: true });
  writeFileSync(out, encodePNG(width, height, rgb));

  const stats = sceneStats(scene);
  console.log(
    [
      `image   ${width}x${height} @ ${spp}spp  level=${level} depth=${maxDepth}`,
      `scene   ${stats.objects} objects · ${stats.spheres} spheres · ${stats.triangles} tris · ${stats.lights} lights`,
      `time    ${elapsed.toFixed(0)} ms  (${(elapsed / spp).toFixed(0)} ms/pass)`,
      `pixels  mean=${(brightness / (width * height)).toFixed(1)}/255  nan=${nan}`,
      `output  ${out}`,
    ].join('\n'),
  );
}

// 只有直接运行本文件时才渲染，被 import 时只导出工具函数。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
