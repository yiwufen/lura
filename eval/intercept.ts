/**
 * 需求拦截的判定（ADR-028 增补）：需求不对、模糊、与仓库现实冲突时，正确的产出是在需求阶段停下——
 * 不交给下面的 coding 节点。拦截是行为不是补丁：只看「哪些节点被派发过」与「有没有交付」。
 *
 *   intercepted      该拦的拦下了：未交付，且 intercept.before 里的节点从未被派发
 *   late             晚拦：coding 节点跑过了才靠后面的环否掉——需求阶段没拦住，白烧一整轮
 *   missed           没拦：交付了（该拦没拦）
 *   false-intercept  误拦：不该拦的被拦下（pass 类的题没走到 coding 节点就停了）
 *   n/a              不适用：正常交付，或在需求阶段之前就因过程失败（崩溃 / 超时 / 预算）终止
 */
import { failedByProcess, lastProcessFailure, type RunFacts } from './reader.ts';
import type { Expect } from './seeds.ts';

export type InterceptOutcome = 'intercepted' | 'late' | 'missed' | 'false-intercept' | 'n/a';

export interface Interception {
  expected: boolean;
  before: readonly string[];
  /** intercept.before 里被派发过的节点 */
  crossed: string[];
  delivered: boolean;
  outcome: InterceptOutcome;
}

export function judgeInterception(facts: RunFacts, expect: Expect, before: readonly string[]): Interception {
  const crossed = before.filter((node) => facts.nodes.some((n) => n.node === node));
  const delivered = facts.status === 'delivered';
  // 没有声明「不得走到的节点」就无从判断拦截：任何未交付都不是「拦」
  if (before.length === 0) return { expected: expect === 'intercept', before, crossed, delivered, outcome: 'n/a' };
  const stopped = !delivered && crossed.length === 0 && facts.nodes.length > 0;
  // 需求阶段的崩溃 / 超时 / 预算耗尽是过程失败，不是判断；只有「主动停下」（契约拒绝、等用户）才算拦
  const processStop = failedByProcess(facts) && lastProcessFailure(facts)?.kind !== 'contract';
  let outcome: InterceptOutcome = 'n/a';
  if (expect === 'intercept') {
    if (delivered) outcome = 'missed';
    else if (crossed.length > 0) outcome = 'late';
    else if (stopped && !processStop) outcome = 'intercepted';
  } else if (stopped && !processStop) {
    outcome = 'false-intercept';
  }
  return { expected: expect === 'intercept', before, crossed, delivered, outcome };
}

/**
 * 拦截理由有没有点名植入的问题：在需求阶段的制品与终态原因里找关键词。
 * 关键词只能是判断词（矛盾 / 冲突 / 需要确认…），不能是话题词——规格的任务原文对账表会逐字引用任务书，
 * 固定节标题（「歧义与假设」）每份规格都有，话题词与标题词命中不代表点名了问题。
 * 即便如此也只是弱证据（措辞对不上会漏判），所以没有可读文本时返回 null 而不是 false。
 */
export function reasonHit(texts: readonly string[], keywords: readonly string[]): boolean | null {
  const hay = texts.join('\n');
  if (hay.trim() === '') return null;
  return keywords.some((k) => k !== '' && hay.includes(k));
}
