// 轨道相机：用 yaw / pitch / distance 围绕目标点，支持拖动旋转与滚轮缩放。
// 生成主射线的映射是标准针孔模型：像素 → NDC → 视锥平面 → 世界方向。

import { cross, dot, length, normalize, sub } from './math.js';

export function createCamera({ target = [0, 0, 0], yaw = 0, pitch = 0.15, distance = 4.5, fovY = 38 } = {}) {
  return {
    target: [target[0], target[1], target[2]],
    yaw,
    pitch,
    distance,
    fovY,
  };
}

export function cameraEye(camera) {
  const cp = Math.cos(camera.pitch);
  const sp = Math.sin(camera.pitch);
  return [
    camera.target[0] + camera.distance * cp * Math.sin(camera.yaw),
    camera.target[1] + camera.distance * sp,
    camera.target[2] + camera.distance * cp * Math.cos(camera.yaw),
  ];
}

/** 由视线方向构建正交基：forward / right / up。 */
export function cameraBasis(camera) {
  const eye = cameraEye(camera);
  const forward = normalize(sub(camera.target, eye));
  let right = cross(forward, [0, 1, 0]);
  if (length(right) < 1e-6) right = [1, 0, 0];
  right = normalize(right);
  const up = cross(right, forward);
  return { eye, forward, right, up };
}

/**
 * 预计算相机基与视锥系数，返回 (u, v) → 射线的函数。
 * 逐像素渲染时复用一个生成器，省掉每像素的三角函数与相机基重建。
 */
export function rayGenerator(camera, aspect) {
  const { eye, forward, right, up } = cameraBasis(camera);
  const tanHalf = Math.tan((camera.fovY * Math.PI) / 360);
  const sxScale = tanHalf * aspect;
  return function rayAt(u, v) {
    const sx = (2 * u - 1) * sxScale;
    const sy = (1 - 2 * v) * tanHalf;
    const dx = forward[0] + right[0] * sx + up[0] * sy;
    const dy = forward[1] + right[1] * sx + up[1] * sy;
    const dz = forward[2] + right[2] * sx + up[2] * sy;
    const inv = 1 / Math.hypot(dx, dy, dz);
    return { origin: eye, dir: [dx * inv, dy * inv, dz * inv] };
  };
}

/**
 * 生成主射线。u、v ∈ [0,1]，u 从左到右，v 从上到下。
 */
export function cameraRay(camera, u, v, aspect) {
  return rayGenerator(camera, aspect)(u, v);
}

/** 拖动旋转：右拖让相机左移，下拖让相机升高，观感上物体跟随光标。 */
export function orbitCamera(camera, dx, dy) {
  camera.yaw -= dx * 0.005;
  camera.pitch = Math.min(1.35, Math.max(-0.3, camera.pitch + dy * 0.004));
}

/** 滚轮缩放：指数变化，避免高速时跳变。 */
export function dollyCamera(camera, delta) {
  camera.distance = Math.min(12, Math.max(1.8, camera.distance * Math.exp(delta * 0.0012)));
}

/**
 * 反投影：把视口像素坐标换算成主射线，用于拾取。
 * px、py 是 canvas 内的 CSS 像素坐标。
 */
export function rayFromPixel(camera, px, py, width, height) {
  return cameraRay(camera, px / width, py / height, width / height);
}

export function cameraInfo(camera) {
  const eye = cameraEye(camera);
  const forward = normalize(sub(camera.target, eye));
  return {
    eye,
    yaw: camera.yaw,
    pitch: camera.pitch,
    distance: camera.distance,
    fovY: camera.fovY,
    forward,
    dotUp: dot(forward, [0, 1, 0]),
  };
}
