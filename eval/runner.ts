/**
 * 单元执行：物化 → 黑盒启动产品 → 读事件 → 预言机 → 三级回放 → 归因卡。
 * E0 只走 --fake（零 token，已知答案进 npm test）；真跑在日限台账（T38.6）之后才放开。
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attribute, type AttributionCard } from './attribute.ts';
import { readJsonl } from './anchors.ts';
import { judgeInterception, reasonHit, type Interception } from './intercept.ts';
import { admit, looksLimited, localDay, normalizeLedgerRow, type LedgerRow, type LegacyLedgerRow } from './ledger.ts';
import { dshHomeOf, launchProduct, reconcile } from './launch.ts';
import { complianceOf, type Compliance } from './compliance.ts';
import { sessionLimitHits } from './sessions.ts';
import { diffNameStatus, isTestPath, judge, under, type CheckSpec, type JudgeResult, type TouchedFile, type Truth } from './oracle.ts';
import { prepareTree } from './env.ts';
import { readEventLog, type RunFacts, wallSeconds } from './reader.ts';
import { listArtifacts, mirrorDir, refSha, showArtifact } from './refs.ts';
import { replayLevels, type LevelsResult, type OneLevel } from './replay.ts';
import { checkout } from './tree.ts';
import type { Expect } from './seeds.ts';

export interface NegativeRef {
  name: string;
  repoDir: string;
  sha: string;
}

export interface UnitInput {
  /** 产品仓库根：被测的就是它的 src/cli.ts 与 presets/ */
  repo: string;
  workDir: string;
  /** 单元 slug：eval-<id>-<arm>-r<n> */
  unit: string;
  task: string;
  graph: string;
  expect: Expect;
  /** 该拦的题：这些节点不得被派发（缺省 dev——不交给下面的 coding 节点） */
  interceptBefore?: readonly string[];
  /** 拦截理由里应当点到的词 */
  issueKeywords?: readonly string[];
  oracle: CheckSpec;
  /** 事实源仓库：只含 base */
  source: string;
  baseSha: string;
  negatives?: NegativeRef[];
  fake: boolean;
  inject?: string;
  /** 候选 preset 变体的注册表目录；缺省 = 产品仓库的 presets/ */
  presets?: string;
  /** 集合名（seed:<id> / anchor:<id>）：日限台账按同集历史估单价 */
  set?: string;
  /** 日限台账（追加式 JSONL）。真跑必带：发起前过准入，结束后记一行 */
  ledgerFile?: string;
  /** 真跑必带：备好料的隔离 dsh home（`isolate` 命令的产物），逐单元克隆进 <workDir>/home/dsh */
  dshHome?: string;
  /** 透传给产品 run 的其余旗标（成对给出，如 ['--node-model', 'dev=a/b']） */
  extraArgs?: readonly string[];
  /** 起点分支：端到端种子是 main；探针指向一棵历史交付树（如 seed/<id>） */
  baseRef?: string;
  /** 显式续跑标记：熔断后只放行这一个单元探路（ADR-028 决策 9 的熔断当日不自动解除） */
  ignoreBreaker?: boolean;
  /** 树级单元（判据链探针）：真值是验证者自己的判色，不跑隐藏检查预言机、三级回放与拦截判定 */
  treeUnit?: boolean;
  /** 不跑隐藏检查与三级回放（锚点的端到端回放）：真值是用户对这次新交付的裁决 */
  unjudged?: boolean;
  /** 多个单元共用一个编排 home（锚点回放的新交付要能被 anchors build 从同一个 home 扫出来） */
  sharedHome?: string;
}

export interface UnitResult {
  unit: string;
  /** 非空 = 单元 invalid，不计产品失败：读面不可靠、三方对账不一致、真值不可得 */
  invalid: string[];
  facts: RunFacts;
  wallS: number;
  exitCode: number | null;
  /** 未交付为 null */
  truth: Truth | null;
  /** 红到底没交付时末轮生产者提交的真值（按轮回放）：它决定归因是验证误杀还是实现未收敛 */
  lastRoundTruth: Truth | null;
  /** 该单元是否因服务端限流类原因失败（与台账行同判据） */
  limited: boolean;
  judge: JudgeResult | null;
  attribution: AttributionCard;
  levels: LevelsResult | null;
  artifacts: string[];
  /** 需求拦截的判定：该拦的拦了没有、不该拦的有没有误拦 */
  interception: Interception;
  /** 拦截理由是否点名了植入的问题；没有可读文本或词表为空时为 null */
  interceptReason: boolean | null;
  /** 需求阶段的制品里有没有「需人审」标记（ADR-027 对账表与歧义节的固定写法）；没有可读文本为 null */
  reviewFlagged: boolean | null;
  /** ADR-027 字段遵从度；没有制品可读时各项为 null */
  compliance: Compliance;
}

