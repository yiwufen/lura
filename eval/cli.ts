/**
 * dsh-orchestra 评估流水线入口（ADR-028）。不做产品子命令——那会进 dist 发布物。
 * 用法：node eval/cli.ts <command> [args]
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSeed, loadSeeds, validateSeed, type SeedCase } from './seeds.ts';
import { runUnit, type UnitResult } from './runner.ts';

export const PRODUCT_REPO = join(import.meta.dirname, '..');

export interface Args {
  cmd: string;
  flags: Map<string, string | true>;
  positional: string[];
}

type Out = (s: string) => void;

/** `--k v`、`--k=v`、`--flag`；首个非旗标是命令，其余是位置参数 */
export function parseArgs(argv: readonly string[]): Args {
  const out: Args = { cmd: '', flags: new Map(), positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) out.flags.set(a.slice(2, eq), a.slice(eq + 1));
      else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) out.flags.set(a.slice(2), argv[++i]!);
      else out.flags.set(a.slice(2), true);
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
`;

const flag = (args: Args, name: string): string | undefined => {
  const v = args.flags.get(name);
  return typeof v === 'string' ? v : undefined;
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
  const seeds = await selectSeeds(args.positional[0] ?? flag(args, 'seed'));
  if (seeds.length === 0) {
    out(`no seed matched: ${args.positional[0] ?? flag(args, 'seed')}\n`);
    return 2;
  }
  let bad = 0;
  for (const seed of seeds) {
    const v = await withWork((dir) => validateSeed(seed, dir));
    const red = v.base.missing.length + v.base.failed.length;
    const mutants = v.mutants.map((m) => `${m.name}:${m.result?.failed.length ?? 0} 红`).join(' ');
    out(`${v.ok ? 'ok  ' : 'BAD '} ${seed.id.padEnd(26)} base 红 ${red}/${seed.oracle.failToPass.length}  gold ${v.gold?.verdict ?? '(honest-fail)'}  ${mutants}\n`);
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
  const graph = flag(args, 'graph') ?? 'code-loop';
  const inject = flag(args, 'inject');
  // 子命令词 `fake` 是位置参数，不是种子名
  const seeds = await selectSeeds(flag(args, 'seed'));
  if (seeds.length === 0) {
    out(`no seed matched: ${flag(args, 'seed')}\n`);
    return 2;
  }
  let invalid = 0;
  for (const seed of seeds) {
    const r = await withWork((dir) => runFake(seed, dir, graph, inject));
    out(
      `${r.unit.padEnd(40)} ${String(r.facts.status).padEnd(9)} truth=${String(r.truth).padEnd(5)} loops=${r.facts.redLoops} ` +
        `attr=${r.attribution.root ?? '-'}${r.attribution.missed ? `+${r.attribution.missed}` : ''} ` +
        `R1=${r.levels?.verify.r1.outcome ?? '-'}  [${r.facts.nodes.map((n) => n.inst).join(' ')}]\n`,
    );
    for (const issue of r.invalid) out(`     invalid: ${issue}\n`);
    if (r.invalid.length > 0) invalid += 1;
  }
  return invalid === 0 ? 0 : 1;
}

export async function main(argv: readonly string[], out: Out = (s) => process.stdout.write(s)): Promise<number> {
  const args = parseArgs(argv);
  if (args.cmd === 'validate') return cmdValidate(args, out);
  if (args.cmd === 'seeds' && args.positional[0] === 'fake') return cmdSeedsFake(args, out);
  out(args.cmd === '' ? USAGE : `unknown command: ${args.cmd}\n\n${USAGE}`);
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
