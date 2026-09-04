import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 包根锚点：发布物是单文件 bundle（implementation §13），全部模块坍缩为
 * dist/cli.js，逐模块 `../..` 相对定位随之失效——从运行文件所在目录向上找到
 * 首个含 package.json 的目录作为包根。src 开发态、tsc/bundle dist 态、
 * npm 安装态三种形态下都落在仓库根或包根。
 */
export function packageRoot(): string {
  let dir: string = import.meta.dirname;
  while (!existsSync(join(dir, 'package.json'))) {
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`package.json not found upward of ${import.meta.dirname}`);
    }
    dir = parent;
  }
  return dir;
}
