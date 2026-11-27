/**
 * 镜像 ref 的只读访问（usage.md「产物与目录布局」是用户面文档，这里依赖的是它）。
 * 评估对产品的登记只读，不写任何 ref。
 */
import { join } from 'node:path';
import { gitTry, revParse } from './git.ts';

export function projectRoot(home: string, project: string): string {
  return join(home, 'projects', project);
}

export function mirrorDir(home: string, project: string): string {
  return join(projectRoot(home, project), 'repo.git');
}

export function eventsDir(home: string, project: string): string {
  return join(projectRoot(home, project), 'events');
}

export function artifactsRef(run: string): string {
  return `refs/run/${run}/artifacts`;
}

export function instanceRef(run: string, inst: string): string {
  return `refs/heads/run/${run}/${inst}`;
}

/** 制品树全部条目，不含 `.meta/` 溯源；ref 不存在（失败 run 被 gc 回收）返回空 */
export async function listArtifacts(repoDir: string, run: string): Promise<string[]> {
  const out = await gitTry(['ls-tree', '-r', '--name-only', artifactsRef(run)], { gitDir: repoDir });
  return out === null ? [] : out.split('\n').filter((p) => p !== '' && !p.startsWith('.meta/'));
}

export async function showArtifact(repoDir: string, run: string, path: string): Promise<string | null> {
  return gitTry(['show', `${artifactsRef(run)}:${path}`], { gitDir: repoDir });
}

export async function refSha(repoDir: string, ref: string): Promise<string | null> {
  return revParse({ gitDir: repoDir }, ref);
}

/** 实例名里的尝试序：`verify-12` → 12；无数字尾 → 0 */
export function attemptOf(inst: string): number {
  const m = /-(\d+)$/.exec(inst);
  return m ? Number(m[1]) : 0;
}

/** 按类型流找制品：登记树里的 `<inst>/<basename>`，按实例的尝试序升序（末位 = 最新一次登记） */
export function artifactsOfType(paths: readonly string[], basename: string): string[] {
  return paths
    .filter((p) => p.endsWith(`/${basename}`))
    .sort((a, b) => attemptOf(a.slice(0, a.length - basename.length - 1)) - attemptOf(b.slice(0, b.length - basename.length - 1)));
}

/** 产出某类型制品且成功登记的实例名 */
export function producersOf(paths: readonly string[], basename: string): string[] {
  return artifactsOfType(paths, basename).map((p) => p.slice(0, p.length - basename.length - 1));
}
