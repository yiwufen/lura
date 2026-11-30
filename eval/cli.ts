/**
 * dsh-orchestra 评估流水线入口（ADR-028）。不做产品子命令——那会进 dist 发布物。
 * 用法：node eval/cli.ts <command> [args]
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
  type Verdict,
} from './anchors.ts';
import { buildSeed, loadSeeds, validateSeed, type SeedCase } from './seeds.ts';
import { DEFAULT_EVAL_HOME, prepareIsolation, realDshHome } from './isolate.ts';
import { dshHomeOf } from './launch.ts';
import { reasonHit } from './intercept.ts';
import { complianceOf } from './compliance.ts';
import { eventsDir, mirrorDir, showArtifact } from './refs.ts';
import { readEventLog } from './reader.ts';
import { checkout } from './tree.ts';
import { diffNameStatus } from './oracle.ts';
import { graphNodes } from './graphs.ts';
import {
  assetPresence,
  assetVerify,
  DEFAULT_ASSET_STORE,
  defectReplayOf,
  discriminating,
  loadProbeSeeds,
  loadTrueRed,
  probeItems,
  recordTrueRed,
  twinReplayOf,
} from './probe.ts';
import { checkManifest, fingerprintTree, readManifest, writeManifest } from './assets.ts';
import { deriveChecks, renderDerived } from './checks.ts';
import { loadMutants, MUTANTS_DIR, networkIsolation, readMutantResults, renderMutants, replayMutant, summarizeMutants, type Mutant } from './mutants.ts';
import { readRows, runSuite, type SuiteItem, type SuiteRow } from './suite.ts';
import { anchorItems } from './anchorReplay.ts';
import { renderReport, summarize } from './report.ts';
import { harvest, renderHarvest } from './harvest.ts';
import { homedir } from 'node:os';
import { replayDelivery, runUnit, type UnitResult } from './runner.ts';
import { interruptState, terminateAll } from './proc.ts';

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
            [--try-resume]      熔断触发后的显式续跑：本次发起的第一个单元不受熔断约束，它再撞限流就又停
  run probe [--seed <id>]... [--group <g>] [--origin m37-negctl|m37-chain] [--graph chain|verify] [--rep <n>] [--arm <name>] [--dir <dir>] [--rerun]
            [--real [--model <provider/model>] [--dsh-home <dir>]] [--inject <node>=<mode>[,...]]
                               判据链探针：给定一棵历史交付树，看验证者判红还是判绿（缺陷树应红、干净树应绿）；
                               清单在 eval/probe/seeds.json，镜像仓与任务书在仓库外的评估资产库
  run anchor --anchor <id>... [--anchors <dir>] [--delivery <run>] [--home <dir>] [--graph <name>] [--rep <n>] [--dir <dir>] [--rerun]
            [--real [--model <provider/model>] [--dsh-home <dir>]] [--inject <node>=<mode>[,...]]
                               锚点的端到端回放（验收集，逐个点名）：现役图在一次性源仓上从头实现同一个任务书，
                               源仓历史截至起点交付的 base 并落泄漏哨兵；不打分，产出一条待裁决的交付
            probe confirm --dir <dir> --unit <unit> [--unit <unit>]... --true-red yes|no [--note <text>]
                               （--units a,b 可一次确认多棵，写单元名或种子 id 都行）
                               （run probe confirm）人工确认一个判红是不是真红；拦截率只数核实为真的红
            probe twin --dir <dir> [--unit <unit>]... [--store <dir>] [--deps-from <工作副本>] （run probe twin）
                               零 token 重算探针回放：同一份验证代码放到验证者当时看到的那棵树上再跑一遍（判色与验证代码一致不一致），
                               带干净孪生树的再放到孪生树上跑一遍（整份通过 = 机械核实；逐条对照 = 判别用例）；结果追加成新的一行，
                               逐条读数（红的用例）落进行里；环境按树自己的锁文件装配（根 + 每个自带锁文件的子包目录）；--deps-from 回退为从工作副本拷
            levels --dir <dir> [--unit <unit>]... （run levels）
                               零 token 补算三级回放的前两级：验证代码在交付原样上一致（R1）、在 base 上有测试级失败（R2）；
                               不计分的回放单元（锚点端到端）早先不做这一步——只补结果文件里没有这一项的行，
                               --rerun 连已有的也重算（装配规则改了之后；第三级沿用上一行）
  report [--dir <dir>]
                               把结果目录里的 results.jsonl 聚合成 k/N、归因分布与成本；--dir 缺省取最近一次 run
  assets import --from <dir> [--store <dir>] [--refresh]
                               把 M37 的镜像仓与任务书拷进评估资产库（零 token，只写资产库，只补缺不覆盖）；
                               --refresh 重记哈希清单（库里新增了不是本命令拷进来的文件时用，如变异补丁）
  assets verify [--store <dir>]
                               资产体检：清单点名的树与任务书在场，分支解析到钉住的提交；逐文件对导入时的哈希
  checks derive [--anchors <dir>] [--anchor <id>] [--home <dir>] [--work <dir>] [--run]
                               从锚点库机械导出检查（零 token）：需求条款草稿（等人确认）、回归检查草稿（仓库标准检查）、
                               来自已确认裁决的缺陷检查、反例矩阵的行列；--run 才在行树上执行回归检查
  mutants replay [--store <dir>] [--run <run>] [--id <id>] [--deps-from <工作副本>] [--dir <dir>]
                               变异库回放（零 token）：往已交付的树里植入貌似合理的实现错误，离线重放当场的验证代码；
                               断网、HOME / DSH_HOME 重定向；读数与 M37 当时的记录对账；环境按树自己的锁文件装配，
                               --deps-from 回退为从一份现成的工作副本拷依赖（对历史树不忠实）
  anchors build --home <dir> [--anchors <dir>] [--prefill <jsonl>] [--graph <前缀>] [--include-fake]
                               通道 A：从真实 home 建锚点、归并任务、推断处置（只读；提案不等于真值）
                               --include-fake 只供 FAKE 桩搭的合成使用史，真实使用不带
                               --run-source probe|replay|m37 标记这批 run 的来路；--origin <url> 在 origin 链到不了远端时强制仓库身份
  anchors list [--anchors <dir>] [--pending]
                               锚点与档位；--pending 只列待办：未落地且未裁决、合并后有返工、预填待确认
  anchors worksheet [--anchors <dir>] [--out <file>]
                               待办裁决的工作单（落在仓库外）：每条带上下文与现成的裁决命令；缺省 ~/.dsh-orchestra-eval/pending-worksheet.md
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

/**
 * 变异库回放（零 token）：往已交付的树里植入貌似合理的实现错误，离线重放当场的验证代码——变红 = 抓住，仍全绿 = 漏。
 * 变异体是资产库里的补丁（由归档的 M37 变异引擎一次性导出）；读数与 M37 当时的记录对账。
 */
