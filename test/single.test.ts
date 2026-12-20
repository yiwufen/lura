/** T35：原子单节点图族（ADR-026）——静态结构钉住 + FAKE 端到端（直通、单发验证、--base 接力链，会话层动态派发范式的常驻回归）。 */
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import type { TestContext } from 'node:test';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { builtinGraphPath, loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';

// 随包 preset 的 CLI e2e：presets install 顺带装配 orchestra-node profile 要探测 dsh，CI runner
// 无 dsh 时 stub 顶上（code-loop/dist-smoke/parallel 同款）。ADR-032 起 harness 不再是
// environment.requires，图加载不再因缺 dsh 拒载。
stubDshOnPath();

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

function sh(
  cmd: string,
  args: readonly string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (err as NodeJS.ErrnoException & { code?: number }).code ?? 1 : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

test('singles: 内置原子图经同一条 loader 路径通过（各 1 节点，无边无路由无门禁，ADR-026）', () => {
  const registry = loadRegistry(repoPresetsDir());
  const code = loadBuiltinGraph('code-single@1.0.0', registry, { checkEnv: () => [] });
  strictEqual(code.id, 'code-single@1.0.0');
  strictEqual(code.nodes.length, 1);
  strictEqual(code.edges.length, 0);
  strictEqual(code.failureRoutes.length, 0, '原子图无路由——无图内认领');
  strictEqual(code.interrupts.length, 0);
  strictEqual(code.nodes[0]!.spec.id, 'generalist');
  ok(builtinGraphPath('code-single@1.0.0').endsWith(join('graphs', 'code-single@1.0.0.yml')));

  const verify = loadBuiltinGraph('verify-single@1.0.0', registry, { checkEnv: () => [] });
  strictEqual(verify.id, 'verify-single@1.0.0');
  strictEqual(verify.nodes.length, 1);
  strictEqual(verify.edges.length, 0);
  strictEqual(verify.failureRoutes.length, 0, '无 failure_routes → verdict 不执法（ADR-026 决策 2）');
  strictEqual(verify.interrupts.length, 0);
  strictEqual(verify.nodes[0]!.spec.id, 'verifier');
  strictEqual(verify.nodes[0]!.spec.consumes.length, 0, '自足验证者：consumes []（运行时输入解析是图内边解析，根节点契约必须自足）');
});

test('singles: FAKE 端到端——code-single 直通 delivered；verify-single 接力（--base 叠加交付链）delivered', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# singles smoke\n' });
  const home = join(root, 'home');
  const installRes = await sh(process.execPath, [CLI, 'presets', 'install', '--home', home]);
  strictEqual(installRes.code, 0, installRes.stderr);
  ok(installRes.stdout.includes('verifier'), installRes.stdout);

  // 第一跳：code-single 直通（显式 --graph 跳过 composer，启动行即执行图 id）
  const hop1 = await sh(process.execPath, [
    CLI, 'run', '--project', 'singlesmoke', '--task', '小改动直通',
    '--source', src, '--graph', 'code-single', '--home', home, '--fake',
  ]);
  strictEqual(hop1.code, 0, hop1.stdout);
  ok(hop1.stdout.includes('delivered'), hop1.stdout);
  ok(hop1.stdout.includes('code-single@1.0.0'), hop1.stdout);
  const id1 = /run: (r\S+)/.exec(hop1.stdout)?.[1]!;
  const st1 = await sh(process.execPath, [CLI, 'status', '--project', 'singlesmoke', '--run', id1, '--home', home]);
  ok(st1.stdout.includes('code-1: succeeded (attempt 1)'), st1.stdout);

  // 第二跳：verify-single 以第一跳交付为起点（--base run/<id1>/mainline，ADR-026 决策 3 接力链）
  const hop2 = await sh(process.execPath, [
    CLI, 'run', '--project', 'singlesmoke', '--task', '独立验证当前检出',
    '--source', src, '--graph', 'verify-single', '--base', `run/${id1}/mainline`, '--home', home, '--fake',
  ]);
  strictEqual(hop2.code, 0, hop2.stdout);
  ok(hop2.stdout.includes('delivered'), hop2.stdout);
  ok(hop2.stdout.includes('verify-single@1.0.0'), hop2.stdout);
  ok(hop2.stdout.includes(`run/${id1}/mainline`), hop2.stdout);
  const id2 = /run: (r\S+)/.exec(hop2.stdout)?.[1]!;
  const st2 = await sh(process.execPath, [CLI, 'status', '--project', 'singlesmoke', '--run', id2, '--home', home]);
  ok(st2.stdout.includes('verify-1: succeeded (attempt 1)'), st2.stdout);
});
