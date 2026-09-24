import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { git, gitOk, gitRaw } from './git.ts';
import { slugOfPath, slugOfUrl } from '../slug.ts';

export type ProjectSource =
  | { kind: 'empty' }
  | { kind: 'local'; path: string }
  | { kind: 'url'; url: string };

/**
 * 源字符串形态判定（ADR-021 单一咽喉：CLI init 与 web POST /api/projects 共用）。
 * 前缀白名单外的形态一律按本地路径回落（ext:: 等任意命令 transport 不在表内即结构性排除，
 * 落到本地路径后由源校验诚实失败）；两道显式拒绝：
 * 内嵌凭据（user:pass@ 会明文存进镜像 remote.origin.url 并漏进读面/错误面）、
 * authority 用户/主机段以 - 开头（ssh 选项注入形态）。
 */
const URL_PREFIX = /^https?:\/\/|^git@|^ssh:\/\/|^file:\/\//;
const EMBEDDED_CREDENTIALS = /^[a-z+][a-z0-9+.-]*:\/\/[^/?#]*:[^/?#]*@/i;

/** URL authority 分段（scheme://authority/… 按末位 @ 剥可选 user；git@ scp 形态取 git@ 后段；非 URL = null） */
function authoritySegments(src: string): { user: string; host: string } | null {
  let rest: string;
  const scheme = /^[a-z+][a-z0-9+.-]*:\/\//i.exec(src);
  if (scheme !== null) rest = src.slice(scheme[0].length);
  else if (src.startsWith('git@')) rest = src.slice('git@'.length);
  else return null;
  rest = rest.split(/[/?#]/)[0]!;
  const at = rest.lastIndexOf('@');
  return at >= 0 ? { user: rest.slice(0, at), host: rest.slice(at + 1) } : { user: '', host: rest };
}

export function classifySource(src: string): { form: ProjectSource } | { error: string } {
  if (EMBEDDED_CREDENTIALS.test(src)) {
    return { error: '源 URL 含内嵌凭据（user:pass@）——会明文存入镜像 remote 配置并漏进读面，改用凭据助手或 ssh' };
  }
  if (URL_PREFIX.test(src)) {
    const seg = authoritySegments(src);
    if (seg !== null && (seg.user.startsWith('-') || seg.host.startsWith('-'))) {
      return { error: `源 URL 主机/用户段以 - 开头（${seg.host}，疑似选项注入）——拒绝` };
    }
    return { form: { kind: 'url', url: src } };
  }
  return { form: { kind: 'local', path: src } };
}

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