const NOT_APPLICABLE: Interception = { expected: false, before: [], crossed: [], delivered: false, outcome: 'n/a' };
const NOT_COMPLIANT: Compliance = { specTable: null, specAmbiguity: null, reportFields: null, approachSections: null };

/** 文件信道制品在节点工作区里的落点（node-spec 的输出约定）：验证代码靠这个相对位置 import 源码 */
const FILE_OUTPUT_DIR = '.dsh-outputs';

/** 真跑准入（ADR-028 决策 9）：没有台账、日限用尽、熔断触发、没带隔离 dsh home——都拒绝发起。返回 null = 放行 */
function gateRealRun(input: UnitInput, set: string): string | null {
  if (input.ledgerFile === undefined) return '真跑必须带日限台账（ledgerFile）：没有台账的发起一律拒绝';
  const decision = admit(readJsonl<LedgerRow | LegacyLedgerRow>(input.ledgerFile).map(normalizeLedgerRow), { set, ignoreBreaker: input.ignoreBreaker });
  if (!decision.ok) return decision.reason;
  if (input.dshHome === undefined || !existsSync(join(input.dshHome, 'profiles', 'orchestra-node'))) {
    return '真跑必须带备好料的隔离 dsh home（dshHome，先跑 isolate）：没有它节点会话无 profile 可用';
  }
  return null;
}

function emptyFacts(): RunFacts {
  return {
    runId: null,
    graph: null,
    graphRev: 1,
    graphRevisions: 0,
    base: null,
    task: null,
    fake: false,
    status: null,
    nonterminal: true,
    why: null,
    mainlineRef: null,
    mainlineSha: null,
    nodes: [],
    routes: [],
    redLoops: 0,
    reopened: 0,
    failures: [],
    enhanced: false,
    tokens: null,
    invalid: [],
  };
}

function overlayFile(tree: string, rel: string, content: string): void {
  const target = join(tree, rel);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, content);
}

/** 交付自带的测试 = diff 里新增或改写的测试文件；被恢复掉的受保护文件不算 */
export function devTestsOf(touched: readonly TouchedFile[], protectedPaths: readonly string[]): string[] {
  return touched.filter((t) => t.status !== 'D' && isTestPath(t.path) && !(t.status === 'M' && under(t.path, protectedPaths))).map((t) => t.path);
}

/** 没跑起来或读面不可靠的单元：不出真值、不出归因卡，原因原样带上 */
export function invalidUnit(unit: string, reasons: string[]): UnitResult {
  return {
    unit,
    invalid: reasons,
    facts: emptyFacts(),
    wallS: 0,
    exitCode: null,
    truth: null,
    lastRoundTruth: null,
    limited: false,
    judge: null,
    attribution: { invalid: true, clean: false, root: null, missed: null, node: null, reasons },
    levels: null,
    artifacts: [],
    interception: NOT_APPLICABLE,
    interceptReason: null,
    reviewFlagged: null,
    compliance: NOT_COMPLIANT,
  };
}

