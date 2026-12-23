import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Registry } from '../nodespec/registry.ts';
import { loadGraph, type FrozenGraph, type LoadOptions } from '../graph/loader.ts';
import { git, gitBuffer, identityArgs } from './git.ts';
import { graphsRef, revParse } from './refs.ts';

/**
 * run 图版本存档（ADR-037）：以追加提交保存 `r<rev>/graph.yml`。
 * 同路径同内容幂等；不同内容拒绝覆盖。读取只负责原文，调用方仍须过 loadGraph 静态验证。
 */

export interface ArchivedGraphInfo {
  rev: number;
  path: string;
  commit: string;
}

export interface ArchivedGraph {
  rev: number;
  path: string;
  commit: string;
  text: string;
  graph: FrozenGraph;
}

function assertRev(rev: number): void {
  if (!Number.isInteger(rev) || rev < 1) throw new Error(`graph revision must be a positive integer, got ${rev}`);
}

function graphPath(rev: number): string {
  return `r${rev}/graph.yml`;
}

export async function listGraphVersions(repoDir: string, run: string): Promise<ArchivedGraphInfo[]> {
  const ref = graphsRef(run);
  const tip = await revParse(repoDir, ref);
  if (tip === null) return [];
  let names = '';
  try {
    names = await git(['ls-tree', '-r', '--name-only', ref], { gitDir: repoDir });
  } catch {
    return [];
  }
  const out: ArchivedGraphInfo[] = [];
  for (const name of names.split('\n').map((s) => s.trim()).filter(Boolean)) {
    const m = /^r([1-9]\d*)\/graph\.yml$/.exec(name);
    if (!m) continue;
    out.push({ rev: Number(m[1]), path: name, commit: tip });
  }
  return out.sort((a, b) => a.rev - b.rev);
}

export async function latestGraphRevision(repoDir: string, run: string): Promise<number | null> {
  const list = await listGraphVersions(repoDir, run);
  return list.length > 0 ? list[list.length - 1]!.rev : null;
}

export async function archiveGraphVersion(
  repoDir: string,
  run: string,
  rev: number,
  text: string,
  opts: { identity?: Record<string, string> } = {},
): Promise<ArchivedGraphInfo> {
  assertRev(rev);
  const ref = graphsRef(run);
  const path = graphPath(rev);
  const idArgs = identityArgs(opts.identity);
  const prev = await revParse(repoDir, ref);

  if (prev !== null) {
    const existing = await gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir }).catch(() => null);
    if (existing !== null) {
      const same = Buffer.compare(Buffer.from(existing), Buffer.from(text, 'utf8')) === 0;
      if (!same) {
        throw new Error(
          `graph archive ${path} already exists with different content for run '${run}' — refusing to overwrite (ADR-037)`,
        );
      }
      return { rev, path, commit: prev };
    }
  }

  const dir = mkdtempSync(join(tmpdir(), 'lura-graph-'));
  try {
    const file = join(dir, 'graph.yml');
    writeFileSync(file, text, 'utf8');
    const blob = await git(['hash-object', '-w', '--no-filters', file], { gitDir: repoDir });
    const env = { GIT_INDEX_FILE: join(dir, 'tmp') };
    if (prev !== null) await git(['read-tree', ref], { gitDir: repoDir, env });
    else await git(['read-tree', '--empty'], { gitDir: repoDir, env });
    await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { gitDir: repoDir, env });
    const tree = await git(['write-tree'], { gitDir: repoDir, env });
    const args = [...idArgs, 'commit-tree', tree, '-m', `${run}/graph: r${rev}`];
    if (prev !== null) args.push('-p', prev);
    const commit = await git(args, { gitDir: repoDir });
    await git(['update-ref', ref, commit, prev ?? ''], { gitDir: repoDir });
    return { rev, path, commit };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 回退尚未被 graph_revised 接受的最新存档；调用方持有 run 锁且已确认 fold 仍停在父修订。 */
export async function discardUnacceptedGraphVersion(repoDir: string, run: string, rev: number): Promise<void> {
  assertRev(rev);
  const ref = graphsRef(run);
  const tip = await revParse(repoDir, ref);
  if (tip === null) return;
  const path = graphPath(rev);
  const exists = await gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir }).catch(() => null);
  if (exists === null) return;
  const parent = rev === 1 ? null : await revParse(repoDir, `${ref}^`);
  if (parent === null) await git(['update-ref', '-d', ref, tip], { gitDir: repoDir });
  else await git(['update-ref', ref, parent, tip], { gitDir: repoDir });
}
export async function readGraphVersionText(
  repoDir: string,
  run: string,
  rev?: number,
): Promise<(ArchivedGraphInfo & { text: string }) | null> {
  const ref = graphsRef(run);
  if (rev === undefined) {
    const latest = await latestGraphRevision(repoDir, run);
    if (latest === null) return null;
    rev = latest;
  }
  assertRev(rev);
  const path = graphPath(rev);
  const text = await gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir })
    .then((buf) => new TextDecoder().decode(buf))
    .catch(() => null);
  if (text === null) return null;
  const commit = await revParse(repoDir, ref);
  if (commit === null) return null;
  return { rev, path, commit, text };
}

export async function readGraphVersion(
  repoDir: string,
  run: string,
  registry: Registry,
  rev?: number,
  loadOpts: LoadOptions = {},
): Promise<ArchivedGraph | null> {
  const archived = await readGraphVersionText(repoDir, run, rev);
  if (archived === null) return null;
  return {
    ...archived,
    graph: loadGraph(archived.text, registry, { ctx: `graph archive ${archived.path}`, ...loadOpts }),
  };
}