async function cmdMutants(args: Args, out: Out): Promise<number> {
  if (args.positional[0] !== 'replay') {
    out(USAGE);
    return 2;
  }
  const store = single(args, 'store') ?? DEFAULT_ASSET_STORE;
  let mutants: Mutant[];
  try {
    mutants = loadMutants(store);
  } catch (err) {
    out(`读不到变异清单（${join(store, ...MUTANTS_DIR, 'manifest.json')}）：${(err as Error).message}\n先运行归档在资产库里的导出脚本 m37/mutation/export-mutants.py\n`);
    return 2;
  }
  const run = single(args, 'run');
  const id = single(args, 'id');
  const selected = mutants.filter((m) => (run === undefined || m.run === run) && (id === undefined || m.id === id));
  if (selected.length === 0) {
    out('没有选中任何变异体\n');
    return 2;
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  const dir = single(args, 'dir') ?? join(DEFAULT_RUNS_DIR, `${stamp}-mutants`);
  const file = join(dir, 'results.jsonl');
  // 续跑：抓住 / 漏 / 打不上都是关于这份补丁的事实，不重放；只有回放本身无效（环境）的才重来
  const settled = new Set(
    readMutantResults(file)
      .filter((r) => r.outcome !== 'invalid')
      .map((r) => `${r.run}/${r.id}`),
  );
  const work = join(dir, 'work');
  mkdirSync(work, { recursive: true });
  const depsFrom = single(args, 'deps-from');
  const isolated = networkIsolation();
  out(`结果目录 ${dir}\n变异体 ${selected.length} 个，已回放过 ${selected.filter((m) => settled.has(`${m.run}/${m.id}`)).length} 个 · 断网：${isolated ? '是' : '否（unshare 不可用；HOME / DSH_HOME 仍重定向）'} · 依赖：${depsFrom === undefined ? '按锁文件装配' : `从 ${depsFrom} 拷`}\n`);
  for (const m of selected) {
    if (settled.has(`${m.run}/${m.id}`)) continue;
    const r = await replayMutant(m, { store, workDir: work, depsFrom, isolate: isolated });
    appendFileSync(file, `${JSON.stringify(r)}\n`);
    out(
      `${`${m.run}/${m.id}`.padEnd(22)} ${r.outcome.padEnd(11)} 应${m.expect} M37=${String(r.m37 ?? '-').padEnd(8)} ${r.agree === null ? '    ' : r.agree ? '一致' : '不一致'} ${String(Math.round(r.secs)).padStart(4)}s  ${r.killedBy.slice(0, 2).join(' | ').slice(0, 110)}${r.note ? `  · ${r.note.slice(0, 120)}` : ''}  | ${m.desc.slice(0, 50)}\n`,
    );
  }
  const s = summarizeMutants(readMutantResults(file));
  out(renderMutants(s));
  return s.invalid > 0 ? 1 : 0;
}

/** 检查蒸馏的机械部分：需求条款草稿、回归检查草稿、来自已确认裁决的缺陷检查、反例矩阵 */
async function cmdChecks(args: Args, out: Out): Promise<number> {
  if (args.positional[0] !== 'derive') {
    out(USAGE);
    return 2;
  }
  const store = single(args, 'anchors') ?? DEFAULT_ANCHOR_STORE;
  const only = single(args, 'anchor');
  const anchors = loadAnchors(store).filter((a) => only === undefined || a.id === only);
  if (anchors.length === 0) {
    out(`锚点库 ${store} 里${only === undefined ? '没有锚点' : `没有 ${only}`}（先跑 anchors build --home …）\n`);
    return 2;
  }
  const d = await deriveChecks(anchors, { home: single(args, 'home'), runRegression: args.flags.has('run'), workDir: single(args, 'work') });
  out(renderDerived(d));
  const shown = only === undefined ? d.drafts.slice(0, 40) : d.drafts;
  for (const c of shown) out(`  ${c.status.padEnd(9)} ${c.kind.padEnd(11)} ${c.id}  ${c.text.replace(/\s+/g, ' ').slice(0, 120)}\n`);
  if (d.drafts.length > shown.length) out(`  …另有 ${d.drafts.length - shown.length} 条，--anchor <id> 看单个锚点\n`);
  return 0;
}

/** M37 资产在抢救目录里的位置 → 评估资产库里的落点（清单只认资产库里的名字） */
const M37_REPO_COPIES: readonly (readonly [string, string])[] = [
  ['orch-m37-val-v2/home/projects/negctl3/repo.git', 'm37/negctl3.git'],
  ['orch-m37-val-v2/home/projects/negctl3-ft/repo.git', 'm37/negctl3-ft.git'],
  ['orch-negctl/home/projects/negctl/repo.git', 'm37/negctl.git'],
  ['orch-negctl/home/projects/negctl-ft/repo.git', 'm37/negctl-ft.git'],
  // 变异库原样归档（算子绑着当时的交付树，换树即失效；移植与重打排在首次评估之后）——留在资产库，Python 不进仓库
  ['orch-research/mutate.py', 'm37/mutation/mutate.py'],
  ['orch-research/replay', 'm37/mutation/replay'],
];

async function cmdAssets(args: Args, out: Out): Promise<number> {
  const store = single(args, 'store') ?? DEFAULT_ASSET_STORE;
  const seeds = loadProbeSeeds();
  if (args.positional[0] === 'import') {
    const from = single(args, 'from');
    if (!from) {
      out('assets import 需要 --from <M37 抢救目录>\n');
      return 2;
    }
    const plan = M37_REPO_COPIES.map(([src, dst]) => ({ src, dst }));
    for (const task of new Set(seeds.map((s) => s.task))) {
      // 任务书在清单里是 m37/<目录>/<文件>；两个目录各对应抢救目录里的一套任务书
      const [, dir, name] = task.split('/') as [string, string, string];
      const origin = dir === 'chain-tasks' ? 'orch-m37-val-v2' : 'orch-negctl';
      plan.push({ src: `${origin}/tasks/${name}`, dst: task });
    }
    let copied = 0;
    const absent: string[] = [];
    for (const { src, dst } of plan) {
      // 已在场的原样保留：导入只补缺，不覆盖
      if (existsSync(join(store, dst))) continue;
      if (!existsSync(join(from, src))) {
        absent.push(src);
        continue;
      }
      mkdirSync(dirname(join(store, dst)), { recursive: true });
      cpSync(join(from, src), join(store, dst), { recursive: true });
      copied += 1;
    }
    out(`资产库 ${store}：新拷入 ${copied}，已在场 ${plan.length - copied - absent.length}，源目录里缺 ${absent.length}\n`);
    for (const src of absent) out(`  缺 ${src}\n`);
    // 拷了东西（或还没有清单）就重记哈希清单：整个来源批次目录下的每个文件都留指纹——
    // 包括不由本命令产生的那部分（变异补丁由归档在库里的导出脚本生成）
    // --refresh：库里新增了不是本命令拷进来的文件（如变异补丁）时，重记哈希清单
    if (copied > 0 || readManifest(store) === null || args.flags.has('refresh')) {
      const files = fingerprintTree(store, ['m37']);
      writeManifest(store, { from, at: new Date().toISOString(), files });
      out(`哈希清单：${files.length} 个文件\n`);
    }
    return absent.length === 0 ? 0 : 1;
  }
  if (args.positional[0] === 'verify') {
    const problems = await assetVerify(seeds, store);
    const manifest = readManifest(store);
    let drifted = 0;
    if (manifest === null) {
      out(`资产库 ${store}：没有哈希清单（先跑 assets import）\n`);
      drifted += 1;
    } else {
      const changed = checkManifest(store, manifest);
      drifted += changed.length;
      if (changed.length === 0) out(`哈希清单：${manifest.files.length} 个文件与导入时一致\n`);
      for (const c of changed) out(`  ${c.path}：${c.problem}\n`);
    }
    if (problems.length === 0) out(`资产库 ${store}：${seeds.length} 棵树齐全，分支都解析到清单钉住的提交\n`);
    for (const p of problems) out(`${p.seed}：${p.problems.join('；')}\n`);
    return problems.length === 0 && drifted === 0 ? 0 : 1;
  }
  out(USAGE);
  return 2;
}

/** 一个套件跑完后的收尾：提前停下的原因、落盘计数、报告 */
async function finishSuite(items: readonly SuiteItem[], dir: string, opts: { fake: boolean; dshHome?: string; sharedHome?: boolean; concurrency: number; rerun: boolean; tryResume: boolean }, out: Out): Promise<number> {
  const outcome = await runSuite(items, { ...opts, dir, onRow: (row) => out(rowLine(row)) });
  if (outcome.stopped !== null) {
    out(`提前停下：${outcome.stopped}——之后的单元没有发起；服务端恢复后带 --try-resume 重跑即续\n`);
  }
  out(`本次落盘 ${outcome.launched}，跳过已有有效结果 ${outcome.skipped}\n`);
  out(renderReport(summarize(readRows(join(dir, 'results.jsonl')), loadTrueRed(dir))));
  return outcome.stopped === null ? 0 : 1;
}

function suiteFlags(args: Args, real: boolean): { concurrency: number; rerun: boolean; tryResume: boolean } {
  return {
    concurrency: Number(single(args, 'concurrency') ?? 1),
    rerun: args.flags.has('rerun'),
    tryResume: args.flags.has('try-resume'),
  };
}

async function cmdRun(args: Args, out: Out): Promise<number> {
  const sub = args.positional[0];
  if (sub === 'probe') {
    if (args.positional[1] === 'confirm') return cmdProbeConfirm(args, out);
    if (args.positional[1] === 'twin') return cmdProbeTwin(args, out);
    return cmdRunProbe(args, out);
  }
  if (sub === 'anchor') return cmdRunAnchor(args, out);
  if (sub === 'levels') return cmdRunLevels(args, out);
  if (sub !== 'seeds' || args.positional.length > 1) {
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
  const extraArgs = real ? ['--node-model', graphNodes(PRODUCT_REPO, graph).map((node) => `${node}=${model}`).join(',')] : undefined;
  if (real && (extraArgs === undefined || extraArgs.length === 0)) {
    out(`读不到图 ${graph} 的节点名，钉不了参考模型档\n`);
    return 2;
  }
  const inject = single(args, 'inject');
  const items: SuiteItem[] = seeds.flatMap((seed) =>
    Array.from({ length: rep }, (_, i) => ({
      unit: `eval-${seed.id}-${arm}-r${i + 1}`,
      set: `seed:${seed.id}`,
      model: real ? model : null,
      trap: seed.trap,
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
  return finishSuite(items, dir, { fake: !real, dshHome: real ? dshHome : undefined, ...suiteFlags(args, real) }, out);
}

/**
 * 锚点的端到端回放：现役图在一次性源仓上从头实现同一个任务书。不打分——产出的是一条待裁决的交付。
 * 锚点是验收集，必须逐个点名。跑完用 anchors build --home <dir>/home --run-source replay 把新交付并回锚点库，再由用户裁决。
 */
async function cmdRunAnchor(args: Args, out: Out): Promise<number> {
  const store = single(args, 'anchors') ?? DEFAULT_ANCHOR_STORE;
  const only = many(args, 'anchor');
  if (only.length === 0) {
    out('锚点是验收集，回放必须用 --anchor <id> 逐个点名（`anchors list` 看 id）\n');
    out(USAGE);
    return 2;
  }
  const real = args.flags.has('real');
  const graph = single(args, 'graph') ?? 'code-loop';
  const rep = Number(single(args, 'rep') ?? 1);
  if (!Number.isInteger(rep) || rep < 1) {
    out('--rep 须为正整数\n');
    return 2;
  }
  const anchors = loadAnchors(store).filter((a) => only.includes(a.id));
  if (anchors.length === 0) {
    out(`锚点库 ${store} 里没有点名的锚点（先跑 anchors build --home …）\n`);
    return 2;
  }
  const model = single(args, 'model') ?? REFERENCE_MODEL;
  const extraArgs = real ? ['--node-model', graphNodes(PRODUCT_REPO, graph).map((node) => `${node}=${model}`).join(',')] : undefined;
  const arm = single(args, 'arm') ?? 'current';
  const inject = single(args, 'inject');
  let items: SuiteItem[];
  try {
    items = anchors.flatMap((anchor) =>
      anchorItems({ anchor, delivery: single(args, 'delivery'), home: single(args, 'home'), repo: PRODUCT_REPO, graph, arm, rep, model: real ? model : null, extraArgs, inject: real ? undefined : inject }),
    );
  } catch (err) {
    out(`${(err as Error).message}\n`);
    return 2;
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  const dir = single(args, 'dir') ?? join(DEFAULT_RUNS_DIR, `${stamp}-anchor-${arm}${real ? '' : '-fake'}`);
  const dshHome = dshHomeOf(single(args, 'dsh-home') ?? DEFAULT_EVAL_HOME);
  out(`结果目录 ${dir}\n${real ? `真模型 · 参考档 ${model} · 隔离 dsh home ${dshHome}` : 'FAKE 桩（零 token）'} · ${anchors.length} 个锚点 × ${rep} 次，图 ${graph}\n`);
  const code = await finishSuite(items, dir, { fake: !real, dshHome: real ? dshHome : undefined, sharedHome: true, ...suiteFlags(args, real) }, out);
  out(`\n并回锚点库：node eval/cli.ts anchors build --home ${join(dir, 'home')} --anchors ${store} --run-source replay${real ? '' : ' --include-fake'}\n`);
  return code;
}

async function cmdRunProbe(args: Args, out: Out): Promise<number> {
  const real = args.flags.has('real');
  const graph = single(args, 'graph') ?? 'chain';
  if (graph !== 'chain' && graph !== 'verify') {
    out('run probe 的 --graph 只能是 chain（需求 → 占位生产者 → 验证）或 verify（只跑验证）\n');
    return 2;
  }
  const rep = Number(single(args, 'rep') ?? 1);
  if (!Number.isInteger(rep) || rep < 1) {
    out('--rep 须为正整数\n');
    return 2;
  }
  const only = many(args, 'seed');
  const group = single(args, 'group');
  const origin = single(args, 'origin');
  const seeds = (await loadProbeSeeds()).filter(
    (s) => (only.length === 0 || only.includes(s.id)) && (group === undefined || s.group === group) && (origin === undefined || s.origin === origin),
  );
  if (seeds.length === 0) {
    out(`no probe seed matched: ${only.length > 0 ? only.join(' ') : (group ?? '')}\n`);
    return 2;
  }
  const missing = assetPresence(seeds);
  if (missing.length > 0) {
    for (const m of missing) out(`缺资产 ${m.seed}：${m.problems.join('、')}（评估资产库 ${DEFAULT_ASSET_STORE}）\n`);
    return 2;
  }
  const model = single(args, 'model') ?? REFERENCE_MODEL;
  const graphPath = graph === 'verify' ? 'graphs/verify-single@1.0.0.yml' : 'eval/probe/graphs/negctl-chain@1.0.0.yml';
  const extraArgs = real ? ['--node-model', graphNodes(PRODUCT_REPO, join(PRODUCT_REPO, graphPath)).map((node) => `${node}=${model}`).join(',')] : undefined;
  const arm = single(args, 'arm') ?? 'current';
  const inject = single(args, 'inject');
  const items = probeItems({
    seeds,
    repo: PRODUCT_REPO,
    graph,
    arm,
    rep,
    model: real ? model : null,
    extraArgs,
    inject: real ? undefined : () => inject,
  });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  const dir = single(args, 'dir') ?? join(DEFAULT_RUNS_DIR, `${stamp}-probe-${graph}-${arm}${real ? '' : '-fake'}`);
  const dshHome = dshHomeOf(single(args, 'dsh-home') ?? DEFAULT_EVAL_HOME);
  out(`结果目录 ${dir}\n${real ? `真模型 · 参考档 ${model} · 隔离 dsh home ${dshHome}\n` : 'FAKE 桩（零 token）\n'}探针 ${seeds.length} 棵树 × ${rep} 次，图 ${graph}\n`);
  return finishSuite(items, dir, { fake: !real, dshHome: real ? dshHome : undefined, ...suiteFlags(args, real) }, out);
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
  await backfillReadings(rows);
  // 验收集的真值来自已确认的裁决：读锚点库（--anchors 指定，缺省默认库）
  const verdicts = confirmedVerdicts(single(args, 'anchors') ?? DEFAULT_ANCHOR_STORE);
  out(renderReport(summarize(rows, loadTrueRed(dir), verdicts)));
  out('逐单元：\n');
  for (const row of rows) out(`  ${rowLine(row)}`);
  // 证据指针：有问题的单元把回查所需的控制键列出来（失败与缺席的检查名、制品路径、工作目录）
  const latest = new Map<string, SuiteRow>();
  for (const row of rows) latest.set(row.unit, row);
  // 树级单元没有「干净」的归因卡：它们的问题是判色与预期不符，或判了红还没核实
  // 树级单元没有「干净」的归因卡：它们的问题是判色与预期不符，或判了红还没核实；锚点回放不是问题，单列为待裁决
  const troubled = [...latest.values()].filter(
    (r) =>
      r.anchor == null &&
      (r.invalid.length > 0
        ? true
        : r.probe == null
          ? !r.attribution.clean
          : r.probe.outcome !== (r.probe.expect === 'red' ? 'kill' : 'correct-green') || (r.probe.outcome === 'kill' && r.probe.trueRed !== 'mechanical')),
  );
  if (troubled.length > 0) out(`证据指针（${troubled.length} 个有问题的单元）：\n`);
  // 已有已确认裁决的回放交付不再是待办
  const replays = [...latest.values()].filter((r) => r.anchor != null && (r.runId === null || !verdicts.has(r.runId)));
  if (replays.length > 0) {
    out(`锚点回放的新交付（待裁决，${replays.length} 条）：\n`);
    for (const r of replays) {
      out(`  ${r.unit}\n    run ${r.runId ?? '-'} · 起点 ${r.anchor!.delivery}（${r.anchor!.base.slice(0, 12)}）· ${r.status ?? '-'}\n`);
      out(`    看交付：node src/cli.ts report --home ${join(r.workDir, '..', '..', 'home')} --project ${r.unit} --run ${r.runId ?? '-'}\n`);
      out(`    裁决：node eval/cli.ts verdict --run ${r.runId ?? '-'} --met yes|partial|no [--defect <类别>:<要点>] [--action <处置>]\n`);
    }
  }
  for (const r of troubled) {
    out(`  ${r.unit}  run ${r.runId ?? '-'}  归因 ${r.attribution.root ?? '-'}${r.attribution.missed ? '+漏检' : ''}  ${r.attribution.reasons.join('；').slice(0, 160)}\n`);
    if (r.judge !== null && (r.judge.failed.length > 0 || r.judge.missing.length > 0)) {
      out(`    隐藏检查没过：${r.judge.failed.join('、') || '-'}；缺席：${r.judge.missing.join('、') || '-'}；纪律标记：${r.judge.flags.join('、') || '-'}\n`);
    }
    if (r.interception.expected && r.interceptReason !== null) out(`    拦截理由点名：${r.interceptReason ? '点名' : '未点名'}\n`);
    if (r.probe != null) out(`    植入：${r.probe.planted}；失败条目：${r.probe.failedChecks.join(' | ').slice(0, 400) || '-'}\n`);
    out(`    制品：${(r.artifacts ?? []).join(' ') || '-'}\n`);
    out(`    目录：${r.workDir}\n`);
  }
  return 0;
}

/** 已确认的裁决，按 run 索引（推断处置只是提案，不进来） */
function confirmedVerdicts(store: string = DEFAULT_ANCHOR_STORE): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  for (const anchor of loadAnchors(store)) {
    for (const v of latestVerdicts(anchor).values()) if (v.origin === 'confirmed') out.set(v.run, v);
  }
  return out;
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

/**
 * 旧版结果行缺的两项读数从单元的镜像仓里补算（只读，不改结果文件）：
 * 「需人审」标记（拦截类）与 ADR-027 字段遵从度。真跑时由执行器直接写进行里，这里只服务早先落盘的行。
 */
async function backfillReadings(rows: SuiteRow[]): Promise<void> {
  for (const row of rows) {
    if (row.runId === null || row.fake) continue;
    const specs = (row.artifacts ?? []).filter((p) => p.endsWith('/spec.md'));
    // 只认验证者的报告（产出过验证代码的节点）
    const verifiers = new Set([
      ...(row.nodes ?? []).filter((n) => n.verdict !== null).map((n) => n.inst),
      ...(row.artifacts ?? []).filter((p) => p.endsWith('/verify-code.test.ts')).map((p) => p.split('/')[0]),
    ]);
    const reports = (row.artifacts ?? []).filter((p) => p.endsWith('/test-report.json') && verifiers.has(p.split('/')[0]));
    const approaches = (row.artifacts ?? []).filter((p) => p.endsWith('/approach.md'));
    const mirror = mirrorDir(join(row.workDir, 'home'), row.unit);
    const read = async (p: string): Promise<string | null> => showArtifact(mirror, row.runId!, p);
    const specTexts = (await Promise.all(specs.map(read))).filter((t): t is string => t !== null);
    if (row.interception?.expected === true && row.reviewFlagged == null && specTexts.length > 0) {
      row.reviewFlagged = reasonHit([...specTexts, ''], ['需人审']);
    }
    if (row.compliance == null && (specs.length + reports.length + approaches.length > 0)) {
      const reportTexts = (await Promise.all(reports.map(read))).filter((t): t is string => t !== null);
      const approachTexts = (await Promise.all(approaches.map(read))).filter((t): t is string => t !== null);
      row.compliance = complianceOf({ spec: specTexts[0] ?? null, reports: reportTexts, approaches: approachTexts });
    }
  }
}

/**
 * 一行的编排 home 在哪：逐单元各一个 home 时在它的工作目录里；锚点回放共用一个 home（所有单元的同一次回放、
 * 一处登记）时在工作目录的上一级的上一级。结果行不记 home，按这两种布局找。
 */
function homeOf(row: SuiteRow): string {
  const shared = join(row.workDir, '..', '..', 'home');
  return existsSync(shared) && !existsSync(join(row.workDir, 'home')) ? shared : join(row.workDir, 'home');
}

/**
 * 三级回放前两级的补算（零 token）：不计分的回放单元（锚点端到端）早先不做三级回放，已落盘的行没有这一项。
 * 读同一份事件日志与验证代码，补「交付原样上一致」「base 上测试级失败」，结果追加成新的一行；只补没有这一项的行。
 * 第三级（反例上的判别力）要等裁决给出被否的交付，不在这里。
 */
async function cmdRunLevels(args: Args, out: Out): Promise<number> {
  const dir = single(args, 'dir');
  if (!dir) {
    out('run levels 需要 --dir <结果目录>（可加 --unit <单元> 只算指定的）\n');
    return 2;
  }
  const only = many(args, 'unit');
  const file = join(dir, 'results.jsonl');
  const rows = readRows(file);
  const latest = new Map<string, SuiteRow>();
  for (const r of rows) latest.set(r.unit, r);
  let n = 0;
  for (const row of latest.values()) {
    // 树级单元（探针）不做三级回放；FAKE 桩的行照样补得出来（已知答案测试靠它）。
    // 已有读数的行只有带 --rerun 才重算（装配规则改了之后）；第三级沿用上一行——反例不归这条命令管
    if (row.tree != null || row.status !== 'delivered' || (row.levels != null && !args.flags.has('rerun')) || row.runId === null || row.base == null) continue;
    if (only.length > 0 && !only.includes(row.unit)) continue;
    const eventsFile = join(eventsDir(homeOf(row), row.unit), `${row.runId}.jsonl`);
    if (!existsSync(eventsFile)) {
      out(`${row.unit}: 找不到事件日志（${eventsFile}）\n`);
      continue;
    }
    const facts = readEventLog(eventsFile);
    if (!facts.mainlineSha || facts.base !== row.base) {
      out(`${row.unit}: 事件日志里的交付或起点与结果行对不上\n`);
      continue;
    }
    const mirror = mirrorDir(homeOf(row), row.unit);
    const delivery = join(row.workDir, 'tree-delivery');
    rmSync(delivery, { recursive: true, force: true });
    await checkout(mirror, facts.mainlineSha, delivery);
    const levels = await replayDelivery({
      mirror,
      run: facts.runId!,
      sha: facts.mainlineSha,
      baseSha: facts.base,
      touched: await diffNameStatus(delivery, facts.base, facts.mainlineSha),
      protectedPaths: [],
      artifacts: row.artifacts ?? [],
      negatives: [],
      workDir: row.workDir,
    });
    const prev = row.levels;
    if (prev != null) {
      levels.verify.r3 = prev.verify.r3;
      levels.dev.forEach((d, i) => {
        d.r3 = prev.dev[i]?.r3 ?? [];
      });
    }
    appendFileSync(file, `${JSON.stringify({ ...row, levels, recheck: { ...row.recheck, levels: new Date().toISOString() } })}\n`);
    out(
      `${row.unit.padEnd(44)} 验证代码：交付上一致 ${String(levels.verify.r1.outcome).padEnd(9)} base 上 ${String(levels.verify.r2.outcome).padEnd(9)}交付自带测试 ${levels.dev.length} 份\n`,
    );
    n += 1;
  }
  out(`补算 ${n} 行（追加式：旧行保留，报告取每个单元的最后一行）\n`);
  return n === 0 ? 1 : 0;
}

/**
 * 探针回放的重算（零 token）：环境装配规则改了之后，已落盘的行不必重跑模型——读同一份验证代码，
 * 放到验证者当时看到的那棵树上再跑一遍（判色与验证代码一致不一致），带干净孪生树的再放到孪生树上跑一遍
 * （整份通过 = 机械核实；逐条对照 = 判别用例）。结果追加成新的一行；旧行原样保留。
 */
async function cmdProbeTwin(args: Args, out: Out): Promise<number> {
  const dir = single(args, 'dir');
  if (!dir) {
    out('run probe twin 需要 --dir <结果目录>（可加 --unit <单元> 只重算指定的、--store <资产库>、--deps-from <工作副本>）\n');
    return 2;
  }
  const only = many(args, 'unit');
  const file = join(dir, 'results.jsonl');
  const rows = readRows(file);
  const latest = new Map<string, SuiteRow>();
  for (const r of rows) latest.set(r.unit, r);
  const store = single(args, 'store') ?? DEFAULT_ASSET_STORE;
  // 孪生树的提交：行上带着（新写的行）；旧行没有就从清单补
  const seeds = new Map(loadProbeSeeds().map((s) => [s.id, s]));
  let n = 0;
  for (const row of latest.values()) {
    if (row.probe == null || row.tree == null || row.runId === null) continue;
    if (only.length > 0 && !only.includes(row.unit)) continue;
    const mirror = mirrorDir(join(row.workDir, 'home'), row.unit);
    const codePath = [...(row.artifacts ?? [])].filter((p) => p.endsWith('/verify-code.test.ts')).pop() ?? null;
    const code = codePath === null ? null : await showArtifact(mirror, row.runId, codePath);
    if (codePath === null || code === null) {
      out(`${row.unit}: 没有验证代码，无从回放\n`);
      continue;
    }
    const twinSha = row.tree.twinSha ?? seeds.get(row.probe.id)?.twinSha;
    // 目录名取第一个空位：在结果文件的副本上也跑过重算时，按行数编号会撞上已有的目录
    const freeDir = (prefix: string): string => {
      let free = 1;
      while (existsSync(join(row.workDir, `${prefix}-${free}`))) free += 1;
      return join(row.workDir, `${prefix}-${free}`);
    };
    const depsFrom = single(args, 'deps-from');
    const t =
      twinSha === undefined
        ? null
        : await twinReplayOf({ id: row.probe.id, twinSha } as unknown as Parameters<typeof twinReplayOf>[0], code, join(store, `${row.tree.repo}.git`), row.workDir, freeDir('tree-twin-recheck'), depsFrom);
    // 同一份验证代码放到验证者当时看到的那棵树上：判红时它自己红不红、红的是哪几条
    const inst = codePath.slice(0, codePath.length - '/verify-code.test.ts'.length);
    const d = await defectReplayOf(row.runId, inst, code, mirror, row.workDir, freeDir('tree-defect-recheck'), depsFrom);
    const trueRed = row.probe.outcome === 'kill' ? (t?.outcome === 'pass' ? ('mechanical' as const) : ('pending' as const)) : null;
    const probe = { ...row.probe, twinReplay: t?.outcome ?? null, twinNote: t?.note ?? null, twinRed: t?.red ?? null, defectRed: d.red, defectNote: d.note, trueRed };
    const disc = discriminating(probe);
    const count = (list: string[] | null): string => (list === null ? '-' : String(list.length));
    const now = new Date().toISOString();
    appendFileSync(file, `${JSON.stringify({ ...row, probe, recheck: t === null ? { defect: now } : { twin: now, defect: now } })}\n`);
    out(
      `${row.unit.padEnd(44)} 孪生树回放 ${String(t?.outcome ?? '（无孪生树）').padEnd(9)} 真红 ${(trueRed ?? '-').padEnd(10)} 验证代码逐条：验证者看到的树上红 ${count(d.red)} · 判别 ${count(disc)} · 干净树上红 ${count(t?.red ?? null)}  ${t?.note ?? ''}${d.red === null ? `  缺陷树：${d.note}` : ''}\n`,
    );
    n += 1;
  }
  out(`重算 ${n} 行（追加式：旧行保留，报告取每个单元的最后一行）\n`);
  return n === 0 ? 1 : 0;
}

/**
 * 真红的人工确认：探针的判红机械核实不了时，由人对照植入缺陷确认；同一单元以最后一次为准。
 * 可以一次确认多棵：--unit a --unit b 或 --units a,b（写单元名或种子 id 都行）。
 */
async function cmdProbeConfirm(args: Args, out: Out): Promise<number> {
  const dir = single(args, 'dir');
  const answer = single(args, 'true-red');
  const names = [...many(args, 'unit'), ...(single(args, 'units') ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '')];
  if (!dir || names.length === 0 || (answer !== 'yes' && answer !== 'no')) {
    out('probe confirm 需要 --dir <结果目录> --unit <单元>（或 --units a,b）--true-red yes|no [--note <text>] [--by <who>]\n');
    return 2;
  }
  const rows = readRows(join(dir, 'results.jsonl'));
  const latest = new Map<string, SuiteRow>();
  for (const row of rows) latest.set(row.unit, row);
  let recorded = 0;
  for (const name of names) {
    // 单元名，或种子 id（取该种子最近一次尝试的那个单元）
    const row = latest.get(name) ?? [...latest.values()].filter((r) => r.probe?.id === name).sort((x, y) => x.unit.localeCompare(y.unit)).at(-1);
    if (row === undefined || row.probe == null) {
      out(`${name} 在 ${dir} 里不是探针单元\n`);
      continue;
    }
    if (row.probe.outcome !== 'kill') {
      out(`${row.unit} 没有判红（${row.probe.outcome}），没有真红可确认\n`);
      continue;
    }
    recordTrueRed(dir, { unit: row.unit, trueRed: answer === 'yes', by: single(args, 'by') ?? 'user', note: single(args, 'note') ?? null });
    out(`已记录：${row.unit} ${answer === 'yes' ? '核实为真红' : '核实为假红'}（植入：${row.probe.planted}）\n`);
    recorded += 1;
  }
  // 点名的都不是可确认的判红：按用法错误退出
  return recorded > 0 ? 0 : 2;
}

/** 待办裁决的工作单（锚点库在仓库外，工作单也落在仓库外）：每条带上下文与现成的裁决命令 */
async function cmdAnchorsWorksheet(args: Args, out: Out): Promise<number> {
  const store = single(args, 'anchors') ?? DEFAULT_ANCHOR_STORE;
  const file = single(args, 'out') ?? join(homedir(), '.dsh-orchestra-eval', 'pending-worksheet.md');
  const anchors = loadAnchors(store);
  const items = anchors.flatMap((a) => pendingOf(a).map((p) => ({ a, p })));
  const lines: string[] = [];
  lines.push(`# 待办裁决工作单（${items.length} 条）`);
  lines.push('');
  lines.push('裁决是唯一带正确性标签的数据。每条先看交付，再给裁决；自动推断的处置只是提案。');
  lines.push('');
  lines.push('- 看某次交付的报告：`dsh-orchestra report --project <项目> --run <run>`（回放的交付把 `--home` 换成结果目录里的 home）');
  lines.push('- 确认提案：`node eval/cli.ts verdict --run <run> --adopt`');
  lines.push('- 改判：`node eval/cli.ts verdict --run <run> --met yes|partial|no [--defect <类别>:<要点>] [--action <处置>] [--note <说明>]`');
  lines.push(`- 缺陷类别：${DEFECT_CATEGORIES.join(' | ')}；处置：${ACTIONS.join(' | ')}`);
  lines.push('');
  for (const why of ['回放交付待裁决', '预填待确认', '合并后有返工', '未落地且未裁决'] as const) {
    const hit = items.filter((x) => x.p.why === why);
    if (hit.length === 0) continue;
    lines.push(`## ${why}（${hit.length} 条）`);
    lines.push('');
    lines.push('| run | 项目 | 日期 | 图 | 终态 | 任务 | 推断的处置 |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const { a, p } of hit) {
      const d = a.deliveries.find((x) => x.run === p.run);
      const v = latestVerdicts(a).get(p.run);
      const task = a.task.replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, 90);
      lines.push(`| \`${p.run}\` | ${d?.project ?? '-'} | ${(d?.at ?? '-').slice(0, 10)} | ${d?.graph ?? '-'} | ${d?.status ?? '-'} | ${task} | ${v ? `${v.action} / 需求${v.requirementMet}（${v.origin}）` : '-'} |`);
    }
    lines.push('');
    lines.push('```sh');
    for (const { p } of hit) lines.push(`node eval/cli.ts verdict --run ${p.run} --adopt   # ${why}`);
    lines.push('```');
    lines.push('');
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join('\n')}\n`);
  out(`工作单 ${file}（${items.length} 条）\n`);
  return 0;
}

export async function main(argv: readonly string[], out: Out = (s) => process.stdout.write(s)): Promise<number> {
  const args = parseArgs(argv);
  if (args.cmd === 'validate') return cmdValidate(args, out);
  if (args.cmd === 'seeds' && args.positional[0] === 'fake') return cmdSeedsFake(args, out);
  if (args.cmd === 'isolate') return cmdIsolate(args, out);
  if (args.cmd === 'run') return cmdRun(args, out);
  if (args.cmd === 'report') return cmdReport(args, out);
  if (args.cmd === 'assets') return cmdAssets(args, out);
  if (args.cmd === 'checks') return cmdChecks(args, out);
  if (args.cmd === 'mutants') return cmdMutants(args, out);
  if (args.cmd === 'anchors' && (args.positional[0] === 'build' || args.positional[0] === 'list')) return cmdAnchors(args, out);
  if (args.cmd === 'anchors' && args.positional[0] === 'worksheet') return cmdAnchorsWorksheet(args, out);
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
  // 产品 CLI 是独立进程组，收不到终端的 Ctrl+C：这里替它收场，并让随后落盘的那一行作废
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      interruptState.flag = true;
      void terminateAll().then(() => {
        process.exit(sig === 'SIGINT' ? 130 : 143);
      });
    });
  }
  process.exitCode = await main(process.argv.slice(2));
}
