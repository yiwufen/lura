import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { git, gitOk, gitRaw } from './git.ts';
import { slugOfPath, slugOfUrl } from '../slug.ts';

export type ProjectSource =
  | { kind: 'empty' }
  | { kind: 'local'; path: string }
  | { kind: 'url'; url: string };

export interface DirtyEntry {
  /** porcelain 两字母状态码，如 ' M'、'??' */
  status: string;
  path: string;
}

export interface ProjectInitResult {
  /** <home>/projects/<slug> */
  root: string;
  repoDir: string;
  /** 源仓库 HEAD；empty 入口为 null */
  base: string | null;
  /** 未提交变更清单（design §7.3：默认不参与本次 run，仅警告） */
  dirty: DirtyEntry[];
}

export function defaultHome(): string {
  return join(homedir(), '.dsh-orchestra');
}

export function slugFromSource(source: ProjectSource, explicit?: string): string {
  if (explicit) return explicit;
  if (source.kind === 'local') return slugOfPath(source.path) || 'project';
  if (source.kind === 'url') return slugOfUrl(source.url) || 'project';
  return 'project';
}

function parsePorcelain(out: string): DirtyEntry[] {
  // porcelain 行首的空格是状态码一部分，不能走 trim 过的输出
  return out
    .split('\n')
    .filter((line) => line.length >= 4)
    .map((line) => ({ status: line.slice(0, 2), path: line.slice(3) }));
}

/** 项目注册：bare init / 本地 file:// 入口 / URL 入口（design §7.1、§7.3） */
export async function initProject(opts: {
  home?: string;
  slug?: string;
  source: ProjectSource;
}): Promise<ProjectInitResult> {
  const home = opts.home ?? defaultHome();
  const slug = slugFromSource(opts.source, opts.slug);
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  if (existsSync(repoDir)) {
    throw new Error(`project already exists: ${repoDir}`);
  }
  mkdirSync(root, { recursive: true });

  let base: string | null = null;
  let dirty: DirtyEntry[] = [];
  if (opts.source.kind === 'empty') {
    await git(['init', '--bare', repoDir]);
  } else {
    const src = opts.source.kind === 'local' ? opts.source.path : opts.source.url;
    if (opts.source.kind === 'local') {
      const isRepo = await gitOk(['rev-parse', '--git-dir'], { cwd: src });
      if (!isRepo) {
        throw new Error(`source is not a git repository: ${src}`);
      }
      dirty = parsePorcelain(
        String((await gitRaw(['status', '--porcelain'], { cwd: src })).stdout),
      );
    }
    await git(['clone', '--bare', src, repoDir]);
    base = await git(['rev-parse', 'HEAD'], { gitDir: repoDir });
  }
  // repo 级提交身份：真节点在 worktree 里自行 commit，不依赖机器全局 git 配置
  await git(['config', 'user.name', 'dsh-orchestra'], { gitDir: repoDir });
  await git(['config', 'user.email', 'orchestra@local'], { gitDir: repoDir });
  // 字节确定性（ADR-020 实测）：制品登记 = git 对象字节；Windows 全局 autocrlf 会在 worktree
  // checkout 时 smudge CRLF，令物化字节 ≠ 登记字节。镜像仓本地关掉，worktree 全继承。
  await git(['config', 'core.autocrlf', 'false'], { gitDir: repoDir });
  return { root, repoDir, base, dirty };
}

/**
 * 源同步（ADR-014）：run 启动前把源仓库最新 heads 覆盖进 bare 镜像。
 * `--bare` clone 不写 remote.origin.fetch，必须显式 refspec；不 prune——
 * run/* 内部 ref 不在 origin 广告中天然不动。empty 入口项目无 origin，跳过。
 * 失败即抛：基线新鲜度是正确性问题，不静默用旧镜像。
 */
export async function syncMirror(repoDir: string): Promise<void> {
  const hasOrigin = await gitOk(['config', '--get', 'remote.origin.url'], { gitDir: repoDir });
  if (!hasOrigin) return;
  await git(['fetch', 'origin', '+refs/heads/*:refs/heads/*'], { gitDir: repoDir });
}
