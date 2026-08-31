import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../src/repo/git.ts';
import type { TestContext } from 'node:test';

/** 提交身份兜底：测试与运行时都不依赖全局 git 配置 */
export const IDENTITY: readonly string[] = [
  '-c',
  'user.name=dsh-orchestra',
  '-c',
  'user.email=orchestra@local',
];

/** 每个测试独占的临时根目录，测试结束整树删除 */
export function tmpRoot(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-m0-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export interface SrcRepo {
  path: string;
  head: string;
}

/** 建一个带 base commit 的普通源仓库；files 全部落入首个提交 */
export async function makeSrcRepo(
  path: string,
  files: Record<string, string>,
): Promise<SrcRepo> {
  mkdirSync(path, { recursive: true });
  await git(['init', '--initial-branch=main'], { cwd: path });
  for (const [rel, content] of Object.entries(files)) {
    const target = join(path, rel);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
  }
  await git([...IDENTITY, 'add', '-A'], { cwd: path });
  await git([...IDENTITY, 'commit', '-m', 'base'], { cwd: path });
  const head = await git(['rev-parse', 'HEAD'], { cwd: path });
  return { path, head };
}
