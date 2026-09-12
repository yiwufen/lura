/**
 * 集成状态读面（run 交付后「是否已合入 main / 是否已推送 / PR 状态」）：全部查 git/gh
 * 既有事实——零新事件、零新状态字段（ADR-015「merge/pr 是便捷命令层，不进事件词表」
 * 边界不动），本模块纯读，不做任何写（读是读、推是推，「明示才推」不变）。
 *
 * 读法（PR 优先，git 兜底）：
 * - 远程身份 = 镜像 origin 沿本地仓链追到的终点（本地路径源 → 工作副本的 origin，如 GitHub；
 *   rmtsc6dy2d4x6 实测：slug 停在本地路径则 PR 永不可见、ls-remote 本地路径会把物化当推送）。
 * - PR 状态 = `gh pr list --repo <源推导> --head run/<id>/mainline --state all`——GitHub
 *   远程的权威事实，MERGED 同时判定已合入（覆盖 squash/rebase 改写的 ancestry 盲区）；
 *   gh 缺失 / 非 GitHub 远程 = 诚实降级 note，不猜。
 * - 推送 = 仅无 PR 时对终点远程 `ls-remote` 兜底（PR 存在本身蕴含分支已推送；兜底顺带区分
 *   「已推送·未开 PR」悬置态与「未推送」，前者即 pr 出口 push 成功而 gh pr create 失败的形态）。
 * - 合入 = PR MERGED ∨ 镜像源同步后 `merge-base --is-ancestor`（本地合入 / --no-ff /
 *   直推 main 的普适判据；本地路径源无 PR 概念时的唯一判据）。
 * - 本地视角 = into 工作副本内物化分支在否 + 对目标分支的 ancestry（merge 出口对账）；
 *   路径由前端显式提供（与交付出口动作同一持有方式：客户端按项目记忆，服务端零记忆）。
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { git, gitOk } from './git.ts';
import { filePathOf, spawnPlan } from '../pathenv.ts';
import { assertRefComponent, mainlineBranch, refExists, revParse } from './refs.ts';
import { syncMirror } from './project.ts';

/** 网络/外部可执行只读查询的统一超时：尽力而为，挂死不如诚实 unknown */
const REMOTE_TIMEOUT_MS = 10_000;

export type TriState = 'yes' | 'no' | 'unknown';
export type PushState = 'yes' | 'no' | 'diverged' | 'unknown';

export interface PrFact {
  number: number;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  url: string;
}

export interface OriginIntegration {
  mergedIntoBase: TriState;
  /** 判定来源：pr = PR 已合并（squash 场景下 ancestry 不可见）；git = 镜像 ancestry；null = unknown */
  mergedVia: 'pr' | 'git' | null;
  pushed: PushState;
  pr: PrFact | null;
  notes: string[];
}

export interface LocalIntegration {
  into: string;
  /** 本地合入目标分支名（merge 出口的 --branch，缺省与 base 对偶） */
  target: string;
  materialized: TriState;
  mergedIntoBranch: TriState;
  notes: string[];
}

export interface Integration {
  present: boolean;
  /** mainline 短分支名 run/<id>/mainline */
  branch: string;
  sha: string | null;
  base: string;
  origin: OriginIntegration;
  local: LocalIntegration | null;
}

export interface ReadIntegrationOpts {
  /** 项目 bare 镜像——origin 视角统一为项目源仓库视角（与 syncMirror 同一对象） */
  repoDir: string;
  runId: string;
  /** 合入判定的基线分支名（缺省 main——run_started.base 存的是 sha，分支名不在事件日志里，
   *  与 merge/pr 出口的「缺省 main」同源对偶） */
  base: string;
  /** 用户工作副本路径（本地视角；缺省不做本地视角查询） */
  into?: string;
  /** 本地合入目标分支（缺省 = base，与 merge 出口缺省对偶） */
  branch?: string;
  /** gh 可执行覆盖（测试缝；缺省 DSH_ORCHESTRA_GH ?? 'gh'，与 cli cmdPr 同缝） */
  ghBin?: string;
}

