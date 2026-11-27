/**
 * dsh-orchestra 评估流水线入口（ADR-028）。不做产品子命令——那会进 dist 发布物。
 * 用法：node eval/cli.ts <command> [args]
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIONS,
  DEFECT_CATEGORIES,
  DEFAULT_ANCHOR_STORE,
  latestVerdicts,
  loadAnchors,
  parseDefect,
  pendingOf,
  readJsonl,
  recordVerdict,
  scanDeliveries,
  buildAnchors,
  type Anchor,
  type Prefill,
} from './anchors.ts';
import { buildSeed, loadSeeds, validateSeed, type SeedCase } from './seeds.ts';
import { DEFAULT_EVAL_HOME, prepareIsolation, realDshHome } from './isolate.ts';
import { dshHomeOf } from './launch.ts';
import { graphNodes } from './graphs.ts';
import { readRows, runSuite, type SuiteItem, type SuiteRow } from './suite.ts';
import { renderReport, summarize } from './report.ts';
import { harvest, renderHarvest } from './harvest.ts';
import { homedir } from 'node:os';
import { runUnit, type UnitResult } from './runner.ts';

export const PRODUCT_REPO = join(import.meta.dirname, '..');

export type FlagValue = string | true | string[];

export interface Args {
  cmd: string;
  flags: Map<string, FlagValue>;
  positional: string[];
}

/** `--k v`、`--k=v`、`--flag`；重复的 `--k` 累积成数组；首个非旗标是命令，其余是位置参数 */
export function parseArgs(argv: readonly string[]): Args {
  const out: Args = { cmd: '', flags: new Map(), positional: [] };
  const add = (key: string, value: string | true): void => {
    const prev = out.flags.get(key);
    if (prev === undefined) out.flags.set(key, value);
    else if (Array.isArray(prev)) prev.push(String(value));
    else out.flags.set(key, [String(prev), String(value)]);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) add(a.slice(2, eq), a.slice(eq + 1));
      else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) add(a.slice(2), argv[++i]!);
      else add(a.slice(2), true);
    } else if (out.cmd === '') out.cmd = a;
    else out.positional.push(a);
  }
  return out;
}

export const USAGE = `usage: node eval/cli.ts <command> [args]

commands:
  validate [seed]              种子自校验：base 必败、参考解必过且不违纪、mutant 被隐藏检查抓到（零 token）
  seeds fake [--seed <id>] [--inject <node>=<mode>[,...]] [--graph <name>]
                               用 FAKE 桩跑种子集并出单元读数——评估器自身的已知答案巡检（零 token）
  isolate [--home <dir>] [--repo <path>] [--presets <dir>] [--dsh-home <real>] [--skip-credentials]
                               真跑前备料三个 home（零 token）：注册表与 profile 由产品装进隔离 home，provider 配置与凭据从
                               真实 dsh home 只读拷入，再由产品的 doctor --verify 体检；--home 缺省 ~/.dsh-orchestra-eval/home
  run seeds [--graph <name>] [--arm <name>] [--rep <n>] [--seed <id>] [--concurrency <n>] [--dir <dir>] [--rerun]
            [--real [--model <provider/model>] [--dsh-home <dir>]] [--inject <node>=<mode>[,...]]
                               种子集 × 图：编排出单元、并发跑、结果落盘可续跑，末尾出报告。缺省 FAKE（零 token）；
                               --real 真模型（须先 isolate；逐节点钉参考档，缺省 glm-5.3-flash；过日限台账，熔断即停）
  report [--dir <dir>]
                               把结果目录里的 results.jsonl 聚合成 k/N、归因分布与成本；--dir 缺省取最近一次 run
  anchors build --home <dir> [--anchors <dir>] [--prefill <jsonl>] [--graph <前缀>] [--include-fake]
                               通道 A：从真实 home 建锚点、归并任务、推断处置（只读；提案不等于真值）
                               --include-fake 只供 FAKE 桩搭的合成使用史，真实使用不带
                               --run-source probe|replay|m37 标记这批 run 的来路；--origin <url> 在 origin 链到不了远端时强制仓库身份
  anchors list [--anchors <dir>] [--pending]
                               锚点与档位；--pending 只列待办：未落地且未裁决、合并后有返工、预填待确认
  harvest --home <dir> [--anchors <dir>] [--recent N]
                               真实使用回访（只读）：终态分布、注册表对账、失败分层、成本中位数、裁决待办
  verdict --anchors <dir> --run <id> [--met yes|partial|no] [--defect <类别>:<要点>]... [--action <处置>] [--note <text>] [--adopt]
                               通道 B：记录一条已确认的裁决；--adopt = 把该 run 最新的提案原样确认
缺陷类别：${DEFECT_CATEGORIES.join(' | ')}
处置：${ACTIONS.join(' | ')}
`;

