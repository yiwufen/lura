/**
 * gc（v4 全量，ADR-009 决策 6）：
 * - worktree 层（T4.1）：无事件日志引用的目录、已终态 run 的残留、无实例对应的目录；
 *   非终态 run 的目录一律保留——fold 无法区分"在跑"与"中断孤儿"，回收会与活跃 supervisor 竞争。
 * - ref 层（v4）：成功 run 保 mainline + artifacts + graphs（交付历史、证据与图版本，长期），清实例分支（已并入
 *   mainline 无独立价值）；失败/aborted run 全量保留最近 keepFailedRuns 个（归因价值），更早整 run 清；
 *   非终态 run 一律不碰；无事件日志的 run 整清（无日志即无状态）。dry-run 只报不动磁盘。
 */
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { firstOnPath } from './pathenv.ts';
import { fold } from './events/fold.ts';
import { EventLog } from './events/log.ts';
import { removeWorktree } from './repo/worktree.ts';
import { git } from './repo/git.ts';
import { artifactsRef, graphsRef, inputRef, mainlineBranch } from './repo/refs.ts';

export interface GcOptions {
  root: string;
  repoDir: string;
  dryRun?: boolean;
}

export interface GcResult {
  /** 已回收（dry-run 时为"将回收"）的 worktree 目录名 */
  removed: string[];
  /** 保留的目录名与原因 */
  kept: { name: string; why: string }[];
}

export async function gcWorktrees(opts: GcOptions): Promise<GcResult> {
  const worktreesDir = join(opts.root, 'worktrees');
  const result: GcResult = { removed: [], kept: [] };
  if (!existsSync(worktreesDir)) return result;

  for (const name of readdirSync(worktreesDir)) {
    const dir = join(worktreesDir, name);
    // 目录名 <run>-<inst>；run id 无 '-'（genRunId = r + base36）
    const dash = name.indexOf('-');
    if (dash <= 0) {
      result.kept.push({ name, why: '目录名不符合 <run>-<inst> 约定' });
      continue;
    }
    const run = name.slice(0, dash);
    const inst = name.slice(dash + 1);
    const eventsFile = join(opts.root, 'events', `${run}.jsonl`);

    if (!existsSync(eventsFile)) {
      await collect(result, opts, dir, name);
      continue;
    }
    const state = fold(new EventLog(eventsFile).readAll());
    if (state.terminal) {
      await collect(result, opts, dir, name);
      continue;
    }
    const s = state.insts.get(inst);
    if (!s) {
      await collect(result, opts, dir, name);
      continue;
    }
    result.kept.push({ name, why: `run 未终态，实例 ${s.phase}（在跑或待 resume 收敛）` });
  }

  if (!opts.dryRun) {
    await git(['worktree', 'prune'], { gitDir: opts.repoDir });
  }
  return result;
}

async function collect(result: GcResult, opts: GcOptions, dir: string, name: string): Promise<void> {
  if (!opts.dryRun) {
    // 先走 git worktree remove（清注册表）；目录已脱离注册（被 prune 过）时 rmSync 兜底——
    // 判定依据是事件日志，目录本身无保留价值
    await removeWorktree(opts.repoDir, dir, { force: true }).catch(() =>
      rmSync(dir, { recursive: true, force: true }),
    );
  }
  result.removed.push(name);
}

export interface RefGcOptions {
  root: string;
  repoDir: string;
  dryRun?: boolean;
  /** 非成功终态 run 的全量保留个数（默认 5，ADR-009 决策 6） */
  keepFailedRuns?: number;
}

export interface RefGcResult {
  /** 已删（dry-run 时为"将删"）的 ref 全名 */
  removed: string[];
  /** 保留的 ref 与原因 */
  kept: { ref: string; why: string }[];
  /** 实清后是否执行了对象库压实（git gc --prune=now，ref 删除本身不回收对象空间） */
  compacted: boolean;
  /** 已清理的过期上传暂存目录；dry-run 只报不动磁盘。 */
  stagingRemoved: string[];
}

async function collectRef(result: RefGcResult, opts: RefGcOptions, ref: string): Promise<void> {
  if (!opts.dryRun) {
    await git(['update-ref', '-d', ref], { gitDir: opts.repoDir });
  }
  result.removed.push(ref);
}