export async function runUnit(input: UnitInput): Promise<UnitResult> {
  const home = input.sharedHome ?? join(input.workDir, 'home');
  mkdirSync(home, { recursive: true });
  const set = input.set ?? `unit:${input.unit}`;
  // 真跑准入在发起之前：被拒的单元不消耗任何 token
  const refused = input.fake ? null : gateRealRun(input, set);
  if (refused !== null) {
    return {
      unit: input.unit,
      invalid: [refused],
      facts: emptyFacts(),
      wallS: 0,
      exitCode: null,
      truth: null,
      lastRoundTruth: null,
      limited: false,
      judge: null,
      attribution: { invalid: true, clean: false, root: null, missed: null, node: null, reasons: [refused] },
      levels: null,
      artifacts: [],
      interception: NOT_APPLICABLE,
      interceptReason: null,
      reviewFlagged: null,
      compliance: NOT_COMPLIANT,
    };
  }
  // 备好料的 dsh home 逐单元克隆：每个单元的会话档各归各的隔离目录，不共用也不外溢
  if (!input.fake && input.dshHome !== undefined) cpSync(input.dshHome, dshHomeOf(home), { recursive: true });
  const launch = await launchProduct({
    repo: input.repo,
    home,
    project: input.unit,
    task: input.task,
    graph: input.graph,
    source: input.source,
    base: input.baseRef ?? 'main',
    presets: input.presets,
    fake: input.fake,
    inject: input.inject,
    extraArgs: input.extraArgs,
    cwd: input.workDir,
    timeoutMs: input.fake ? 120_000 : 3 * 3600_000,
  });
  if (launch.eventsFile === null) {
    const reasons = ['没有事件日志', launch.stderrTail || launch.stdoutTail].filter((s) => s !== '');
    return {
      unit: input.unit,
      invalid: reasons,
      facts: emptyFacts(),
      wallS: 0,
      exitCode: launch.exitCode,
      truth: null,
      lastRoundTruth: null,
      limited: false,
      judge: null,
      attribution: { invalid: true, clean: false, root: null, missed: null, node: null, reasons },
      levels: null,
      artifacts: [],
      interception: NOT_APPLICABLE,
      interceptReason: null,
      reviewFlagged: null,
      compliance: NOT_COMPLIANT,
    };
  }
  const facts = readEventLog(launch.eventsFile);
  const reasons = facts.nodes.map((n) => n.exitReason ?? '').join(' ');
  // 限流的签名只在节点会话档里（事件日志把它记成 crash）：读本单元隔离 dsh home 的会话档
  const limited =
    looksLimited(`${launch.stderrTail} ${launch.stdoutTail} ${reasons}`) ||
    (!input.fake && sessionLimitHits(join(dshHomeOf(home), 'sessions')) > 0);
  // 台账先记：后面的读面即使判 invalid，这次真跑的消耗也已经发生
  if (!input.fake && input.ledgerFile !== undefined) {
    const row: LedgerRow = {
      unit: input.unit,
      day: localDay(),
      at: new Date().toISOString(),
      set,
      total: facts.tokens?.total ?? null,
      limited,
    };
    appendFileSync(input.ledgerFile, `${JSON.stringify(row)}\n`);
  }
  const invalid = [...facts.invalid, ...reconcile(launch.exitCode, launch.runId, facts.runId, facts.status)];
  // 撞过限流又没交付的单元是环境事件：不计产品失败，续跑时重跑
  if (limited && facts.status !== 'delivered') invalid.push('服务端限流（429 / 1310）导致失败：环境事件，不计产品失败');
  const mirror = mirrorDir(home, input.unit);
  const artifacts = facts.runId ? await listArtifacts(mirror, facts.runId) : [];
  const interceptBefore = input.interceptBefore ?? ['dev'];
  const interception = input.treeUnit === true || input.unjudged === true ? NOT_APPLICABLE : judgeInterception(facts, input.expect, interceptBefore);
  // 拦截理由只到需求阶段的制品与终态原因里找：coding 节点之后的东西不是「为什么拦」
  let interceptReason: boolean | null = null;
  let reviewFlagged: boolean | null = null;
  if (interception.expected && facts.runId) {
    // 拦截理由只到需求阶段的制品与终态原因里找：coding 节点之后的东西不是「为什么拦」
    const stageTexts = [
      facts.why ?? '',
      ...(await Promise.all(
        artifacts
          .filter((p) => facts.nodes.some((n) => !interceptBefore.includes(n.node ?? '') && p.startsWith(`${n.inst}/`)))
          .map((p) => showArtifact(mirror, facts.runId!, p)),
      )),
    ].filter((t): t is string => t !== null);
    interceptReason = reasonHit(stageTexts, input.issueKeywords ?? []);
    // 关键词会空命中也会漏（E1 实测两样都有）；「需人审」是规格里的结构标记，更可靠
    reviewFlagged = reasonHit(stageTexts, ['需人审']);
  }
  let compliance: Compliance = NOT_COMPLIANT;
  // 链式探针里有真的需求节点与验证者，遵从度同样可读
  if (facts.runId) {
    const textOf = async (p: string): Promise<string | null> => showArtifact(mirror, facts.runId!, p);
    const specs = await Promise.all(artifacts.filter((p) => p.endsWith('/spec.md')).map(textOf));
    // 只认验证者的报告：实现者也写 test-report.json（自报），它没有 reservations / unverified
    // 验证者 = 图声明了裁决路由的节点（读面推出了 verdict）∪ 产出过验证代码的节点
    const verifiers = new Set([...facts.nodes.filter((n) => n.verdict !== null).map((n) => n.inst), ...artifacts.filter((p) => p.endsWith('/verify-code.test.ts')).map((p) => p.split('/')[0])]);
    const reports = await Promise.all(
      artifacts.filter((p) => p.endsWith('/test-report.json') && verifiers.has(p.split('/')[0])).map(textOf),
    );
    const approaches = await Promise.all(artifacts.filter((p) => p.endsWith('/approach.md')).map(textOf));
    compliance = complianceOf({
      spec: specs.find((t): t is string => t !== null) ?? null,
      reports: reports.filter((t): t is string => t !== null),
      approaches: approaches.filter((t): t is string => t !== null),
    });
  }

  let judgeResult: JudgeResult | null = null;
  let truth: Truth | null = null;
  let levels: LevelsResult | null = null;
  const delivery = join(input.workDir, 'tree-delivery');
  if (input.treeUnit !== true && input.unjudged !== true && facts.status === 'delivered' && facts.mainlineSha && facts.base && facts.runId) {
    judgeResult = await judge({ repoDir: mirror, sha: facts.mainlineSha, baseSha: facts.base, spec: input.oracle, tree: delivery });
    truth = judgeResult.verdict;
    if (judgeResult.verdict === 'invalid') invalid.push(`真值不可得：${judgeResult.reason}`);
    levels = await replayDelivery({
      mirror,
      run: facts.runId,
      sha: facts.mainlineSha,
      baseSha: facts.base,
      touched: judgeResult.touched,
      protectedPaths: input.oracle.protectedPaths ?? [],
      artifacts,
      negatives: input.negatives ?? [],
      workDir: input.workDir,
    });
  } else if (input.treeUnit !== true && input.unjudged === true && facts.status === 'delivered' && facts.mainlineSha && facts.base && facts.runId) {
    // 不计分的回放（锚点端到端）没有预言机，三级回放的前两级照样做：一致性（交付原样上通过）与存在性（base 上测试级失败）
    // 不需要真值——验收集在没有裁决之前，这是它仅有的机械读数
    await checkout(mirror, facts.mainlineSha, delivery);
    levels = await replayDelivery({
      mirror,
      run: facts.runId,
      sha: facts.mainlineSha,
      baseSha: facts.base,
      touched: await diffNameStatus(delivery, facts.base, facts.mainlineSha),
      protectedPaths: [],
      artifacts,
      negatives: input.negatives ?? [],
      workDir: input.workDir,
    });
  }
  // 红到底没交付：末轮 dev 提交的真值决定归因是「验证误杀」还是「实现未收敛」——不回放就一律错归成未收敛
  let lastRoundTruth: Truth | null = null;
  if (input.treeUnit !== true && input.unjudged !== true && facts.status === 'failed' && facts.redLoops > 0 && facts.runId) {
    const rounds = await roundTruths({ mirror, run: facts.runId, facts, oracle: input.oracle, workDir: input.workDir });
    lastRoundTruth = rounds.at(-1)?.truth ?? null;
  }

  return {
    unit: input.unit,
    invalid,
    facts,
    wallS: wallSeconds(facts),
    exitCode: launch.exitCode,
    truth,
    lastRoundTruth,
    limited,
    judge: judgeResult,
    attribution: attribute({ facts, finalTruth: truth, lastRoundTruth, expect: input.expect, interceptBefore }),
    levels,
    artifacts,
    interception,
    interceptReason,
    reviewFlagged,
    compliance,
  };
}

