// 场景定义：材质表、物体、图元、BVH、光源与世界参数。
// 场景是纯数据（可结构化克隆），渲染线程只需要它和相机，不依赖 DOM。

import { cross, dot, normalize, negate, sub } from './math.js';
import { buildBVH } from './bvh.js';

/** 棋盘格地面：按世界坐标每 1 单位交错。 */
function checkerAlbedo(material, p) {
  const cell = Math.floor(p[0]) + Math.floor(p[2]);
  return (cell & 1) === 0 ? material.albedoA : material.albedoB;
}

/** 立方体 → 12 个三角形，绕 Y 轴旋转，保证法线朝外。 */
function boxTriangles(object) {
  const { center, half, yaw } = object;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const corner = (sx, sy, sz) => {
    const x = sx * half[0];
    const y = sy * half[1];
    const z = sz * half[2];
    return [center[0] + x * c - z * s, center[1] + y, center[2] + x * s + z * c];
  };
  const v = [];
  for (let sx = 0; sx <= 1; sx++) {
    for (let sy = 0; sy <= 1; sy++) {
      for (let sz = 0; sz <= 1; sz++) {
        v[sx * 4 + sy * 2 + sz] = corner(sx ? 1 : -1, sy ? 1 : -1, sz ? 1 : -1);
      }
    }
  }
  const faces = [
    [4, 5, 7, 6], // +X
    [0, 2, 3, 1], // -X
    [2, 3, 7, 6], // +Y
    [0, 4, 5, 1], // -Y
    [1, 5, 7, 3], // +Z
    [0, 2, 6, 4], // -Z
  ];
  const tris = [];
  for (const [a, b, cc, d] of faces) {
    for (const [i0, i1, i2] of [[a, b, cc], [a, cc, d]]) {
      let v0 = v[i0];
      let v1 = v[i1];
      let v2 = v[i2];
      let normal = normalize(cross(sub(v1, v0), sub(v2, v0)));
      const centroid = [
        (v0[0] + v1[0] + v2[0]) / 3,
        (v0[1] + v1[1] + v2[1]) / 3,
        (v0[2] + v1[2] + v2[2]) / 3,
      ];
      const outward = [centroid[0] - center[0], centroid[1] - center[1], centroid[2] - center[2]];
      if (dot(normal, outward) < 0) {
        const tmp = v1;
        v1 = v2;
        v2 = tmp;
        normal = negate(normal);
      }
      tris.push({ v0, v1, v2, normal });
    }
  }
  return tris;
}