type Out = (s: string) => void;

const single = (args: Args, name: string): string | undefined => {
  const v = args.flags.get(name);
  return typeof v === 'string' ? v : undefined;
};

const many = (args: Args, name: string): string[] => {
  const v = args.flags.get(name);
  if (Array.isArray(v)) return v;
  return typeof v === 'string' ? [v] : [];
};

function withWork<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-eval-'));
  return fn(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/** 只留选中的种子；一个都没选中时如实说，不静默返回空 */
async function selectSeeds(only: string | undefined): Promise<SeedCase[]> {
  const all = await loadSeeds();
  return only === undefined ? all : all.filter((s) => s.id === only);
}

async function cmdValidate(args: Args, out: Out): Promise<number> {
  const seeds = await selectSeeds(args.positional[0] ?? single(args, 'seed'));
  if (seeds.length === 0) {
    out(`no seed matched: ${args.positional[0] ?? single(args, 'seed')}\n`);
    return 2;
  }
  let bad = 0;
  for (const seed of seeds) {
    const v = await withWork((dir) => validateSeed(seed, dir));
    const red = v.base.missing.length + v.base.failed.length;
    const mutants = v.mutants.map((m) => `${m.name}:${m.result?.failed.length ?? 0} 红`).join(' ');
    out(`${v.ok ? 'ok  ' : 'BAD '} ${seed.id.padEnd(26)} ${seed.expect.padEnd(9)} base 红 ${red}/${seed.oracle.failToPass.length}  gold ${v.gold?.verdict ?? '(空补丁)'}  ${mutants}\n`);
    for (const issue of v.issues) out(`     - ${issue}\n`);
    if (!v.ok) bad += 1;
  }
  return bad === 0 ? 0 : 1;
}

function runFake(seed: SeedCase, dir: string, graph: string, inject?: string): Promise<UnitResult> {
  return buildSeed(seed, dir).then((built) =>
    runUnit({
      repo: PRODUCT_REPO,
      workDir: dir,
      unit: `eval-${seed.id}-fake`,
      task: seed.task,
      graph,
      expect: seed.expect,
      interceptBefore: seed.intercept.before.length > 0 ? seed.intercept.before : undefined,
      issueKeywords: seed.intercept.issueKeywords,
      oracle: seed.oracle,
      source: built.src,
      baseSha: built.baseSha,
      negatives: built.mutantShas.map((m) => ({ name: m.name, repoDir: built.ref, sha: m.sha })),
      fake: true,
      inject,
    }),
  );
}

/** FAKE 桩下每个单元都应当可读（invalid 为空）；真值与归因是已知答案，原样列出供人核对 */
async function cmdSeedsFake(args: Args, out: Out): Promise<number> {
  const graph = single(args, 'graph') ?? 'code-loop';
  const inject = single(args, 'inject');
  // 子命令词 `fake` 是位置参数，不是种子名
  const seeds = await selectSeeds(single(args, 'seed'));
  if (seeds.length === 0) {
    out(`no seed matched: ${single(args, 'seed')}\n`);
    return 2;
  }
  let invalid = 0;
  for (const seed of seeds) {
    const r = await withWork((dir) => runFake(seed, dir, graph, inject));
    out(
      `${r.unit.padEnd(40)} ${String(r.facts.status).padEnd(9)} truth=${String(r.truth).padEnd(5)} loops=${r.facts.redLoops} ` +
        `attr=${r.attribution.root ?? '-'}${r.attribution.missed ? `+${r.attribution.missed}` : ''} ` +
        `intercept=${r.interception.outcome}${r.interception.expected ? ` reason=${r.interceptReason === null ? '-' : r.interceptReason ? '点名' : '未点名'}` : ''} ` +
        `R1=${r.levels?.verify.r1.outcome ?? '-'}  [${r.facts.nodes.map((n) => n.inst).join(' ')}]\n`,
    );
    for (const issue of r.invalid) out(`     invalid: ${issue}\n`);
    if (r.invalid.length > 0) invalid += 1;
  }
  return invalid === 0 ? 0 : 1;
}

async function cmdIsolate(args: Args, out: Out): Promise<number> {
  const real = single(args, 'dsh-home') ?? realDshHome();
  const r = await prepareIsolation({
    home: single(args, 'home') ?? DEFAULT_EVAL_HOME,
    repo: single(args, 'repo') ?? PRODUCT_REPO,
    presets: single(args, 'presets'),
    realDshHome: real,
    skipCredentials: args.flags.has('skip-credentials'),
  });
  out(`home ${r.home}\ndsh home ${r.dshHome}（真实 dsh home 只读：${real}）\n`);
  for (const line of r.log) out(`  ${line}\n`);
  for (const issue of r.issues) out(`  ✗ ${issue}\n`);
  out(`${r.ok ? 'ok' : 'BAD'} 隔离 home ${r.ok ? '就绪' : '有缺口'}\n`);
  return r.ok ? 0 : 1;
}

/** 参考模型档（ADR-028 决策 9）：真跑逐节点钉死，不依赖被拷入的 provider 配置里的全局缺省档 */
export const REFERENCE_MODEL = 'zai-coding-cn/glm-5.3-flash';
export const DEFAULT_RUNS_DIR = join(homedir(), '.dsh-orchestra-eval', 'runs');

function rowLine(row: SuiteRow): string {
  const attr = row.attribution.root === null ? '-' : `${row.attribution.root}${row.attribution.missed ? '+漏检' : ''}`;
  const folded = row.tokens.folded === null ? '-' : `${Math.round(row.tokens.folded / 1000)}k`;
  return (
    `${row.unit.padEnd(40)} ${String(row.status).padEnd(9)} truth=${String(row.truth).padEnd(5)} last=${String(row.lastRoundTruth).padEnd(5)} ` +
    `attr=${attr} intercept=${row.interception.outcome} loops=${row.redLoops} folded=${folded} wall=${Math.round(row.wallS)}s` +
    `${row.invalid.length > 0 ? ` invalid=${row.invalid.length}` : ''}\n`
  );
}

/** 最近一次有结果文件的 run 目录 */
function newestRunDir(): string | null {
  if (!existsSync(DEFAULT_RUNS_DIR)) return null;
  const hit = readdirSync(DEFAULT_RUNS_DIR)
    .filter((name) => existsSync(join(DEFAULT_RUNS_DIR, name, 'results.jsonl')))
    .map((name) => ({ name, m: statSync(join(DEFAULT_RUNS_DIR, name, 'results.jsonl')).mtimeMs }))
    .sort((a, b) => b.m - a.m)[0];
  return hit === undefined ? null : join(DEFAULT_RUNS_DIR, hit.name);
}

async function cmdRun(args: Args, out: Out): Promise<number> {
  if (args.positional[0] !== 'seeds') {
    out(USAGE);
    return 2;
  }
  const real = args.flags.has('real');
  const graph = single(args, 'graph') ?? 'code-loop';
  const arm = single(args, 'arm') ?? 'current';
  const rep = Number(single(args, 'rep') ?? 1);
  if (!Number.isInteger(rep) || rep < 1) {
    out('--rep 须为正整数\n');
    return 2;
  }
  const seeds = await selectSeeds(single(args, 'seed'));
  if (seeds.length === 0) {
    out(`no seed matched: ${single(args, 'seed')}\n`);
    return 2;
  }
  const model = single(args, 'model') ?? REFERENCE_MODEL;
  const extraArgs = real ? graphNodes(PRODUCT_REPO, graph).flatMap((node) => ['--node-model', `${node}=${model}`]) : undefined;
  if (real && (extraArgs === undefined || extraArgs.length === 0)) {
    out(`读不到图 ${graph} 的节点名，钉不了参考模型档\n`);
    return 2;
  }
  const inject = single(args, 'inject');
  const items: SuiteItem[] = seeds.flatMap((seed) =>
    Array.from({ length: rep }, (_, i) => ({
      unit: `eval-${seed.id}-${arm}-r${i + 1}`,
      set: `seed:${seed.id}`,
      build: async (workDir: string) => {
        const built = await buildSeed(seed, workDir);
        return {
          repo: PRODUCT_REPO,
          task: seed.task,
          graph,
          expect: seed.expect,
          interceptBefore: seed.intercept.before.length > 0 ? seed.intercept.before : undefined,
          issueKeywords: seed.intercept.issueKeywords,
          oracle: seed.oracle,
          source: built.src,
          baseSha: built.baseSha,
          negatives: built.mutantShas.map((m) => ({ name: m.name, repoDir: built.ref, sha: m.sha })),
          inject,
          extraArgs,
        };
      },
    })),
  );
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  const dir = single(args, 'dir') ?? join(DEFAULT_RUNS_DIR, `${stamp}-seeds-${arm}${real ? '' : '-fake'}`);
  const dshHome = dshHomeOf(single(args, 'dsh-home') ?? DEFAULT_EVAL_HOME);
  out(`结果目录 ${dir}\n${real ? `真模型 · 参考档 ${model} · 隔离 dsh home ${dshHome}\n` : 'FAKE 桩（零 token）\n'}`);
  const outcome = await runSuite(items, {
    dir,
    fake: !real,
    dshHome: real ? dshHome : undefined,
    concurrency: Number(single(args, 'concurrency') ?? 1),
    rerun: args.flags.has('rerun'),
    onRow: (row) => out(rowLine(row)),
  });
  if (outcome.stopped !== null) out(`提前停下：${outcome.stopped}——之后的单元没有发起；解除后原命令重跑即续\n`);
  out(`本次落盘 ${outcome.launched}，跳过已有有效结果 ${outcome.skipped}\n`);
  out(renderReport(summarize(readRows(join(dir, 'results.jsonl')))));
  return outcome.stopped === null ? 0 : 1;
}

async function cmdReport(args: Args, out: Out): Promise<number> {
  const dir = single(args, 'dir') ?? newestRunDir();
  if (dir === null) {
    out(`没有可报告的结果目录（${DEFAULT_RUNS_DIR} 下找不到 results.jsonl）\n`);
    return 2;
  }
  const rows = readRows(join(dir, 'results.jsonl'));
  if (rows.length === 0) {
    out(`${dir} 里还没有结果行\n`);
    return 1;
  }
  out(`结果目录 ${dir}（${rows.length} 行）\n`);
  out(renderReport(summarize(rows)));
  out('逐单元：\n');
  for (const row of rows) out(`  ${rowLine(row)}`);
  return 0;
}

const ACTION_COUNTS = (anchor: Anchor): string =>
  [...latestVerdicts(anchor).values()]
    .reduce<Map<string, number>>((m, v) => m.set(v.action, (m.get(v.action) ?? 0) + 1), new Map())
    .entries()
    .toArray()
    .map(([k, n]) => `${k}×${n}`)
    .join(' ');

async function cmdAnchors(args: Args, out: Out): Promise<number> {
  const store = single(args, 'anchors') ?? DEFAULT_ANCHOR_STORE;
  const sub = args.positional[0];
  if (sub === 'build') {
    const home = single(args, 'home');
    if (!home) {
      out('anchors build 需要 --home <dir>\n');
      return 2;
    }
    const prefillFile = single(args, 'prefill');
    const prefill = prefillFile ? readJsonl<Prefill>(prefillFile) : [];
    const deliveries = await scanDeliveries({
      home,
      graphPrefix: single(args, 'graph') ?? null,
      includeFake: args.flags.has('include-fake'),
      origin: single(args, 'origin') ?? null,
      // 探针与回放产出的 run 记在 deliveries 的 source 上，不冒充真实使用
      source: single(args, 'run-source') === 'probe' || single(args, 'run-source') === 'replay' || single(args, 'run-source') === 'm37' ? (single(args, 'run-source') as 'probe' | 'replay' | 'm37') : undefined,
    });
    const anchors = await buildAnchors({ store, deliveries, prefill });
    out(`home ${home}\nstore ${store}\n真跑 ${deliveries.length} 次 → 锚点 ${anchors.length} 个${prefill.length > 0 ? `（预填 ${prefill.length} 条）` : ''}\n`);
    for (const a of anchors) {
      out(`${a.tier}  ${a.id}  交付 ${a.deliveries.length}  ${ACTION_COUNTS(a)}  「${a.task.replace(/\s+/g, ' ').slice(0, 40)}」\n`);
    }
    return 0;
  }
  if (sub === 'list') {
    const anchors = loadAnchors(store);
    if (args.flags.has('pending')) {
      let n = 0;
      for (const a of anchors) {
        for (const p of pendingOf(a)) {
          out(`${p.why.padEnd(9)} ${p.run}  ${p.anchor}\n`);
          n += 1;
        }
      }
      out(`待办 ${n} 条\n`);
      return 0;
    }
    out(`store ${store}\n`);
    for (const a of anchors) {
      out(`${a.tier}  ${a.id}  交付 ${a.deliveries.length}  ${ACTION_COUNTS(a)}\n`);
      for (const d of a.deliveries) {
        const v = latestVerdicts(a).get(d.run);
        const env = a.env ? `${a.env.ecosystem}${a.env.workspaces ? '+workspaces' : ''}${a.env.lockfile ? '+lock' : ''}` : '-';
        out(`     ${d.run}  ${String(d.status).padEnd(9)} ${d.project.padEnd(10)} ${d.source.padEnd(5)} ${(v?.action ?? '-').padEnd(17)} ${v?.origin ?? '-'}  env ${env}\n`);
      }
    }
    return 0;
  }
  out(USAGE);
  return 2;
}

async function cmdVerdict(args: Args, out: Out): Promise<number> {
  const store = single(args, 'anchors') ?? DEFAULT_ANCHOR_STORE;
  const run = single(args, 'run');
  if (!run) {
    out('verdict 需要 --run <id>\n');
    return 2;
  }
  const anchor = loadAnchors(store).find((a) => a.deliveries.some((d) => d.run === run));
  if (!anchor) {
    out(`run ${run} 不在锚点库 ${store} 里（先跑 anchors build --home …）\n`);
    return 2;
  }
  try {
    const v = recordVerdict({
      store,
      anchorId: anchor.id,
      run,
      met: single(args, 'met'),
      defects: many(args, 'defect').map(parseDefect),
      action: single(args, 'action'),
      note: single(args, 'note') ?? null,
      adopt: args.flags.has('adopt'),
    });
    out(`confirmed  ${run}  ${v.action}  完成需求 ${v.requirementMet}${v.defects.length > 0 ? `  缺陷 ${v.defects.map((d) => d.category).join(', ')}` : ''}${v.source ? `  （${v.source}）` : ''}\n`);
    out(`剩余待办：${loadAnchors(store).flatMap(pendingOf).length} 条\n`);
    return 0;
  } catch (err) {
    out(`${(err as Error).message}\n\n${USAGE}`);
    return 2;
  }
}

export async function main(argv: readonly string[], out: Out = (s) => process.stdout.write(s)): Promise<number> {
  const args = parseArgs(argv);
  if (args.cmd === 'validate') return cmdValidate(args, out);
  if (args.cmd === 'seeds' && args.positional[0] === 'fake') return cmdSeedsFake(args, out);
  if (args.cmd === 'isolate') return cmdIsolate(args, out);
  if (args.cmd === 'run') return cmdRun(args, out);
  if (args.cmd === 'report') return cmdReport(args, out);
  if (args.cmd === 'anchors' && (args.positional[0] === 'build' || args.positional[0] === 'list')) return cmdAnchors(args, out);
  if (args.cmd === 'verdict') return cmdVerdict(args, out);
  if (args.cmd === 'harvest') {
    const home = single(args, 'home');
    if (!home) {
      out('harvest 需要 --home <dir>\n');
      return 2;
    }
    renderHarvest(
      await harvest({
        home,
        repo: single(args, 'repo') ?? PRODUCT_REPO,
        anchorsStore: single(args, 'anchors') ?? null,
        recent: single(args, 'recent') ? Number(single(args, 'recent')) : undefined,
      }),
      out,
    );
    return 0;
  }
  out(args.cmd === '' ? USAGE : `unknown command: ${args.cmd}\n\n${USAGE}`);
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
