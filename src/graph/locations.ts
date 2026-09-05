import { join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';

/**
 * 图目录定位（M21 图注册处，ADR-011 决策 4）：内置目录（随包 graphs/，pkgroot 锚点）与
 * 注册处（<home>/graphs/，与 presets/projects 平级）。两目录共用 `<name>@<semver>.yml`
 * 文件名约定，解析语义见 resolve.ts。
 */

export function builtinGraphDir(): string {
  return join(packageRoot(), 'graphs');
}

export function registeredGraphDir(home: string): string {
  return join(home, 'graphs');
}