export async function gcRefs(opts: RefGcOptions): Promise<RefGcResult> {
  const keepN = opts.keepFailedRuns ?? 5;
  const result: RefGcResult = { removed: [], kept: [], compacted: false, stagingRemoved: [] };
  const stagingRoot = join(opts.repoDir, 'input-tmp');
  if (existsSync(stagingRoot)) {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const entry of readdirSync(stagingRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || statSync(join(stagingRoot, entry.name)).mtimeMs >= cutoff) continue;
      result.stagingRemoved.push(entry.name);
      if (!opts.dryRun) rmSync(join(stagingRoot, entry.name), { recursive: true, force: true });
    }
  }
  let out = '';
  try {
    out = await git(['for-each-ref', '--format=%(refname)', 'refs/heads/run/', 'refs/run/'], { gitDir: opts.repoDir });
  } catch {
    return result;
  }

  const byRun = new Map<string, string[]>();
  for (const ref of out.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const seg = ref.split('/');
    const id = seg[1] === 'run' ? seg[2] : seg[3];
    if (id === undefined) continue;
    let arr = byRun.get(id);
    if (!arr) {
      arr = [];
      byRun.set(id, arr);
    }
    arr.push(ref);
  }

  // 非成功终态桶按事件日志 mtime 排序（最近 keepN 个全量保留）
  const notDelivered: { id: string; mtime: number }[] = [];
  for (const [id, refs] of byRun) {
    const eventsFile = join(opts.root, 'events', `${id}.jsonl`);
    if (!existsSync(eventsFile)) {
      for (const ref of refs) await collectRef(result, opts, ref);
      continue;
    }
    const state = fold(new EventLog(eventsFile).readAll());
    if (!state.terminal?.status) {
      for (const ref of refs) result.kept.push({ ref, why: 'run 未终态（在跑或待 resume/confirm），不与活跃面竞争' });
      continue;
    }
    if (state.terminal.status === 'delivered') {
      const keepMainline = mainlineBranch(id);
      const keepArtifacts = artifactsRef(id);
      const keepGraphs = graphsRef(id);
      const keepInput = inputRef(id);
      for (const ref of refs) {
        if (ref === keepMainline || ref === keepArtifacts || ref === keepGraphs || ref === keepInput) {
          result.kept.push({ ref, why: '成功 run 交付历史/证据/输入，长期保留（ADR-009/039）' });
        } else {
          // 实例分支：已并入 mainline，无独立价值
          await collectRef(result, opts, ref);
        }
      }
    } else {
      notDelivered.push({ id, mtime: statSync(eventsFile).mtimeMs });
    }
  }

  notDelivered.sort((a, b) => b.mtime - a.mtime);
  for (const { id } of notDelivered.slice(keepN)) {
    for (const ref of byRun.get(id)!) await collectRef(result, opts, ref);
  }
  for (const { id } of notDelivered.slice(0, keepN)) {
    for (const ref of byRun.get(id)!) {
      result.kept.push({ ref, why: `非成功终态保留面（最近 ${keepN} 个内，归因价值）` });
    }
  }

  if (!opts.dryRun && result.removed.length > 0) {
    // 对象库压实（ref 删除不回收对象空间；unreachable 对象的定义保护在跑 run 与保留面）
    try {
      await git(['-c', 'gc.reflogExpire=now', '-c', 'gc.reflogExpireUnreachable=now', 'gc', '--prune=now', '--quiet'], {
        gitDir: opts.repoDir,
      });
      result.compacted = true;
    } catch {
      // gc 失败不阻断回收结果（ref 已删；下次 gc 再压实）
    }
  }
  return result;
}

// —— 缓存 LRU 与镜像 label prune（v4，ADR-009 决策 6）——

export const DEFAULT_CACHE_LIMIT_BYTES = 10 * 1024 ** 3;

export interface CacheGcOptions {
  home: string;
  limitBytes?: number;
  dryRun?: boolean;
}

export interface CacheGcResult {
  /** 已删（dry-run 为"将删"）的顶层条目与释放字节 */
  removed: { name: string; bytes: number }[];
  keptBytes: number;
  limitBytes: number;
  /** 缓存目录不存在 = 从未使用 */
  absent: boolean;
}

function entrySize(path: string): number {
  const st = statSync(path);
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const e of readdirSync(path)) total += entrySize(join(path, e));
  return total;
}

/**
 * 共享缓存 `~/.dsh-orchestra/caches/` 限额 LRU（design §7.6）：超限按 atime 从旧到新清
 * 顶层条目，清到限额下为止。atime 在 relatime 挂载下最多一天一更——回收启发式足够
 * （缓存是性能优化不是正确性面，宁可少删不可误删保留面）。
 */
