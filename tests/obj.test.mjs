import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMesh, parseOBJ } from '../src/obj.js';

/** 一个单位立方体（8 顶点 12 三角），六面绕序都朝外。 */
const CUBE = `
# comment line
o cube
v -0.5 -0.5 -0.5
v 0.5 -0.5 -0.5
v 0.5 0.5 -0.5
v -0.5 0.5 -0.5
v -0.5 -0.5 0.5
v 0.5 -0.5 0.5
v 0.5 0.5 0.5
v -0.5 0.5 0.5
f 5 6 7 8
f 1 4 3 2
f 2 3 7 6
f 1 5 8 4
f 4 8 7 3
f 1 2 6 5
`;

test('OBJ 解析：顶点与四边形三角化', () => {
  const quad = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n';
  const parsed = parseOBJ(quad);
  assert.equal(parsed.positions.length, 4);
  assert.deepEqual(parsed.faces, [
    [0, 1, 2],
    [0, 2, 3],
  ]);
});

test('OBJ 解析：兼容 v/vt/vn 写法、负数索引和非法面', () => {
  const text = [
    'v 0 0 0',
    'v 1 0 0',
    'v 0 1 0',
    'vn 0 0 1',
    'vt 0 0',
    'f 1/1/1 2/1/1 3/1/1',
    'f -3 -2 -1',
    'f 1 2 9', // 越界：整面丢弃
  ].join('\n');
  const parsed = parseOBJ(text);
  assert.equal(parsed.positions.length, 3);
  assert.equal(parsed.faces.length, 2);
  assert.deepEqual(parsed.faces[0], [0, 1, 2]);
  assert.deepEqual(parsed.faces[1], [0, 1, 2]);
});

test('OBJ 装配：等比缩放、底面贴地、法线朝外', () => {
  const { object, triangles } = buildMesh(parseOBJ(CUBE), {
    name: 'cube',
    material: 1,
    center: [2, 0, -1],
    size: 2,
  });
  assert.equal(object.type, 'mesh');
  assert.equal(triangles.length, 12);

  let minY = Infinity;
  let maxY = -Infinity;
  for (const tri of triangles) {
    for (const v of [tri.v0, tri.v1, tri.v2]) {
      minY = Math.min(minY, v[1]);
      maxY = Math.max(maxY, v[1]);
    }
  }
  assert.ok(Math.abs(minY) < 1e-9, `底面应贴 y=0，实际 ${minY}`);
  assert.ok(Math.abs(maxY - 2) < 1e-9, `高度应等于 size，实际 ${maxY}`);

  // 所有面的法线都应背离网格中心（立方体是凸的）
  const center = [2, 1, -1];
  for (const tri of triangles) {
    const c = [
      (tri.v0[0] + tri.v1[0] + tri.v2[0]) / 3 - center[0],
      (tri.v0[1] + tri.v1[1] + tri.v2[1]) / 3 - center[1],
      (tri.v0[2] + tri.v1[2] + tri.v2[2]) / 3 - center[2],
    ];
    const dot = tri.normal[0] * c[0] + tri.normal[1] * c[1] + tri.normal[2] * c[2];
    assert.ok(dot > 0, `法线朝内：${tri.normal}`);
  }
});

test('OBJ 装配：绕序整体朝里时自动翻转', () => {
  const inverted = CUBE.split('\n')
    .map((line) => {
      if (!line.startsWith('f ')) return line;
      const [a, b, c] = line.slice(2).trim().split(/\s+/);
      return `f ${a} ${c} ${b}`;
    })
    .join('\n');
  const { triangles } = buildMesh(parseOBJ(inverted), { name: 'cube', material: 1, size: 1 });
  const center = [0, 0.5, 0];
  for (const tri of triangles) {
    const c = [
      (tri.v0[0] + tri.v1[0] + tri.v2[0]) / 3 - center[0],
      (tri.v0[1] + tri.v1[1] + tri.v2[1]) / 3 - center[1],
      (tri.v0[2] + tri.v1[2] + tri.v2[2]) / 3 - center[2],
    ];
    const dot = tri.normal[0] * c[0] + tri.normal[1] * c[1] + tri.normal[2] * c[2];
    assert.ok(dot > 0, `翻转后仍朝内：${tri.normal}`);
  }
});

test('OBJ 装配：没有三角面时明确报错', () => {
  assert.throws(() => buildMesh(parseOBJ('v 0 0 0\n'), { name: 'empty', material: 1 }));
});
