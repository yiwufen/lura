import { join, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { ok } from 'node:assert';
import { stubDshOnPath, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

stubDshOnPath();

/**
 * 防递归闸 3（docs/proposal-dsh-plugin.md §4.7）：doctor 对 orchestra-node profile
 * bundles 的对账——误装 @dsh-orchestra/delegate = 红灯 + 递归警告 + 卸载指引。
 * 断言钉输出文本不钉退出码（doctor 退出码受 dsh 在场与否影响，跨环境不稳）。
 * CLI 子进程模式（cli.test.ts 同款：node 直跑 src/cli.ts 源码形态）。
 */

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

function sh(
  file: string,
  args: readonly string[],
  opts: { env?: Record<string, string | undefined> } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { env: { ...process.env, ...opts.env }, timeout: 120_000 },
      (err, stdout, stderr) => {
        resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/** 种 orchestra-node profile package.json（dsh.profile.bundles 数组形态照 setupOrchestraProfile） */
function seedProfileBundles(dshHomeDir: string, bundles: string[]): void {
  const pkg = join(dshHomeDir, 'profiles', 'orchestra-node', 'package.json');
  mkdirSync(dirname(pkg), { recursive: true });
  writeFileSync(
    pkg,
    `${JSON.stringify(
      { name: 'orchestra-node-profile', private: true, type: 'module', dsh: { profile: { bundles } } },
      null,
      2,
    )}\n`,
  );
}

test('doctor 对账：bundles 误含 @dsh-orchestra/delegate——红灯行 + 递归警告 + 卸载指引', async (t: TestContext) => {
  const root = tmpRoot(t);
  const dshHomeDir = join(root, 'dsh-home');
  mkdirSync(dshHomeDir, { recursive: true });
  seedProfileBundles(dshHomeDir, [
    '@deepseek-ai/dsh-base',
    '@deepseek-ai/dsh-headless',
    '@dsh-orchestra/node-runner',
    '@dsh-orchestra/delegate',
  ]);

  const res = await sh(process.execPath, [CLI, 'doctor'], { env: { DSH_HOME: dshHomeDir } });
  ok(res.stdout.includes('@dsh-orchestra/delegate'), res.stdout + res.stderr);
  ok(res.stdout.includes('无限递归'), `递归风险说明应在场：${res.stdout}`);
  ok(
    res.stdout.includes('dsh plugin --profile orchestra-node remove @dsh-orchestra/delegate'),
    `卸载指引命令应在场：${res.stdout}`,
  );
});

test('doctor 对账：bundles 不含 delegate——无此报错行', async (t: TestContext) => {
  const root = tmpRoot(t);
  const dshHomeDir = join(root, 'dsh-home');
  mkdirSync(dshHomeDir, { recursive: true });
  seedProfileBundles(dshHomeDir, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', '@dsh-orchestra/node-runner']);

  const res = await sh(process.execPath, [CLI, 'doctor'], { env: { DSH_HOME: dshHomeDir } });
  ok(!res.stdout.includes('@dsh-orchestra/delegate'), `不应报 delegate 误装：${res.stdout}`);
  ok(!res.stdout.includes('无限递归'), `不应报递归警告：${res.stdout}`);
});
