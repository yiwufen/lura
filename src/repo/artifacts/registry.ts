import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, identityArgs } from '../git.ts';
import { artifactsRef, revParse } from '../refs.ts';

/** 溯源四元组中的身份部分（design §8.3：由搬运工写，不是生产者自述） */
export interface ArtifactMeta {
  run: string;
  node: string;
  attempt: number;
  /** 生产实例（= <node>-<attempt>）：树内命名空间，登记写者的唯一身份 */
  inst: string;
  preset?: string;
  /** 输入引用集（type:实例） */
  inputs?: string[];
}

export interface ArtifactEntry {
  /** 制品树内路径，如 'coding-1/test-report.json'、'.meta/coding-1.json' */
  path: string;
  /** 本地源文件（内容将以 blob 入对象库） */
  file: string;
}

export interface Registration {
  /** 本次登记 commit（版本身份），append-only ref 上的新 tip */
  commit: string;
  blobs: { p: string; sha: string }[];
}

/**
 * 制品树内路径校验（AGENTS.md 编码约定：无 ..、无绝对路径）。
 * 登记与物化两侧都必须过这道校验。
 */
export function assertTreePath(p: string): void {
  const bad =
    p.length === 0 ||
    p.startsWith('/') ||
    p.includes('\\') ||
    p.includes('\0') ||
    p.split('/').some((seg) => seg.length === 0 || seg === '.' || seg === '..');
  if (bad) throw new Error(`invalid artifact tree path: ${JSON.stringify(p)}`);
}

export function buildMetaJson(meta: ArtifactMeta): string {
  return JSON.stringify(meta, null, 2) + '\n';
}

/**
 * plumbing 登记序列（implementation §6.3）：
 * hash-object -w → read-tree（临时 index）→ update-index --cacheinfo →
 * write-tree → commit-tree -p prev → update-ref（CAS）。
 *
 * ref 每次 append-only 前进：update-ref 携带期望旧值做 compare-and-swap，
 * 首登旧值为空串（ref 必须不存在）——单写者不覆盖。
 * 树地址不变量（design §8.3）：条目必须落在 <inst>/ 命名空间下——
 * 一个树路径至多一个登记写者，跨实例同径覆写在构造上不可表达。
 */
const INST_RE = /^[a-z0-9][a-z0-9-]*$/;

export async function registerArtifacts(
  repoDir: string,
  run: string,
  entries: ArtifactEntry[],
  meta: ArtifactMeta,
  opts: { identity?: Record<string, string> } = {},
): Promise<Registration> {
  if (entries.length === 0) throw new Error('no artifacts to register');
  if (meta.run !== run) throw new Error(`meta.run (${meta.run}) does not match run (${run})`);
  if (!INST_RE.test(meta.inst)) throw new Error(`meta.inst ('${meta.inst}') must match ${INST_RE.source}`);
  for (const e of entries) {
    assertTreePath(e.path);
    if (!e.path.startsWith(`${meta.inst}/`)) {
      throw new Error(
        `artifact tree path '${e.path}' must be namespaced under '${meta.inst}/' (one writer per tree path, design §8.3)`,
      );
    }
  }

  const ref = artifactsRef(run);
  const idArgs = identityArgs(opts.identity);
  const metaPath = `.meta/${meta.inst}.json`;
  assertTreePath(metaPath);

  const staging: { path: string; file: string }[] = [
    ...entries,
    { path: metaPath, file: '' }, // 占位，下面写临时文件
  ];
  const indexFile = mkdtempSync(join(tmpdir(), 'dsh-index-'));
  try {
    const metaFile = join(indexFile, 'meta.json');
    writeFileSync(metaFile, buildMetaJson(meta));
    staging[staging.length - 1].file = metaFile;

    const blobs: { p: string; sha: string }[] = [];
    for (const e of staging) {
      const sha = await git(['hash-object', '-w', e.file], { gitDir: repoDir });
      blobs.push({ p: e.path, sha });
    }

    const prev = await revParse(repoDir, ref);
    const env = { GIT_INDEX_FILE: join(indexFile, 'tmp') };
    if (prev) {
      await git(['read-tree', ref], { gitDir: repoDir, env });
    } else {
      await git(['read-tree', '--empty'], { gitDir: repoDir, env });
    }
    for (const b of blobs) {
      await git(['update-index', '--add', '--cacheinfo', `100644,${b.sha},${b.p}`], {
        gitDir: repoDir,
        env,
      });
    }
    const tree = await git(['write-tree'], { gitDir: repoDir, env });
    const msg = `${run}/${meta.node}#${meta.attempt}: +${entries.map((e) => e.path).join(',')}`;
    const commitArgs = [...idArgs, 'commit-tree', tree, '-m', msg];
    if (prev) commitArgs.push('-p', prev);
    const commit = await git(commitArgs, { gitDir: repoDir });

    const refArgs = ['update-ref', ref, commit];
    refArgs.push(prev ?? '');
    await git(refArgs, { gitDir: repoDir });
    return { commit, blobs };
  } finally {
    rmSync(indexFile, { recursive: true, force: true });
  }
}
