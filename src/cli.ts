/**
 * 命令入口（M2 最小面：run / status；T4.1 扩全命令）。
 * 手写 argv 解析，零依赖；run 经 runGraph，status = 纯 fold 展示（T2.5）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultHome, initProject } from './repo/project.ts';
import { revParse } from './repo/refs.ts';
import { loadRegistry } from './nodespec/registry.ts';
import { loadBuiltinGraph } from './graph/builtin.ts';
import { runGraph } from './scheduler/loop.ts';
import { EventLog } from './events/log.ts';
import { fold } from './events/fold.ts';

interface Args {
  flags: Map<string, string>;
  positional: string[];
}

function parseArgs(argv: readonly string[]): Args {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(key, next);
        i++;
      } else {
        flags.set(key, 'true');
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

async function cmdRun(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const task = args.flags.get('task');
  if (!slug || !task) {
    process.stdout?.write?.('usage: run --project <slug> --task <text> [--source <path>] [--graph <name>] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  if (!existsSync(repoDir)) {
    const source = args.flags.get('source');
    if (!source) {
      throw new Error(`project '${slug}' not initialized at ${root}; pass --source <git-url|path> or run init first`);
    }
    await initProject({ home, slug, source: { kind: 'local', path: source } });
  }

  const presetsDir = args.flags.get('presets');
  const registry = loadRegistry(presetsDir ?? undefined);
  const graph = loadBuiltinGraph(args.flags.get('graph') ?? 'dev-flow@1.0.0', registry);

  const result = await runGraph({
    root,
    repoDir,
    base: await revParse(repoDir, 'HEAD'),
    graph,
    task,
    jobs: args.flags.get('jobs') ? Number(args.flags.get('jobs')) : undefined,
    fake: args.flags.has('fake') ? { behaviors: {} } : null,
  });
  process.stdout?.write?.(`${result.status}: ${result.why}${result.mainline ? `\nmainline: ${result.mainline}` : ''}\nrun: ${result.runId}\n`);
  return result.status === 'delivered' ? 0 : 1;
}

function cmdStatus(args: Args): number {
  const slug = args.flags.get('project');
  const run = args.flags.get('run');
  if (!slug || !run) {
    process.stdout?.write?.('usage: status --project <slug> --run <id> [--home <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const file = join(home, 'projects', slug, 'events', `${run}.jsonl`);
  if (!existsSync(file)) {
    throw new Error(`no event log for run '${run}' at ${file}`);
  }
  const state = fold(new EventLog(file).readAll());
  const out: string[] = [];
  out.push(`run ${state.run?.id ?? '?'} graph ${state.run?.graph ?? '?'} — ${state.run?.status ?? 'unknown'}`);
  for (const [inst, s] of state.insts) {
    const wt = s.worktree ? ` [${s.worktree.branch}]` : '';
    out.push(`  ${inst}: ${s.phase} (attempt ${s.attempt})${wt}`);
  }
  for (const r of state.routes) {
    out.push(`  routed ${r.from} -> ${r.to} on ${r.on} with [${r.with.join(', ')}]`);
  }
  if (state.terminal) {
    out.push(`terminal: ${state.terminal.status} — ${state.terminal.why}`);
    if (state.terminal.mainline) out.push(`mainline: ${state.terminal.mainline}`);
  }
  process.stdout?.write?.(`${out.join('\n')}\n`);
  return 0;
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  let code: number;
  if (cmd === 'run') code = await cmdRun(args);
  else if (cmd === 'status') code = cmdStatus(args);
  else {
    process.stdout?.write?.('commands: run | status\n');
    code = 2;
  }
  process.exit(code);
}

void main().catch((e: Error) => {
  process.stdout?.write?.(`error: ${e.message}\n`);
  process.exit(1);
});