export async function readIntegration(opts: ReadIntegrationOpts): Promise<Integration> {
  const ghBin = opts.ghBin ?? process.env.DSH_ORCHESTRA_GH ?? 'gh';
  const branch = mainlineBranch(opts.runId); // runId 分量防注入的唯一执法点（短名由此推导）
  const shortBranch = `run/${opts.runId}/mainline`;
  const sha = await revParse(opts.repoDir, branch);
  if (sha === null) {
    return {
      present: false,
      branch: shortBranch,
      sha: null,
      base: opts.base,
      origin: {
        mergedIntoBase: 'unknown',
        mergedVia: null,
        pushed: 'unknown',
        pr: null,
        notes: ['无 mainline ref——run 未交付或已被回收'],
      },
      local: null,
    };
  }

  const notes: string[] = [];

  // 源同步（尽力而为）：失败时合入判定按未知处理——不静默拿旧镜像冒充最新基线报「未合入」
  let synced = true;
  try {
    await syncMirror(opts.repoDir);
  } catch (e) {
    synced = false;
    notes.push(`源同步失败（合入判定按未知处理）：${tail((e as Error).message)}`);
  }

  // 远程身份追链：镜像 origin 是本地仓时，该仓自己的 origin 才是用户语义里的「远程」
  // （本地路径源项目 = 源工作副本，PR/推送都发生在工作副本的 origin 上）——沿链取终点
  const originUrl = await chaseRemoteUrl(
    await git(['config', '--get', 'remote.origin.url'], { gitDir: opts.repoDir }).catch(() => ''),
  );

  // PR 状态（远程主信号）：--repo 由追链终点远程推导，不依赖 cwd 的仓库上下文（bare 镜像可直接查）
  let pr: PrFact | null = null;
  const slug = originUrl === '' ? null : githubSlug(originUrl);
  if (slug !== null) {
    try {
      const out = await runBin(ghBin, [
        'pr', 'list', '--repo', slug, '--head', shortBranch, '--state', 'all', '--json', 'number,state,url',
      ]);
      pr = pickPr(parsePrList(out));
    } catch (e) {
      notes.push(`gh PR 查询失败（PR 状态不可得）：${tail((e as Error).message)}`);
    }
  } else if (originUrl !== '') {
    notes.push('origin 非 GitHub 远程——PR 状态不适用（以 git 事实为准）');
  } else {
    notes.push('项目无 origin——推送/PR 状态不可得');
  }

  // 推送兜底：仅无 PR 时 ls-remote——对追链终点远程判定；对本地路径查询会把物化进
  // 工作副本的同名分支误当「已推送」（rmtsc6dy2d4x6 实测）。tip 分歧如实标注不冒充一致
  let pushed: PushState = 'unknown';
  if (pr !== null) {
    pushed = 'yes';
  } else if (originUrl !== '') {
    try {
      const out = await git(['ls-remote', originUrl, branch], { gitDir: opts.repoDir, timeoutMs: REMOTE_TIMEOUT_MS });
      const remoteSha = (out.split('\n').find((l) => l.trim() !== '') ?? '').split(/\s+/)[0] ?? '';
      if (remoteSha === '') {
        pushed = 'no';
      } else if (remoteSha.toLowerCase() === sha.toLowerCase()) {
        pushed = 'yes';
      } else {
        pushed = 'diverged';
        notes.push(`origin 分支 tip ${remoteSha.slice(0, 10)} 与 mainline ${sha.slice(0, 10)} 不一致（可能被改写/移动过）`);
      }
    } catch (e) {
      notes.push(`远程分支查询失败：${tail((e as Error).message)}`);
    }
  }

  // 合入判定：PR MERGED 是平台权威 ∨ 镜像 ancestry；源同步失败时不判（留给下次刷新）
  let mergedIntoBase: TriState = 'unknown';
  let mergedVia: 'pr' | 'git' | null = null;
  if (pr?.state === 'MERGED') {
    mergedIntoBase = 'yes';
    mergedVia = 'pr';
  } else if (synced) {
    const baseRef = safeBranchRef(opts.base);
    if (baseRef !== null && (await refExists(opts.repoDir, baseRef))) {
      mergedIntoBase = (await gitOk(['merge-base', '--is-ancestor', sha, baseRef], { gitDir: opts.repoDir }))
        ? 'yes'
        : 'no';
      if (mergedIntoBase === 'yes') mergedVia = 'git';
    } else {
      notes.push(`合入基线分支 ${opts.base} 在源仓库不存在——合入判定不可得`);
    }
  }

  let local: LocalIntegration | null = null;
  if (opts.into !== undefined && opts.into.trim().length > 0) {
    local = await readLocal(opts.into.trim(), opts.branch ?? opts.base, sha, opts.runId);
    const intoOrigin = await chaseRemoteUrl(
      await git(['config', '--get', 'remote.origin.url'], { cwd: opts.into.trim() }).catch(() => ''),
    );
    if (intoOrigin !== '' && originUrl !== '' && intoOrigin !== originUrl) {
      notes.push('工作副本远程与项目源远程不一致——推送/PR 按项目源远程视角判定');
    }
  }

  return {
    present: true,
    branch: shortBranch,
    sha,
    base: opts.base,
    origin: { mergedIntoBase, mergedVia, pushed, pr, notes },
    local,
  };
}

