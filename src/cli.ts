/**
 * 命令入口（M2 最小面：run / status；M3 增 presets install 与 --graph 路径；T4.1 扩全命令）。
 * 手写 argv 解析，零依赖；run 经 runGraph，status = 纯 fold 展示（T2.5）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultHome, initProject } from './repo/project.ts';
import { revParse } from './repo/refs.ts';
import { loadRegistry, type Registry } from './nodespec/registry.ts';
import { installPresets, modelPatchPath, nodePatchPath } from './nodespec/install.ts';
import { loadBuiltinGraph } from './graph/builtin.ts';
import { loadGraph, type FrozenGraph } from './graph/loader.ts';
import { runGraph } from './scheduler/loop.ts';
import { EventLog } from './events/log.ts';
import { fold } from './events/fold.ts';
import type { FakeMode } from './fake/plan.ts';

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

/** --graph 取内置名或文件路径（存在即按路径加载，走同一 loader——图是数据） */
function loadGraphArg(nameOrPath: string, registry: Registry): FrozenGraph {
  if (existsSync(nameOrPath)) {
    return loadGraph(readFileSync(nameOrPath, 'utf8'), registry, { ctx: nameOrPath });
  }
  return loadBuiltinGraph(nameOrPath, registry);
}

/** --inject coding=contract-missing,testing=timeout → { coding: 'contract-missing', ... }（仅 --fake 下生效） */
function parseInject(spec: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=([a-z-]+)$/.exec(part.trim());
    if (!m) throw new Error(`bad --inject spec '${part}' (expect node=mode)`);
    out[m[1]!] = m[2]!;
  }
  return out;
}

async function cmdRun(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const task = args.flags.get('task');
  if (!slug || !task) {
    process.stdout?.write?.('usage: run --project <slug> --task <text> [--source <path>] [--graph <name|path>] [--fake] [--inject <node>=<mode>[,...]] [--jobs N] [--home <dir>] [--presets <dir>]\n');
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
  // 注册表默认与 --home 同根（一个 home 一个布局）；显式 --presets 仍可指到任意目录
  const registry = loadRegistry(presetsDir ?? join(home, 'presets'));
  const graph = loadGraphArg(args.flags.get('graph') ?? 'dev-flow@1.0.0', registry);
  const inject = args.flags.get('inject');
  if (inject !== undefined && !args.flags.has('fake')) {
    throw new Error('--inject requires --fake');
  }
  const fake = args.flags.has('fake')
    ? { behaviors: inject ? (parseInject(inject) as Record<string, FakeMode>) : {} }
    : null;

  if (!fake) {
    // 真跑前置检查：dsh 资产与各节点组装叠加必须已安装（fail-fast，优于派发中途失败）
    if (!existsSync(modelPatchPath(home))) {
      throw new Error(`model patch missing at ${modelPatchPath(home)}; run 'presets install' first`);
    }
    for (const n of graph.nodes) {
      const patch = nodePatchPath(registry.dir, n.preset.id);
      if (!existsSync(patch)) {
        throw new Error(`preset '${n.preset.id}' missing node.patch.yml at ${patch}; run 'presets install' first`);
      }
    }
  }

  // 优雅关闭（implementation §4）：信号 → abort → supervisor 停派发并 SIGTERM 全部在跑进程组；
  // run 不终态，可 resume。第二次信号不再等优雅路径。
  const ac = new AbortController();
  let signalName: string | null = null;
  const onSignal = (name: 'SIGINT' | 'SIGTERM'): void => {
    if (signalName !== null) process.exit(130);
    signalName = name;
    ac.abort();
  };
  const onInt = (): void => onSignal('SIGINT');
  const onTerm = (): void => onSignal('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);

  const result = await runGraph({
    root,
    repoDir,
    base: await revParse(repoDir, 'HEAD'),
    graph,
    task,
    jobs: args.flags.get('jobs') ? Number(args.flags.get('jobs')) : undefined,
    fake,
    home,
    presetsDir: registry.dir,
    signal: ac.signal,
  });
  process.off('SIGINT', onInt);
  process.off('SIGTERM', onTerm);
  if (result.status === 'interrupted') {
    process.stdout?.write?.(`interrupted: ${result.why}\nrun: ${result.runId}\n`);
    return signalName === 'SIGTERM' ? 143 : 130;
  }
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

function cmdPresetsInstall(args: Args): number {
  if (args.positional[0] !== 'install') {
    process.stdout?.write?.('usage: presets install [--home <dir>] [--presets <src-dir>]\n');
    return 2;
  }
  const r = installPresets({
    home: args.flags.get('home') ?? undefined,
    presetsDir: args.flags.get('presets') ?? undefined,
  });
  process.stdout?.write?.(
    `installed: ${r.installed.join(', ')}\npresets: ${r.presetsDir}\nmodel patch: ${modelPatchPath(r.home)}\n`,
  );
  return 0;
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  let code: number;
  if (cmd === 'run') code = await cmdRun(args);
  else if (cmd === 'status') code = cmdStatus(args);
  else if (cmd === 'presets') code = cmdPresetsInstall(args);
  else {
    process.stdout?.write?.('commands: run | status | presets install\n');
    code = 2;
  }
  process.exit(code);
}

void main().catch((e: Error) => {
  process.stdout?.write?.(`error: ${e.message}\n`);
  process.exit(1);
});
