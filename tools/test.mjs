// 依次加载所有 *.test.mjs。不用 `node --test` 是因为它在某些受限环境里
// 需要 spawn 子进程（会 EPERM）；在主进程内直接跑最稳，也能在 CI 里用。
import { readdir } from 'node:fs/promises';

const dir = new URL('../tests/', import.meta.url);
const files = (await readdir(dir))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort();

if (files.length === 0) {
  console.error('没有找到测试文件');
  process.exit(1);
}

for (const name of files) {
  await import(new URL(name, dir).href);
}
