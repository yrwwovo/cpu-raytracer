// 着色：环境光 + Blinn–Phong 直接光照 + 阴影射线 + 递归镜面反射 + 折射（Snell + 全反射）。
// 每个 flag 独立开关，供“分层演示”逐层叠加使用。

import {
  add,
  cross,
  dot,
  length,
  mix,
  negate,
  normalize,
  reflect,
  refract,
  scale,
  sub,
} from './math.js';
import { intersectScene, occluded } from './hit.js';
import { materialAlbedo } from './scene.js';

const SHADOW_BIAS = 1e-3;

/** 天空：地平线到天顶的渐变，叠一点太阳光晕，给反射与折射一个可读的背景。 */
export function sky(scene, dir) {
  const s = scene.world.sky;
  if (dir[1] < 0) return s.ground.slice();
  const t = Math.pow(Math.min(1, dir[1]), 0.55);
  const base = mix(s.horizon, s.zenith, t);
  const sun = normalize([3.4, 5.0, 3.6]);
  const d = Math.max(0, dot(dir, sun));
  const glow = Math.pow(d, 200) * 0.5 + Math.pow(d, 8) * 0.05;
  return [base[0] + glow, base[1] + glow * 0.95, base[2] + glow * 0.85];
}

/** 在光源上取一个点：面光每次采样一个随机点，点光按半径做球内抖动，靠多帧累积出软阴影。
 *  hard = true 时忽略半径，只取光源中心 —— 这就是课本里的单条阴影射线（硬阴影）。 */
function sampleLight(light, point, rng, hard = false) {
  let position = light.position;
  if (light.type === 'area') {
    const a = rng() - 0.5;
    const b = rng() - 0.5;
    position = add(light.center, add(scale(light.u, a), scale(light.v, b)));
  } else if (light.radius > 0 && !hard) {
    // 球内均匀采样（拒绝采样，最多试 4 次）
    let x = 0;
    let y = 0;
    let z = 0;
    for (let i = 0; i < 4; i++) {
      x = rng() * 2 - 1;
      y = rng() * 2 - 1;
      z = rng() * 2 - 1;
      if (x * x + y * y + z * z <= 1) break;
    }
    position = add(light.position, scale([x, y, z], light.radius));
  }
  const toLight = sub(position, point);
  const dist = length(toLight);
  const dir = scale(toLight, 1 / (dist || 1));
  const falloff = 1 / (dist * dist);
  const radiance = [
    light.color[0] * light.intensity * falloff,
    light.color[1] * light.intensity * falloff,
    light.color[2] * light.intensity * falloff,
  ];
  return { dir, dist, radiance };
}

/** Schlick 近似菲涅耳，F0 由折射率推出。 */
export function fresnelSchlick(cosTheta, ior) {
  const f0 = ((ior - 1) / (ior + 1)) ** 2;
  return f0 + (1 - f0) * Math.pow(1 - cosTheta, 5);
}

/**
 * 余弦加权半球采样：用于一次弹射的间接光照（路径追踪的简化版）。
 * 返回以 normal 为 +z 的局部坐标系里的方向，保证指向半球外。
 */