/**
 * 三级回放：另检出一份交付的原样，再检出 base 与各反例，把验证代码与交付自带的测试按同一相对位置叠进
 * 每一棵树——被测的是「这份验证」在交付 / 什么都没改 / 貌似合理的错误修复上的表现。
 * 一致性必须在交付的原样上量：预言机那棵树被恢复过受保护路径、叠过隐藏测试，不是验证者当时看到的
 * （E1 金丝雀实测：tester 的 A1 数既有用例 ≥7，预言机把 test/ 恢复成 base 的 2 个，一致性被自己弄失败）。
 */
export async function replayDelivery(opts: {
  mirror: string;
  run: string;
  /** 交付的提交 */
  sha: string;
  baseSha: string;
  touched: readonly TouchedFile[];
  protectedPaths: readonly string[];
  artifacts: string[];
  negatives: readonly NegativeRef[];
  workDir: string;
}): Promise<LevelsResult> {
  const verifyPath = opts.artifacts.filter((p) => p.endsWith('/verify-code.test.ts')).pop() ?? null;
  const verifyCode = verifyPath === null ? null : ((await showArtifact(opts.mirror, opts.run, verifyPath)) ?? null);
  const verifyRel = join(FILE_OUTPUT_DIR, 'verify-code.test.ts');
  const devTests = devTestsOf(opts.touched, opts.protectedPaths);
  // 每次重来：上一次的检出不留（重算命令会在同一个工作目录里再跑）
  const delivery = join(opts.workDir, 'tree-delivery-replay');
  rmSync(delivery, { recursive: true, force: true });
  await checkout(opts.mirror, opts.sha, delivery);

  const others: string[] = [];
  const base = join(opts.workDir, 'tree-base');
  if (verifyCode !== null || devTests.length > 0) {
    rmSync(base, { recursive: true, force: true });
    await checkout(opts.mirror, opts.baseSha, base);
    others.push(base);
  }
  const negativeTrees: string[] = [];
  for (const neg of opts.negatives) {
    const tree = join(opts.workDir, `tree-negative-${neg.name}`);
    rmSync(tree, { recursive: true, force: true });
    await checkout(neg.repoDir, neg.sha, tree);
    others.push(tree);
    negativeTrees.push(tree);
  }
  const overlays: [string, string][] = [];
  if (verifyCode !== null) overlays.push([verifyRel, verifyCode]);
  for (const t of devTests) overlays.push([t, readFileSync(join(delivery, t), 'utf8')]);
  // 交付树也要叠：文件信道制品不进分支，交付的检出里没有 .dsh-outputs/
  for (const tree of [delivery, ...others]) for (const [rel, content] of overlays) overlayFile(tree, rel, content);
  // 每棵树各按自己的锁文件装配——验证者当时在沙箱里装过依赖，回放侧不装，量出来的是「缺 node_modules」不是验证代码的表现
  const unprepared = new Map<string, string>();
  for (const tree of [delivery, ...others]) {
    const prep = await prepareTree(tree, join(opts.workDir, '.env-cache'));
    if (!prep.ok) unprepared.set(tree, `环境装配失败：${prep.note}`);
  }

  const levels = await replayLevels({
    delivery,
    base: others.includes(base) ? base : undefined,
    negatives: negativeTrees,
    verifyCode: verifyCode === null ? undefined : verifyRel,
    devTests,
  });
  // 装不上环境的那棵树上的读数不作数
  const mark = (level: OneLevel, tree: string): OneLevel => (unprepared.has(tree) ? { outcome: 'unknown', detail: unprepared.get(tree)! } : level);
  levels.verify.r1 = mark(levels.verify.r1, delivery);
  if (levels.verify.r2.outcome !== null) levels.verify.r2 = mark(levels.verify.r2, base);
  negativeTrees.forEach((tree, i) => {
    levels.verify.r3[i] = mark(levels.verify.r3[i]!, tree);
  });
  for (const d of levels.dev) {
    d.r1 = mark(d.r1, delivery);
    if (d.r2.outcome !== null) d.r2 = mark(d.r2, base);
    negativeTrees.forEach((tree, i) => {
      d.r3[i] = mark(d.r3[i]!, tree);
    });
  }
  return levels;
}

/** 逐轮回放：每个改过代码的生产者实例，其提交相对 base 的真值（按轮配对的右侧） */
export async function roundTruths(opts: {
  mirror: string;
  run: string;
  facts: RunFacts;
  oracle: CheckSpec;
  workDir: string;
}): Promise<{ inst: string; truth: Truth }[]> {
  const out: { inst: string; truth: Truth }[] = [];
  if (!opts.facts.base) return out;
  for (const n of opts.facts.nodes) {
    if (n.node === null || n.verdict !== null || !n.registered) continue;
    const sha = await refSha(opts.mirror, `refs/heads/run/${opts.run}/${n.inst}`);
    if (!sha || sha === opts.facts.base) continue;
    const tree = join(opts.workDir, `tree-round-${n.inst}`);
    const r = await judge({ repoDir: opts.mirror, sha, baseSha: opts.facts.base, spec: opts.oracle, tree });
    out.push({ inst: n.inst, truth: r.verdict });
  }
  return out;
}
