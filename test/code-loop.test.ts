/** T32.1：code-loop 旗舰（ADR-024）——静态结构钉住 + FAKE 端到端（干净路径与红回环注入收敛，M31 实测形态的常驻回归）。 */
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual, deepStrictEqual } from 'node:assert';
import type { TestContext } from 'node:test';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { builtinGraphPath, loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';

// 随包 preset 的 CLI e2e：presets install 顺带装配 orchestra-node profile 要探测 dsh，CI runner
// 无 dsh 时只警告但输出会变（v0.5.0 首发实测撞出）；stub 顶上（dist-smoke/parallel 同款）。
// ADR-032 起 harness 不再是 environment.requires，图加载不再因缺 dsh 拒载。
stubDshOnPath();

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

/** 单次 CLI 调用的有界等待：超时 = 杀子进程并以明确错误失败——否则挂起的子进程让整套 node --test 永不结束 */
const SH_TIMEOUT_MS = 180_000;
function sh(
  cmd: string,
  args: readonly string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: SH_TIMEOUT_MS }, (err, stdout, stderr) => {
      if (err && err.killed) {
        reject(new Error(`code-loop test: ${args.slice(1, 3).join(' ')} 超过 ${SH_TIMEOUT_MS}ms 未退出（疑似挂起）\n${stdout}${stderr}`));
        return;
      }
      resolve({ code: err ? (err as NodeJS.ErrnoException & { code?: number }).code ?? 1 : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

test('code-loop: 内置图经同一条 loader 路径通过（3 节点交付环，ADR-024）', () => {
  const file = builtinGraphPath('code-loop@1.0.0');
  ok(file.endsWith(join('graphs', 'code-loop@1.0.0.yml')), file);
  const g = loadBuiltinGraph('code-loop@1.0.0', loadRegistry(repoPresetsDir()), { checkEnv: () => [] });
  strictEqual(g.id, 'code-loop@1.0.0');
  strictEqual(g.nodes.length, 3);
  strictEqual(g.edges.length, 2);
  strictEqual(g.interrupts.length, 0, '无门禁：无外部不可逆动作则无门禁位（人审点 = 集成出口）');
  const route = g.failureRoutes[0]!;
  ok(route.on.kind === 'verdict' && route.on.value === 'red' && route.goto === 'dev', 'verdict 红回环指向 dev');
  strictEqual(route.max, 3, '反馈预算 max 3');
  ok(route.with.length > 0 && route.with[route.with.length - 1] === 'test-report', 'verdict 载体必须是 with 末位条目');
  // verify 的 crash 重试宽于 dev（ADR-027）：验证节点首次尝试崩溃率高（限流 / 连接错误 / 坏格式的工具调用），
  // dev 产出已登记——verify 多一次重试只多付一次 verify；回环红不是节点失败，不进重试白名单
  const retryOf = (name: string): { max: number; on: readonly string[] } | undefined =>
    g.nodes.find((n) => n.name === name)?.retry;
  strictEqual(retryOf('verify')?.max, 2, 'verify crash 重试 2 次');
  deepStrictEqual([...retryOf('verify')!.on], ['crash'], 'verify 只重试 crash');
  strictEqual(retryOf('dev')?.max, 1, 'dev crash 重试 1 次');
  strictEqual(g.nodes.find((n) => n.name === 'dev')?.spec.id, 'implementer');
  strictEqual(g.nodes.find((n) => n.name === 'verify')?.spec.id, 'tester');
});

test('code-loop: FAKE 端到端——干净路径 delivered；红回环注入收敛（红 2 轮后绿）', { timeout: 900_000 }, async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# code-loop smoke\n' });
  const home = join(root, 'home');
  const installRes = await sh(process.execPath, [CLI, 'presets', 'install', '--home', home]);
  strictEqual(installRes.code, 0, installRes.stderr);
  ok(installRes.stdout.includes('implementer'), installRes.stdout);

  const run = async (extra: readonly string[]): Promise<{ code: number; stdout: string }> => {
    const res = await sh(process.execPath, [
      CLI, 'run', '--project', 'loopsmoke', '--task', '交付环冒烟',
      '--source', src, '--graph', 'code-loop', '--home', home, '--fake', ...extra,
    ]);
    return { code: res.code, stdout: res.stdout };
  };

  // 干净路径：3 节点一次全绿
  const clean = await run([]);
  strictEqual(clean.code, 0, clean.stdout);
  ok(clean.stdout.includes('delivered'), clean.stdout);
  ok(clean.stdout.includes('code-loop@1.0.0'), clean.stdout);
  const cleanId = /run: (r\S+)/.exec(clean.stdout)?.[1]!;
  const cleanStatus = await sh(process.execPath, [CLI, 'status', '--project', 'loopsmoke', '--run', cleanId, '--home', home]);
  ok(cleanStatus.stdout.includes('requirement-1: succeeded (attempt 1)'), cleanStatus.stdout);
  ok(cleanStatus.stdout.includes('dev-1: succeeded (attempt 1)'), cleanStatus.stdout);

  // 红回环注入：verify 红 2 轮 → dev 重修 ×2 → 第 3 轮绿收敛（M31 实测形态回归）
  const looped = await run(['--inject', 'verify=red-first@2']);
  strictEqual(looped.code, 0, looped.stdout);
  ok(looped.stdout.includes('delivered'), looped.stdout);
  const loopId = /run: (r\S+)/.exec(looped.stdout)?.[1]!;
  const loopStatus = await sh(process.execPath, [CLI, 'status', '--project', 'loopsmoke', '--run', loopId, '--home', home]);
  const routed = loopStatus.stdout.split('\n').filter((l) => l.includes('routed verify -> dev'));
  strictEqual(routed.length, 2, `红回环应触发 2 次：\n${loopStatus.stdout}`);
  ok(loopStatus.stdout.includes('dev-3: succeeded (attempt 3)'), loopStatus.stdout);
  ok(loopStatus.stdout.includes('verify-3: succeeded (attempt 3)'), loopStatus.stdout);

  // 验证节点崩溃重试（ADR-027：verify crash 重试 2 次）——行为层回归，不只钉静态值：
  // 首次崩溃后重试救回（dev 产出不因验证节点的一次崩溃报废）；持续崩溃在额度用尽后诚实失败
  const rescued = await run(['--inject', 'verify=crash-first']);
  strictEqual(rescued.code, 0, rescued.stdout);
  ok(rescued.stdout.includes('delivered'), rescued.stdout);
  const rescuedId = /run: (r\S+)/.exec(rescued.stdout)?.[1]!;
  const rescuedStatus = await sh(process.execPath, [CLI, 'status', '--project', 'loopsmoke', '--run', rescuedId, '--home', home]);
  ok(rescuedStatus.stdout.includes('verify-2: succeeded (attempt 2)'), `首次崩溃后第 2 次尝试交付：\n${rescuedStatus.stdout}`);
  ok(rescuedStatus.stdout.includes('dev-1: succeeded (attempt 1)'), 'dev 不因验证节点崩溃而重跑');

  const exhausted = await run(['--inject', 'verify=crash']);
  strictEqual(exhausted.code, 1, exhausted.stdout);
  ok(exhausted.stdout.includes('failed'), exhausted.stdout);
  ok(exhausted.stdout.includes("节点 'verify' 第 3 次尝试失败"), `重试 2 次 = 至多 3 次尝试，之后诚实地板：\n${exhausted.stdout}`);
});