/** 本地视角：into 工作副本内物化与合入的对账（工作副本校验同 cli fetch/merge 入口形态） */
async function readLocal(into: string, targetName: string, sha: string, runId: string): Promise<LocalIntegration> {
  const lnotes: string[] = [];
  const out: LocalIntegration = {
    into,
    target: targetName,
    materialized: 'unknown',
    mergedIntoBranch: 'unknown',
    notes: lnotes,
  };
  if (!existsSync(join(into, '.git'))) {
    lnotes.push(`${into} 不是 git 工作副本——本地视角不可得`);
    return out;
  }
  const targetRef = safeBranchRef(targetName);
  if (targetRef === null) {
    lnotes.push(`目标分支名 ${JSON.stringify(targetName)} 无效`);
    return out;
  }
  const localRef = mainlineBranch(runId);
  out.materialized = (await gitOk(['rev-parse', '--verify', '--quiet', `${localRef}^{commit}`], { cwd: into }))
    ? 'yes'
    : 'no';
  // 对象不在副本（从未物化）时 ancestry 必假——与「未合入」同形，语义仍真：那个 commit 确实不在目标历史里
  out.mergedIntoBranch = (await gitOk(['merge-base', '--is-ancestor', sha, targetRef], { cwd: into })) ? 'yes' : 'no';
  return out;
}

/** 外部可执行只读调用：execFile 无 shell，失败抛带 stderr 尾部的 Error（cli runBin 同型 + 超时缝）。
 *  经 spawnPlan 收口（§6.15）：gh 缝可指向 .cmd shim（Windows 无 shell spawn .cmd 恒 EINVAL） */
function runBin(file: string, binArgs: readonly string[]): Promise<string> {
  const plan = spawnPlan(file, binArgs);
  return new Promise((resolve, reject) => {
    execFile(
      plan.file,
      plan.args,
      { timeout: REMOTE_TIMEOUT_MS, encoding: 'utf8', windowsHide: true, ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) },
      (err, stdout, stderr) => {
        if (err) {
          const t = String(stderr).trim();
          reject(new Error(`${file} 失败：${t.length > 0 ? t.slice(-400) : String(err.message)}`));
        } else {
          resolve(String(stdout));
        }
      },
    );
  });
}

/** gh pr list 的 JSON 输出解析：容错逐项校验，坏项跳过不炸整个读面 */
export function parsePrList(stdout: string): PrFact[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: PrFact[] = [];
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o.number !== 'number' || typeof o.url !== 'string') continue;
    if (o.state !== 'OPEN' && o.state !== 'MERGED' && o.state !== 'CLOSED') continue;
    out.push({ number: o.number, state: o.state, url: o.url });
  }
  return out;
}

/** 多 PR（重开等）取代表：MERGED 最能回答「进没进 main」，其次 OPEN，其余取首个 */
export function pickPr(list: PrFact[]): PrFact | null {
  return list.find((p) => p.state === 'MERGED') ?? list.find((p) => p.state === 'OPEN') ?? list[0] ?? null;
}

/** GitHub 远程 URL → owner/repo（gh --repo 用）；非 GitHub 形态返回 null（PR 概念不适用） */
export function githubSlug(url: string): string | null {
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
  return m !== null ? `${m[1]}/${m[2]}` : null;
}

/**
 * 远程身份追链：镜像 origin 常是本地路径源（= 用户工作副本），而推送/PR 发生在该副本的
 * origin 上——沿「本地仓 → 其 origin」追到网络 URL 终点（限 3 跳防环）。纯本地链（终点仍是
 * 本地路径）原样返回：无 GitHub 时推送/PR 语义退化为「项目源仓视角」，与既往一致。
 */
export async function chaseRemoteUrl(url: string, depth = 0): Promise<string> {
  if (url === '' || depth >= 3) return url;
  const raw = filePathOf(url);
  if (!isAbsolute(raw)) return url;
  const next = await git(['config', '--get', 'remote.origin.url'], { cwd: raw }).catch(() => '');
  if (next === '' || next === url) return url;
  return chaseRemoteUrl(next, depth + 1);
}

function tail(msg: string): string {
  return msg.length > 200 ? `…${msg.slice(-200)}` : msg;
}

/** 分支名 → refs/heads/ 全名；非法名字返回 null（读面不抛，降级为 note） */
function safeBranchRef(name: string): string | null {
  try {
    assertRefComponent(name);
    return `refs/heads/${name}`;
  } catch {
    return null;
  }
}
