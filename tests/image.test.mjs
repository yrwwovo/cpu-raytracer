import test from 'node:test';
import assert from 'node:assert/strict';

import { createScene } from '../src/scene.js';
import { createCamera } from '../src/camera.js';
import { renderTile } from '../src/tile.js';
import { flagsForLevel } from '../src/presets.js';

const W = 48;
const H = 27;

function render(level, { spp = 1, seed = 11, width = W, height = H, maxDepth = 5, extraFlags = {} } = {}) {
  const scene = createScene();
  const camera = createCamera(scene.camera);
  const cfg = {
    width,
    height,
    spp,
    flags: { ...flagsForLevel(level), ...extraFlags },
    maxDepth,
    seed,
  };
  const out = new Float64Array(width * height * 3);
  for (let pass = 0; pass < spp; pass++) {
    const data = renderTile(scene, camera, cfg, { x: 0, y: 0, w: width, h: height, pass });
    for (let i = 0; i < data.length; i++) out[i] += data[i] / spp;
  }
  return out;
}

function meanAbsDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

test('整幅画面：没有 NaN / 负数，亮度在合理范围', () => {
  const pixels = render(6, { spp: 2 });
  let sum = 0;
  let bad = 0;
  for (const value of pixels) {
    if (!Number.isFinite(value)) bad += 1;
    if (value < 0) bad += 1;
    sum += value;
  }
  assert.equal(bad, 0, '出现了非有限或负的辐射亮度');
  const mean = sum / pixels.length;
  assert.ok(mean > 0.05 && mean < 2, `平均亮度 ${mean} 超出预期`);
});

test('同样的种子渲染两次，结果逐像素一致', () => {
  const a = render(6, { spp: 1, seed: 42 });
  const b = render(6, { spp: 1, seed: 42 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test('不同种子会得到不同的采样噪声', () => {
  const a = render(6, { spp: 1, seed: 1 });
  const b = render(6, { spp: 1, seed: 2 });
  assert.ok(meanAbsDiff(a, b) > 1e-4, '换种子后画面应该有些许差异');
});

test('累加档位必须逐级改变画面（每档都不白给）', () => {
  const images = [1, 2, 3, 4, 5, 6].map((level) => render(level, { spp: 1 }));
  for (let i = 1; i < images.length; i++) {
    const diff = meanAbsDiff(images[i], images[i - 1]);
    assert.ok(diff > 1e-4, `第 ${i} 档与第 ${i + 1} 档画面几乎一样，分档没有意义`);
  }
});

test('采样数越多越接近收敛值（方差下降）', () => {
  const few = render(6, { spp: 1 });
  const many = render(6, { spp: 8 });
  const again = render(6, { spp: 8, seed: 99 });
  // 8 spp 之间的差异应小于 1 spp 与 8 spp 之间的差异
  const noisy = meanAbsDiff(few, many);
  const converged = meanAbsDiff(many, again);
  assert.ok(converged < noisy, '多采样后两次渲染应该更接近');
});

test('递归深度 0 与 5 的画面必须不同（反射/折射在起作用）', () => {
  const shallow = render(6, { spp: 1, maxDepth: 0 });
  const deep = render(6, { spp: 1, maxDepth: 5 });
  assert.ok(meanAbsDiff(shallow, deep) > 1e-3, '关掉递归后画面没变化，说明反射/折射没参与着色');
  // 镜面球在画面左侧 1/3：反射/折射会带来额外能量，深的应当更亮
  const mean = (img, from, to) => {
    let sum = 0;
    let n = 0;
    for (let y = 0; y < H; y++) {
      for (let x = Math.floor(from * W); x < Math.floor(to * W); x++) {
        const i = (y * W + x) * 3;
        sum += img[i] + img[i + 1] + img[i + 2];
        n += 3;
      }
    }
    return sum / n;
  };
  assert.ok(mean(deep, 0.15, 0.45) > mean(shallow, 0.15, 0.45), '镜面球在 depth=5 时应当更亮');
});

test('光照实验开关：间接光照 / 硬阴影 / 反射率缩放都必须改变画面', () => {
  const base = render(6, { spp: 2 });
  const gi = render(6, { spp: 2, extraFlags: { gi: true } });
  const hard = render(6, { spp: 2, extraFlags: { hardShadow: true } });
  const noMirror = render(6, { spp: 2, extraFlags: { reflectScale: 0 } });
  assert.ok(meanAbsDiff(base, gi) > 1e-3, '打开间接光照后画面没变化');
  assert.ok(meanAbsDiff(base, hard) > 1e-3, '切到硬阴影后画面没变化');
  assert.ok(meanAbsDiff(base, noMirror) > 1e-3, '把反射率归零后画面没变化');
});
