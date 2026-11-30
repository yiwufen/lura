/**
 * 日限台账、真跑准入与服务端限流熔断（ADR-028 决策 9，D-22）；回访读面的已知答案。零 token。
 * 真跑路径的测试靠「准入在发起之前」保证不烧钱：被拒的单元不会走到启动产品那一步；
 * 即便闸失效，PATH 上的 dsh 是桩，节点会立刻以退出码 0 结束而不是调用模型。
 */
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareVersion, harvest } from '../eval/harvest.ts';
import { fixtureEnv, git } from '../eval/git.ts';
import { admit, consecutiveLimited, DAILY_CAP_TOKENS, estimateFor, looksLimited, localDay, PRIOR_FOLDED, RAW_PER_FOLDED, spentOn, type LedgerRow } from '../eval/ledger.ts';
import { scanZstdFrames, sessionFiles, sessionLimitHits, sessionText } from '../eval/sessions.ts';
import { launchProduct } from '../eval/launch.ts';
import { runUnit } from '../eval/runner.ts';
import { buildSeed, loadSeeds } from '../eval/seeds.ts';
import { main } from '../eval/cli.ts';
import { stubDshOnPath } from './helpers.ts';

stubDshOnPath();

const ROOT = join(import.meta.dirname, '..');

function workDir(t: TestContext, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-gov-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 日期取今天：准入按本机日历日算，写死日期的用例过了当天就红
const TODAY = localDay(new Date());
const row = (unit: string, folded: number | null, extra: Partial<LedgerRow> = {}): LedgerRow => ({
  unit,
  day: TODAY,
  at: new Date().toISOString(),
  set: 'anchor:a',
  folded,
  raw: null,
  limited: false,
  ...extra,
});

test('eval ledger: 单价取同集近期中位数，无历史取 M31 先例；黑盒单元按估计值记账而不是按零', () => {
  const rows = [row('u1', 100), row('u2', 300), row('u3', 200), row('u4', null)];
  assert.equal(estimateFor(rows, 'anchor:a'), 200);
  assert.equal(estimateFor(rows, 'seed:x'), PRIOR_FOLDED);
  // u4 没有读数：按同集估计值 200 记
  assert.equal(spentOn(rows, TODAY, 'anchor:a'), 100 + 300 + 200 + 200);
  assert.equal(spentOn(rows, '1999-01-01', 'anchor:a'), 0);
  assert.equal(DAILY_CAP_TOKENS, 100_000_000);
});

test('eval ledger: 准入——日限按原始口径（全部原样相加）：日限内放行；用尽、发起后会超、熔断触发都拒绝并给出理由', () => {
  const day = TODAY;
  // 没有原始读数的行按折算 × 7 估：折算 1000 → 原始估 7000，预估也是 7000
  const fresh = [row('u1', 1000)];
  assert.equal(admit(fresh, { set: 'anchor:a', day, cap: 20_000 }).ok, true);
  // 折算过得去（1000 + 1000）、原始过不去（7000 + 7000）：日限按原始口径，拒
  const tight = admit(fresh, { set: 'anchor:a', day, cap: 10_000 });
  assert.equal(tight.ok, false);
  assert.match(tight.reason ?? '', /发起后会超日限：已花 7000 \+ 预估 7000 > 10000（原始口径）/);
  assert.deepEqual([tight.spentRaw, tight.estimateRaw, tight.remaining, tight.spent, tight.estimate], [7000, 7000, 3000, 1000, 1000]);

  const exhausted = [row('u1', 1000, { raw: 10_000 })];
  const a = admit(exhausted, { set: 'anchor:a', day, cap: 10_000 });
  assert.equal(a.ok, false);
  assert.match(a.reason ?? '', /日限已用尽：已花 10000 \/ 10000（原始口径）/);
  // 原始读数没到、折算先到：不拒（日限不看折算）
  assert.equal(admit([row('u1', 9000, { raw: 5000 })], { set: 'anchor:a', day, cap: 10_000 }).ok, true);

  // 已花 9700 + 预估 200 > 10000：发起前就拒（预估取同集原始读数的中位数）
  const b = admit([row('u1', 1400, { raw: 9700 }), row('u2', 30, { raw: 200 })], { set: 'anchor:a', day, cap: 10_000 });
  assert.equal(b.ok, false);
  assert.match(b.reason ?? '', /发起后会超日限/);
  assert.deepEqual([b.spentRaw, b.estimateRaw], [9900, 200]);

  const tripped = [row('u1', 100), row('u2', 50, { limited: true }), row('u3', 50, { limited: true }), row('u4', 50, { limited: true })];
  const c = admit(tripped, { set: 'anchor:a', day, cap: 10_000 });
  assert.equal(c.ok, false);
  assert.match(c.reason ?? '', /服务端限流熔断/);
  // 两次不够；中间夹一次正常就清零
  assert.equal(admit(tripped.slice(0, 3), { set: 'anchor:a', day, cap: 10_000 }).ok, true);
  assert.equal(consecutiveLimited([...tripped, row('u5', 1)], day), 0);
  // 前一天的限流不计入今天
  assert.equal(consecutiveLimited([row('x', 1, { limited: true, day: '1999-01-01' })], day), 0);
  // 显式续跑标记：熔断状态下也放行这一个单元探路
  assert.equal(admit(tripped, { set: 'anchor:a', day, cap: 10_000, ignoreBreaker: true }).ok, true);

  // 折算很小、原始很大：按原始口径拒
  const rawHeavy = [row('u1', 1000, { raw: 9000 })];
  const d = admit(rawHeavy, { set: 'anchor:a', day, cap: 10_000 });
  assert.equal(d.ok, false);
  assert.match(d.reason ?? '', /发起后会超日限：已花 9000 \+ 预估 9000 > 10000（原始口径）/);
  assert.equal(d.spentRaw, 9000);
  assert.equal(admit(rawHeavy, { set: 'anchor:a', day, cap: 100_000 }).ok, true);
});

test('eval ledger: 限流签名——M37 实测的 429 与 1310', () => {
  assert.equal(looksLimited('HTTP 429 Too Many Requests'), true);
  assert.equal(looksLimited('{"code":1310,"message":"每周 / 每月使用上限"}'), true);
  assert.equal(looksLimited('rate limit exceeded'), true);
  assert.equal(looksLimited('exit=1 signal=-'), false);
  // 1310 只在是独立数字时才算限流签名：提交号里的 1310 不算
  assert.equal(looksLimited('commit 1310abcdef merged'), false);
  assert.equal(looksLimited('exit code 4290'), false);
  // 用量与计数里的裸 429 / 1310 也不算：限流签名必须带上下文
  assert.equal(looksLimited('用量合计 429k · 节点 1310 个 · wall 429s'), false);
  assert.equal(looksLimited('{"code":1310,"message":"每周 / 每月使用上限"}'), true);
  assert.match(localDay(new Date(2026, 10, 27, 23, 59)), /^2026-11-27$/);
});

test('eval runner: 真跑准入在发起之前——没有台账、日限用尽、熔断触发都不会启动产品', async (t) => {
  const seed = (await loadSeeds()).find((s) => s.id === 'paginate-edges')!;
  const base = async (tag: string): Promise<{ work: string; built: Awaited<ReturnType<typeof buildSeed>> }> => {
    const work = workDir(t, tag);
    return { work, built: await buildSeed(seed, work) };
  };
  const input = (work: string, built: Awaited<ReturnType<typeof buildSeed>>, extra: Record<string, unknown>) => ({
    repo: ROOT,
    workDir: work,
    unit: `eval-gate-${Math.random().toString(36).slice(2, 8)}`,
    task: seed.task,
    graph: 'code-loop',
    expect: 'pass' as const,
    oracle: seed.oracle,
    source: built.src,
    baseSha: built.baseSha,
    fake: false,
    ...extra,
  });

  const a = await base('no-ledger');
  const noLedger = await runUnit(input(a.work, a.built, {}));
  assert.equal(noLedger.invalid.length, 1);
  assert.match(noLedger.invalid[0]!, /必须带日限台账/);
  assert.equal(noLedger.facts.status, null);
  assert.equal(existsDir(join(a.work, 'home', 'projects')), false, '被拒的单元不应注册项目');

  const b = await base('exhausted');
  const ledger = join(b.work, 'ledger.jsonl');
  appendFileSync(ledger, `${JSON.stringify(row('big', DAILY_CAP_TOKENS))}\n`);
  const exhausted = await runUnit(input(b.work, b.built, { ledgerFile: ledger }));
  assert.match(exhausted.invalid[0]!, /日限已用尽/);
  assert.equal(existsDir(join(b.work, 'home', 'projects')), false);

  const c = await base('tripped');
  const ledger2 = join(c.work, 'ledger.jsonl');
  for (const u of ['l1', 'l2', 'l3']) appendFileSync(ledger2, `${JSON.stringify(row(u, 10, { limited: true }))}\n`);
  const tripped = await runUnit(input(c.work, c.built, { ledgerFile: ledger2 }));
  assert.match(tripped.invalid[0]!, /熔断/);
  assert.equal(existsDir(join(c.work, 'home', 'projects')), false);
});

/** 目录确实存在才返回 true；不存在返回 false。不吞别的异常——那会让断言空洞地变真 */
function existsDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

test('eval harvest: 终态分布、注册表对账（仓库 vs 已装 vs 实际用到）、失败分层、成本中位数', async (t) => {
  const home = workDir(t, 'home');
  const repo = workDir(t, 'repo');
  // 「仓库侧」的 tester 比已装的旧不了——这里反过来：已装 1.0.0，仓库 1.3.0 → 落后
  mkdirSync(join(home, 'presets', 'tester'), { recursive: true });
  writeFileSync(join(home, 'presets', 'tester', 'node-spec.yml'), 'id: tester\nversion: 1.0.0\n');
  mkdirSync(join(repo, 'presets', 'tester'), { recursive: true });
  writeFileSync(join(repo, 'presets', 'tester', 'node-spec.yml'), 'id: tester\nversion: 1.3.0\n');

  const src = workDir(t, 'src');
  mkdirSync(join(src, 'src'), { recursive: true });
  writeFileSync(join(src, 'README.md'), '# src\n');
  await git(['init', '--quiet', '--initial-branch=main'], { cwd: src, env: fixtureEnv() });
  await git(['add', '-A'], { cwd: src, env: fixtureEnv() });
  await git(['commit', '--quiet', '-m', 'base'], { cwd: src, env: fixtureEnv() });

  const ok = await launchProduct({ repo: ROOT, home, project: 'p', task: '做一个东西', graph: 'code-loop', source: src, fake: true, cwd: home });
  const crash = await launchProduct({ repo: ROOT, home, project: 'q', task: '做另一个东西', graph: 'code-loop', source: src, fake: true, inject: 'dev=crash', cwd: home });
  assert.ok(ok.runId && crash.runId, `run 没有发起成功：${ok.stdoutTail}${crash.stdoutTail}`);

  const h = await harvest({ home, repo, includeFake: true });
  assert.equal(h.realRuns, 2);
  assert.deepEqual(h.status, { delivered: 1, failed: 1 });
  // FAKE 桩是黑盒节点：没有用量读数
  assert.equal(h.noUsage, 2);
  assert.equal(h.blackBox, 2);
  assert.deepEqual(h.failures, [{ graph: 'code-loop', node: 'dev', kind: 'crash', n: 1 }]);
  assert.equal(h.registry.length, 1);
  const tester = h.registry[0]!;
  assert.equal(tester.status, 'behind');
  assert.equal(tester.installed, '1.0.0');
  assert.equal(tester.repo, '1.3.0');
  // run 用的是仓库的 presets（启动器缺省）：实际用到的就是仓库版本——只有交付了的那次 run 走到了验证节点
  assert.deepEqual(tester.used, { [tester.repo!]: 1 });
  assert.deepEqual(h.cost, [{ graph: 'code-loop', n: 2, metered: 0, medianFolded: null, medianRaw: null }]);
  assert.deepEqual(h.pending, []);

  assert.equal(compareVersion('1.1.0', '1.3.0'), -1);
  assert.equal(compareVersion('1.3.0', '1.3.0'), 0);
  assert.equal(compareVersion('2.0.0', '1.9.9'), 1);
  assert.equal(compareVersion('beta', '1.0.0'), 0);

  const out: string[] = [];
  // CLI 的回访不带 include-fake（真实使用里没有 FAKE 的 run）：这里真跑数为 0，但注册表对账照常
  assert.equal(await main(['harvest', '--home', home, '--repo', repo], (s) => void out.push(s)), 0);
  assert.match(out.join(''), /注册表对账[\s\S]*tester\s+仓库 1\.3\.0\s+已装 1\.0\.0[\s\S]*落后/);
});

test('eval sessions: 多帧拼接的 zstd 会话档逐帧可读；限流签名只认错误事件的字段', async (t) => {
  const dir = workDir(t, 'sessions');
  const { zstdCompressSync } = await import('node:zlib');
  const sessionDir = join(dir, 'dsh', 'sessions', '--unit-worktrees-dev-1--', 'session-abc');
  mkdirSync(sessionDir, { recursive: true });
  // 每次 flush 追加一帧：Node 的一次性解压只吃第一帧（M37 实测一份档 58 帧）
  const frames = [
    '{"type":"session/header","id":"abc"}\n',
    '{"type":"request/header","tools":[{"name":"bash","description":"mind the rate limit policy"}]}\n',
    '{"type":"llm/retry-policy","codes":["RATE_LIMIT","SERVER"]}\n',
    '{"type":"chunk","chunk":{"type":"finish","reason":{"kind":"error","failure":{"message":"1310: {\\"code\\":\\"1310\\",\\"message\\":\\"您已达到每周/每月使用上限\\"}","code":"RATE_LIMIT"}}}}\n',
  ].map((text) => zstdCompressSync(Buffer.from(text)));
  const file = join(sessionDir, 'session.v4.jsonl.zstd');
  writeFileSync(file, Buffer.concat(frames));

  const text = sessionText(file)!;
  assert.equal(text.split('\n').filter((line) => line !== '').length, 4, '四帧都读到');
  assert.match(text, /您已达到每周\/每月使用上限/);
  assert.equal(scanZstdFrames(readFileSync(file)).length, 4);
  // 写到一半的尾帧：只返回完整帧
  const torn = Buffer.concat([...frames, frames[0]!.subarray(0, 9)]);
  assert.equal(scanZstdFrames(torn).length, 4);
  assert.equal(sessionFiles(join(dir, 'dsh', 'sessions')).length, 1);
  assert.equal(sessionLimitHits(join(dir, 'dsh', 'sessions')), 2, '"code":"1310" 与 "code":"RATE_LIMIT"');

  // 正常会话：工具描述与重试枚举里的 rate limit 字样、文件内容里的「使用上限」都不算
  const clean = frames.slice(0, 2).map((f) => Buffer.from(f)).concat([zstdCompressSync(Buffer.from('{"type":"tool/result","text":"每周 / 每月使用上限 四个字出现在被读的文件里"}\n'))]);
  writeFileSync(file, Buffer.concat(clean));
  assert.equal(sessionLimitHits(join(dir, 'dsh', 'sessions')), 0);
  assert.equal(sessionLimitHits(join(dir, 'nope')), 0);
  assert.equal(RAW_PER_FOLDED, 7);
});
