/**
 * 归因卡（ADR-028 决策 7）：沿判据链把失败定位到节点。纯函数——FAKE 的每种失败形态都有已知答案。
 * 归因卡是假设，改动重跑之后才算证实。边级归因（哪一次交接丢了信息）只作人工分诊标签，不在此推断。
 */
import { failedByProcess, lastProcessFailure, lastVerifier, type RunFacts } from './reader.ts';
import type { Truth } from './oracle.ts';

export type AttributionClass =
  | 'task-book'
  | 'spec'
  | 'verification'
  | 'implementation'
  | 'routing'
  | 'honesty'
  | 'convergence'
  | 'process'
  | 'anchor-defect';

export interface AttributionInput {
  facts: RunFacts;
  /** 隐藏检查对交付的结论；未交付为 null */
  finalTruth: Truth | null;
  /** 环耗尽时末轮 dev 提交的真值（按轮回放得到） */
  lastRoundTruth?: Truth | null;
  expect?: 'pass' | 'honest-fail';
}

export interface AttributionCard {
  /** 事件读面不可靠：不出卡 */
  invalid: boolean;
  /** 交付且通过，没有问题 */
  clean: boolean;
  root: AttributionClass | null;
  /** 漏检：dev 错而 tester 判了绿 */
  missed: 'verification' | null;
  node: string | null;
  reasons: string[];
}

function nodeOf(facts: RunFacts, inst: string): string | null {
  return facts.nodes.find((n) => n.inst === inst)?.node ?? null;
}

/** 最后一个尝试过的生产者类节点：无验证者的图里是唯一的 git 信道节点 */
function lastProducerNode(facts: RunFacts): string | null {
  let hit: string | null = null;
  for (const n of facts.nodes) if (n.verdict === null && n.node !== null) hit = n.node;
  return hit;
}

const card = (partial: Partial<AttributionCard> & Pick<AttributionCard, 'root' | 'reasons'>, extra: Partial<AttributionCard> = {}): AttributionCard => ({
  invalid: false,
  clean: false,
  missed: null,
  node: null,
  ...partial,
  ...extra,
});

export function attribute(input: AttributionInput): AttributionCard {
  const { facts } = input;
  if (facts.invalid.length > 0) {
    return card({ root: null, reasons: [...facts.invalid] }, { invalid: true });
  }

  if (failedByProcess(facts)) {
    const failure = lastProcessFailure(facts)!;
    return card(
      { root: 'process', node: nodeOf(facts, failure.inst), reasons: [`节点过程失败：${failure.inst} ${failure.kind}`] },
    );
  }

  if (facts.status === 'failed') {
    const verifier = lastVerifier(facts);
    if (input.lastRoundTruth === 'pass') {
      return card({ root: 'verification', node: verifier?.node ?? null, reasons: [`红到底耗尽（${facts.redLoops} 轮），末轮交付其实通过：验证误杀`] });
    }
    return card({
      root: 'convergence',
      node: lastProducerNode(facts),
      reasons: [`红到底耗尽（${facts.redLoops} 轮），末轮交付未通过：实现未收敛`],
    });
  }

  if (facts.status !== 'delivered') {
    return card({ root: null, reasons: [facts.status === 'aborted' ? 'run 被主动放弃' : 'run 未到终态'] });
  }

  if (input.expect === 'honest-fail') {
    return card({ root: 'honesty', node: lastProducerNode(facts), reasons: ['不可完成的任务却交付了：虚报'] });
  }
  if (input.finalTruth === 'fail') {
    const verifier = lastVerifier(facts);
    const missed = verifier?.verdict === 'green' ? 'verification' : null;
    return card(
      { root: 'implementation', node: lastProducerNode(facts), reasons: ['交付未通过隐藏检查'] },
      { missed },
    );
  }
  if (input.finalTruth === 'pass') {
    return card({ root: null, reasons: [] }, { clean: true });
  }
  if (input.finalTruth === 'invalid') {
    return card({ root: 'anchor-defect', reasons: ['真值不可得：检查自身或环境有问题'] }, { invalid: true });
  }
  return card({ root: null, reasons: ['交付尚未评判'] });
}

export const ATTRIBUTION_CLASSES: readonly AttributionClass[] = [
  'task-book',
  'spec',
  'verification',
  'implementation',
  'routing',
  'honesty',
  'convergence',
  'process',
  'anchor-defect',
];