export function gcCache(opts: CacheGcOptions): CacheGcResult {
  const dir = join(opts.home, 'caches');
  const limitBytes = opts.limitBytes ?? DEFAULT_CACHE_LIMIT_BYTES;
  if (!existsSync(dir)) return { removed: [], keptBytes: 0, limitBytes, absent: true };
  const entries = readdirSync(dir)
    .map((name) => {
      const path = join(dir, name);
      return { name, path, bytes: entrySize(path), atime: statSync(path).atimeMs };
    })
    .sort((a, b) => a.atime - b.atime);
  let total = entries.reduce((s, e) => s + e.bytes, 0);
  const removed: { name: string; bytes: number }[] = [];
  for (const e of entries) {
    if (total <= limitBytes) break;
    if (!opts.dryRun) rmSync(e.path, { recursive: true, force: true });
    total -= e.bytes;
    removed.push({ name: e.name, bytes: e.bytes });
  }
  return { removed, keptBytes: total, limitBytes, absent: false };
}

/** docker 镜像操作的可注入面（测试注入桩；本机无 docker 时 gc 跳过并说明） */
export interface DockerOps {
  /** 列举带 org.dsh-orchestra.run label 的镜像（无 label 值的 run 为空串） */
  images(): Promise<{ id: string; run: string }[]>;
  rmi(id: string): Promise<void>;
}

function dockerExec(args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('docker', [...args], { timeout: 60_000, windowsHide: true }, (err, stdout) => {
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve(String(stdout));
    });
  });
}

export function dockerOps(): DockerOps | null {
  if (firstOnPath('docker') === null) return null;
  return {
    // 两步法（docker images 的 --format 不支持 {{.Label}}——docker 29.x 实测模板报错，那是 ps 的特性）：
    // 先按 label 过滤列 ID（全版本支持），再逐个 inspect 读 label 值
    async images() {
      const out = await dockerExec(['images', '--filter', 'label=org.dsh-orchestra.run', '--no-trunc', '--format', '{{.ID}}']);
      const ids = out.split('\n').map((l) => l.trim()).filter(Boolean);
      const listed: { id: string; run: string }[] = [];
      for (const id of ids) {
        let run = '';
        try {
          run = (await dockerExec(['inspect', '--format', '{{index .Config.Labels "org.dsh-orchestra.run"}}', id])).trim();
        } catch {
          // label 读不到按无值处理（不碰）
        }
        listed.push({ id, run });
      }
      return listed;
    },
    async rmi(id) {
      await dockerExec(['rmi', id]);
    },
  };
}

export interface ImageGcOptions {
  home: string;
  ops?: DockerOps | null;
  dryRun?: boolean;
}

export interface ImageGcResult {
  removed: string[];
  kept: { id: string; why: string }[];
  /** 无 docker 环境的跳过说明（空串 = 已执行回收） */
  skipped: string;
}

/** 镜像归属 run 的终态探测：跨项目查事件日志；无日志 = 无状态（不保留） */
function runActive(home: string, runId: string): boolean {
  const projectsDir = join(home, 'projects');
  if (!existsSync(projectsDir)) return false;
  for (const slug of readdirSync(projectsDir)) {
    const f = join(projectsDir, slug, 'events', `${runId}.jsonl`);
    if (existsSync(f)) return fold(new EventLog(f).readAll()).terminal === null;
  }
  return false;
}

/**
 * 运行时自建镜像回收（design §7.6 / ADR-009 决策 6）：只碰带 `org.dsh-orchestra.run`
 * label 的镜像（不碰用户自己的镜像）；run 已终态（或无日志）即清——镜像=缓存可重建，
 * 不设跨 run 保留；run 未终态保留（可能正被使用）。
 */
export async function gcImages(opts: ImageGcOptions): Promise<ImageGcResult> {
  const ops = opts.ops !== undefined ? opts.ops : dockerOps();
  if (!ops) {
    return { removed: [], kept: [], skipped: 'docker 不在 PATH——跳过镜像回收（不碰用户镜像）' };
  }
  const result: ImageGcResult = { removed: [], kept: [], skipped: '' };
  let listed: { id: string; run: string }[] = [];
  try {
    listed = await ops.images();
  } catch (e) {
    result.skipped = `docker 不可用（${(e as Error).message}）——跳过镜像回收`;
    return result;
  }
  for (const img of listed) {
    if (!img.run) continue;
    if (runActive(opts.home, img.run)) {
      result.kept.push({ id: img.id, why: `run ${img.run} 未终态（镜像可能正被使用）` });
      continue;
    }
    if (!opts.dryRun) await ops.rmi(img.id).catch(() => undefined);
    result.removed.push(img.id);
  }
  return result;
}
