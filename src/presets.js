// 分层演示的六档预设。UI 按钮、快捷键、离线渲染脚本共用同一份定义，
// 保证“讲什么”和“渲什么”永远一致。

export const ALL_FLAGS = {
  ambient: true,
  diffuse: true,
  specular: true,
  shadows: true,
  reflections: true,
  refractions: true,
};

export const LEVELS = [
  {
    level: 1,
    name: '环境光',
    hint: '只有反照率，画面是平的',
    flags: { ambient: true, diffuse: false, specular: false, shadows: false, reflections: false, refractions: false },
  },
  {
    level: 2,
    name: '漫反射',
    hint: '主光方向决定明暗，体积感出现',
    flags: { ambient: true, diffuse: true, specular: false, shadows: false, reflections: false, refractions: false },
  },
  {
    level: 3,
    name: '镜面高光',
    hint: 'Blinn–Phong 半程向量，材质开始分化',
    flags: { ambient: true, diffuse: true, specular: true, shadows: false, reflections: false, refractions: false },
  },
  {
    level: 4,
    name: '阴影',
    hint: '阴影射线，物体之间产生联系',
    flags: { ambient: true, diffuse: true, specular: true, shadows: true, reflections: false, refractions: false },
  },
  {
    level: 5,
    name: '反射',
    hint: '递归镜面反射，画面开始“像”，也最容易被追问',
    flags: { ambient: true, diffuse: true, specular: true, shadows: true, reflections: true, refractions: false },
  },
  {
    level: 6,
    name: '折射',
    hint: 'Snell + 菲涅耳 + 全内反射，完整体',
    flags: { ...ALL_FLAGS },
  },
];

export function flagsForLevel(level) {
  const item = LEVELS.find((entry) => entry.level === level) ?? LEVELS[LEVELS.length - 1];
  return { ...item.flags };
}
