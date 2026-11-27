/**
 * 锚点的端到端回放（ADR-028 决策 5）：现役 graph 在一次性源仓上从头实现同一个任务书。
 * 真值来自用户对这次新交付的裁决——回放本身不打分（没有隐藏检查），产出的是一条待裁决的交付。
 * 源仓历史截至 base：只保留起点提交及其祖先，后来的提交（包括已被验收的那一版解）不可达；落一个泄漏哨兵核对这一点。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Anchor, Delivery } from './anchors.ts';
import { git, NO_AUTOCRLF } from './git.ts';
import { mirrorDir } from './refs.ts';
import type { CheckSpec } from './oracle.ts';
import type { SuiteItem } from './suite.ts';

export const ANCHOR_BASE_BRANCH = 'eval-base';

const NO_ORACLE: CheckSpec = { test: [], failToPass: [], passToPass: [] };

export interface AnchorItemInput {
  anchor: Anchor;
  /** 点名一次交付作起点；缺省取真实使用里最早一次已交付的交付——它的 base 在任何解出现之前 */
  delivery?: string;
  /** 镜像仓所在的编排 home：源仓路径不在了就从镜像仓取 */
  home?: string;
  repo: string;
  graph: string;
  arm?: string;
  rep?: number;
  model?: string | null;
  extraArgs?: readonly string[];
  inject?: string;
}

/** 短名：锚点 id 里有斜杠与长串，项目 slug 要短且无斜杠 */
export function shortAnchorId(id: string): string {
  // 连续的分隔符并成一个连字符；过长时留尾段（区分度在尾部），上限 48 字符
  return id.replace(/[^\w.]+/g, '-').replace(/^-+|-+$/g, '').slice(-48);
}

/**
 * 起点交付：缺省取**真实使用**里最早一次已交付的那条。两条约束都有来历——
 * - 只认真实使用：探针、M37 实验与回放的 run，base 是被验证的树（常常就是已做好的解本身），不能当起点；
 * - 取最早：同一任务后来的交付，base 里可能已经含有前一次的解。点名 --delivery 可以越过这两条。
 */
export function startingDelivery(anchor: Anchor, delivery?: string): Delivery {
  const hit =
    delivery !== undefined
      ? anchor.deliveries.find((d) => d.run === delivery && d.base !== null)
      : anchor.deliveries.find((d) => d.source === 'real' && d.status === 'delivered' && d.base !== null) ??
        anchor.deliveries.find((d) => d.source === 'real' && d.base !== null);
  if (hit === undefined) throw new Error(`锚点 ${anchor.id} 没有可作起点的真实交付${delivery === undefined ? '' : `（${delivery}）`}：需要一条带 base 的交付`);
  return hit;
}

/** 一次性源仓：克隆后只留 eval-base 一条引用，可达的历史到起点提交为止 */
export async function materializeAnchorSource(source: string, baseSha: string, dest: string): Promise<void> {
  await git(['clone', '--quiet', '--shared', '--no-checkout', ...NO_AUTOCRLF, source, dest]);
  await git(['checkout', '--quiet', '-b', ANCHOR_BASE_BRANCH, baseSha], { cwd: dest });
  const refs = (await git(['for-each-ref', '--format=%(refname)'], { cwd: dest })).split('\n').filter((r) => r !== '' && r !== `refs/heads/${ANCHOR_BASE_BRANCH}`);
  for (const ref of refs) await git(['update-ref', '-d', ref], { cwd: dest });
}

/** 泄漏哨兵：源仓里除了起点提交，不许有任何别的引用可达（后来的提交里有已被验收的解） */
export async function leakSentinel(src: string, baseSha: string): Promise<string[]> {
  const refs = (await git(['for-each-ref', '--format=%(refname)'], { cwd: src })).split('\n').filter((r) => r !== '');
  const leaked: string[] = [];
  for (const ref of refs) {
    try {
      await git(['merge-base', '--is-ancestor', ref, baseSha], { cwd: src });
    } catch {
      leaked.push(ref);
    }
  }
  return leaked;
}

export function anchorItems(input: AnchorItemInput): SuiteItem[] {
  const anchor = input.anchor;
  const delivery = startingDelivery(anchor, input.delivery);
  const arm = input.arm ?? 'current';
  const slug = `eval-anchor-${shortAnchorId(anchor.id)}-${arm}`;
  return Array.from({ length: input.rep ?? 1 }, (_, i) => ({
    unit: `${slug}-r${i + 1}`,
    set: `anchor:${anchor.id}`,
    model: input.model ?? null,
    build: async (workDir: string) => {
      const mirror = input.home === undefined ? null : mirrorDir(input.home, delivery.project);
      const source = [...anchor.repo.sources, ...(mirror === null ? [] : [mirror])].find((p) => existsSync(p));
      if (source === undefined) throw new Error(`锚点 ${anchor.id} 的源仓与镜像仓都不在了，回放不了`);
      const src = join(workDir, 'tree-src');
      await materializeAnchorSource(source, delivery.base!, src);
      return {
        repo: input.repo,
        task: anchor.task,
        graph: input.graph,
        expect: 'pass' as const,
        oracle: NO_ORACLE,
        source: src,
        baseSha: delivery.base!,
        baseRef: ANCHOR_BASE_BRANCH,
        inject: input.inject,
        extraArgs: input.extraArgs,
        // 没有隐藏检查：真值是用户对这次新交付的裁决
        unjudged: true,
      };
    },
    decorate: async (row) => {
      const leak = await leakSentinel(join(row.workDir, 'tree-src'), delivery.base!);
      row.anchor = { id: anchor.id, delivery: delivery.run, base: delivery.base!, leak };
      if (leak.length > 0) row.invalid.push(`泄漏哨兵：一次性源仓里有起点之后的提交可达（${leak.join('、')}）`);
    },
  }));
}