function cosineHemisphere(normal, rng) {
  const u1 = rng();
  const u2 = rng();
  const r = Math.sqrt(u1);
  const phi = Math.PI * 2 * u2;
  const x = r * Math.cos(phi);
  const y = r * Math.sin(phi);
  const z = Math.sqrt(Math.max(0, 1 - u1));
  const helper = Math.abs(normal[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const tangent = normalize(cross(helper, normal));
  const bitangent = cross(normal, tangent);
  return [
    tangent[0] * x + bitangent[0] * y + normal[0] * z,
    tangent[1] * x + bitangent[1] * y + normal[1] * z,
    tangent[2] * x + bitangent[2] * y + normal[2] * z,
  ];
}

/**
 * 追踪一条射线，返回线性 RGB（未色调映射）。
 * depth 为当前递归层数，maxDepth 限制反射/折射链长。
 */
export function trace(scene, ray, depth, flags, maxDepth, rng) {
  const hit = intersectScene(scene, ray, SHADOW_BIAS, Infinity);
  if (!hit) return sky(scene, ray.dir);

  const material = scene.materials[hit.material];
  const geoNormal = hit.normal;
  const entering = dot(ray.dir, geoNormal) < 0;
  const normal = entering ? geoNormal : negate(geoNormal);
  const point = hit.point;
  const albedo = materialAlbedo(material, point);

  let r = 0;
  let g = 0;
  let b = 0;

  // 简化版能量守恒：反射/透射占走的能量不再参与漫反射，
  // 否则镜面球会“又白又亮”，看起来像塑料而不是镜子。
  const diffuseWeight = Math.max(0, (1 - material.reflectivity) * (1 - material.transmission));
  // 界面上的「反射率」滑块：整体缩放材质反射率，方便现场演示“镜子调成窗玻璃”。
  const reflectScale = flags.reflectScale ?? 1;
  const reflectivity = Math.min(1, Math.max(0, material.reflectivity * reflectScale));

  // 开了间接光照（路径追踪）时，环境光让位给一次弹射的漫反射全局光照，避免重复计能量。
  if (flags.ambient && !flags.gi) {
    const world = scene.world;
    const up = 0.5 + 0.5 * normal[1];
    const ambientColor = mix(world.ambientGround, world.ambientSky, up);
    const k = world.ambient * diffuseWeight;
    r += albedo[0] * ambientColor[0] * k;
    g += albedo[1] * ambientColor[1] * k;
    b += albedo[2] * ambientColor[2] * k;
  }

  if (flags.diffuse || flags.specular) {
    const view = negate(ray.dir);
    for (let i = 0; i < scene.lights.length; i++) {
      const light = scene.lights[i];
      const sample = sampleLight(light, point, rng, flags.hardShadow);
      const ndl = dot(normal, sample.dir);
      if (ndl <= 0) continue;

      if (flags.shadows) {
        const origin = add(point, scale(normal, SHADOW_BIAS));
        if (occluded(scene, { origin, dir: sample.dir }, SHADOW_BIAS, sample.dist - SHADOW_BIAS)) {
          continue;
        }
      }

      if (flags.diffuse) {
        r += albedo[0] * sample.radiance[0] * ndl * diffuseWeight;
        g += albedo[1] * sample.radiance[1] * ndl * diffuseWeight;
        b += albedo[2] * sample.radiance[2] * ndl * diffuseWeight;
      }

      if (flags.specular && material.specular > 0) {
        const halfway = normalize(add(sample.dir, view));
        const ndh = Math.max(0, dot(normal, halfway));
        const spec = material.specular * Math.pow(ndh, material.shininess);
        r += sample.radiance[0] * spec;
        g += sample.radiance[1] * spec;
        b += sample.radiance[2] * spec;
      }
    }
  }

  // 间接光照：只从首次命中做一次余弦加权弹射（depth === 0），贡献 albedo × 入射辐射。
  // 这是路径追踪的一阶近似：能看见颜色渗透和阴影里的补光，代价只多一条射线。
  if (flags.gi && diffuseWeight > 0 && depth === 0) {
    const indirect = trace(
      scene,
      { origin: add(point, scale(normal, SHADOW_BIAS)), dir: cosineHemisphere(normal, rng) },
      depth + 1,
      flags,
      maxDepth,
      rng,
    );
    r += albedo[0] * diffuseWeight * indirect[0];
    g += albedo[1] * diffuseWeight * indirect[1];
    b += albedo[2] * diffuseWeight * indirect[2];
  }

  const wantReflect = flags.reflections && (reflectivity > 0 || material.transmission > 0);
  const wantRefract = flags.refractions && material.transmission > 0;

  if ((wantReflect || wantRefract) && depth < maxDepth) {
    const reflected = trace(
      scene,
      { origin: add(point, scale(normal, SHADOW_BIAS)), dir: reflect(ray.dir, normal) },
      depth + 1,
      flags,
      maxDepth,
      rng,
    );

    if (wantRefract) {
      const eta = entering ? 1 / material.ior : material.ior;
      const refractedDir = refract(ray.dir, normal, eta);
      const f = fresnelSchlick(Math.min(1, Math.max(0, -dot(ray.dir, normal))), material.ior);
      if (refractedDir) {
        const refracted = trace(
          scene,
          { origin: add(point, scale(normal, -SHADOW_BIAS)), dir: refractedDir },
          depth + 1,
          flags,
          maxDepth,
          rng,
        );
        const weight = (1 - f) * material.transmission;
        r += f * reflected[0] + weight * albedo[0] * refracted[0];
        g += f * reflected[1] + weight * albedo[1] * refracted[1];
        b += f * reflected[2] + weight * albedo[2] * refracted[2];
      } else {
        // 全内反射：能量全部回到反射方向
        r += reflected[0];
        g += reflected[1];
        b += reflected[2];
      }
    } else if (wantReflect) {
      const w = reflectivity;
      r += w * reflected[0];
      g += w * reflected[1];
      b += w * reflected[2];
    }
  }

  // 距离雾：让无限大的地面在远处自然融进地平线，避免棋盘在远端糊成噪点，
  // 同时给画面一点空气透视。雾色取地平线颜色，所以接缝不可见。
  if (scene.world.fog > 0) {
    const fog = 1 - Math.exp(-scene.world.fog * hit.t);
    const fogColor = sky(scene, [ray.dir[0], 0.02, ray.dir[2]]);
    r = r * (1 - fog) + fogColor[0] * fog;
    g = g * (1 - fog) + fogColor[1] * fog;
    b = b * (1 - fog) + fogColor[2] * fog;
  }

  return [r, g, b];
}