export function createScene() {
  const materials = [
    {
      name: '棋盘地面',
      type: 'checker',
      albedoA: [0.55, 0.55, 0.54],
      albedoB: [0.09, 0.1, 0.12],
      specular: 0.12,
      shininess: 24,
      reflectivity: 0.05,
      transmission: 0,
      ior: 1,
    },
    {
      name: '镜面球',
      type: 'solid',
      albedo: [0.9, 0.91, 0.94],
      specular: 1,
      shininess: 2000,
      reflectivity: 0.95,
      transmission: 0,
      ior: 1,
    },
    {
      name: '玻璃球',
      type: 'solid',
      albedo: [0.98, 1, 1],
      specular: 1,
      shininess: 1200,
      reflectivity: 0.04,
      transmission: 0.95,
      ior: 1.5,
    },
    {
      name: '哑光陶球',
      type: 'solid',
      albedo: [0.7, 0.16, 0.12],
      specular: 0.25,
      shininess: 60,
      reflectivity: 0.03,
      transmission: 0,
      ior: 1,
    },
    {
      name: '金属块',
      type: 'solid',
      albedo: [0.55, 0.36, 0.16],
      specular: 0.45,
      shininess: 30,
      reflectivity: 0,
      transmission: 0,
      ior: 1,
    },
    {
      name: '青瓷（OBJ 茶壶）',
      type: 'solid',
      albedo: [0.2, 0.55, 0.5],
      specular: 0.9,
      shininess: 220,
      reflectivity: 0.1,
      transmission: 0,
      ior: 1,
    },
  ];

  const objects = [
    { name: '地面', type: 'plane', point: [0, 0, 0], normal: [0, 1, 0], material: 0 },
    { name: '镜面球', type: 'sphere', center: [-1.45, 0.62, -0.05], radius: 0.62, material: 1 },
    { name: '玻璃球', type: 'sphere', center: [-0.05, 0.52, 0.85], radius: 0.52, material: 2 },
    { name: '陶球', type: 'sphere', center: [1.05, 0.45, -0.25], radius: 0.45, material: 3 },
    { name: '金属块', type: 'box', center: [2.15, 0.45, 0.55], half: [0.45, 0.45, 0.45], yaw: 0.45, material: 4 },
  ];

  const scene = {
    materials,
    objects,
    prims: [],
    planes: [],
    bvh: null,
    lights: [
      {
        type: 'point',
        name: '主光',
        position: [-2.4, 4.5, -2.0],
        color: [1.0, 0.95, 0.85],
        intensity: 30,
        radius: 0.22,
      },
      {
        type: 'point',
        name: '补光',
        position: [-2.6, 3.0, 4.6],
        color: [0.78, 0.85, 1.0],
        intensity: 20,
        radius: 0.35,
      },
      {
        type: 'point',
        name: '轮廓光',
        position: [4.4, 2.0, 2.4],
        color: [0.62, 0.72, 0.98],
        intensity: 10,
        radius: 0.5,
      },
    ],
    world: {
      ambient: 0.18,
      ambientSky: [0.34, 0.4, 0.52],
      ambientGround: [0.12, 0.11, 0.1],
      fog: 0.03,
      sky: {
        horizon: [0.22, 0.27, 0.36],
        zenith: [0.02, 0.04, 0.09],
        ground: [0.04, 0.045, 0.05],
      },
    },
    camera: {
      target: [0.35, 0.64, 0],
      yaw: 0.1,
      pitch: 0.12,
      distance: 4.7,
      fovY: 40,
    },
  };

  rebuildScene(scene);
  return scene;
}

/**
 * 由 objects 重新生成图元、平面与 BVH。增删物体（例如运行时加载 OBJ 网格）后调用。
 * 图元的 object 字段始终指向 objects 的下标，删除物体后也不会错位。
 */
export function rebuildScene(scene) {
  const prims = [];
  const planes = [];

  scene.objects.forEach((object, index) => {
    if (object.type === 'plane') {
      planes.push({
        kind: 2,
        point: object.point,
        normal: object.normal,
        material: object.material,
        object: index,
      });
    } else if (object.type === 'sphere') {
      prims.push({
        kind: 0,
        center: object.center,
        radius: object.radius,
        material: object.material,
        object: index,
      });
    } else if (object.type === 'box') {
      for (const tri of boxTriangles(object)) {
        prims.push({ kind: 1, ...tri, material: object.material, object: index });
      }
    } else if (object.type === 'mesh') {
      for (const tri of object.tris) {
        prims.push({ kind: 1, ...tri, material: object.material, object: index });
      }
    }
  });

  scene.prims = prims;
  scene.planes = planes;
  scene.bvh = buildBVH(prims);
  return scene;
}

/** 选中物体对应的材质对象（棋盘地面返回 null）。 */
export function materialAlbedo(material, point) {
  return material.type === 'checker' ? checkerAlbedo(material, point) : material.albedo;
}

export { checkerAlbedo, boxTriangles };

/** 场景统计，用于 UI 与文档。 */
export function sceneStats(scene) {
  return {
    objects: scene.objects.length,
    spheres: scene.prims.filter((p) => p.kind === 0).length,
    triangles: scene.prims.filter((p) => p.kind === 1).length,
    planes: scene.planes.length,
    prims: scene.prims.length,
    lights: scene.lights.length,
  };
}
