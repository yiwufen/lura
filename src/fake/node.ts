/**
 * FAKE_NODE 桩（roadmap T2.1，implementation §6.7）：按 node-spec 输出约定写产物/提交、
 * 可注入失败的替代执行器。桩不做任何决策，只读环境变量 FAKE_NODE_PLAN（JSON）行动；
 * 与真节点走同一条 spawn 路径（cwd=worktree），T3.4 起被真 dsh 替换。
 */
import { execFile } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { identityArgs } from '../repo/git.ts';
import type { FakePlan } from './plan.ts';

function runGit(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('git', [...identityArgs(), ...args], { cwd: process.cwd() }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** verdict 类产物：red-first = attempt 1 红、之后绿（一轮反馈闭环的桩语义） */
function verdictOf(plan: FakePlan): 'green' | 'red' {
  if (plan.mode === 'red-first' && plan.attempt === 1) return 'red';
  return 'green';
}

function contentFor(plan: FakePlan, name: string): string {
  if (name === plan.verdictOutput) {
    return `${JSON.stringify({ verdict: verdictOf(plan), summary: `fake ${plan.node}#${plan.attempt}` }, null, 2)}\n`;
  }
  const cwd = process.cwd();
  let inputs = '';
  try {
    const files = readdirSync(join(cwd, 'inputs'));
    if (files.length > 0) inputs = `\ninputs: ${files.sort().join(', ')}\n`;
  } catch {
    // 无 inputs 目录 = 根节点，正常
  }
  return `# fake artifact (${plan.preset})\nnode: ${plan.node} attempt: ${plan.attempt}${inputs}`;
}

/** 协议上行（v1.5）：按 plan.plugin 写 NDJSON（append+fsync）；失败不影响桩本体 */
function writeProtocolLines(plan: FakePlan): void {
  const file = process.env.NODE_AGENT_EVENTS_FILE;
  if (!file || !plan.plugin) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const fd = openSync(file, 'a');
    const line = (o: Record<string, unknown>): void => {
      writeSync(fd, `${JSON.stringify({ t: new Date().toISOString(), ...o })}\n`);
    };
    if (plan.plugin.hello !== false) line({ proto: 1, type: 'hello', impl: 'fake-node@1' });
    plan.plugin.reasons.forEach((reason, i) => {
      line({ type: 'turn', n: i + 1, reason });
      const tokens = plan.plugin?.usage?.[i];
      if (tokens) line({ type: 'usage', turn: i + 1, tokens });
    });
    closeSync(fd);
  } catch {
    // 协议行写失败 = 黑盒降级路径，桩继续干正事
  }
}

async function main(): Promise<void> {
  const plan = JSON.parse(process.env.FAKE_NODE_PLAN ?? '{}') as FakePlan;
  writeProtocolLines(plan);
  if (plan.mode === 'crash') process.exit(1);
  if (plan.mode === 'crash-first' && plan.attempt === 1) process.exit(1);
  if (plan.mode === 'timeout') {
    await sleep((plan.hangS ?? 60) * 1000);
    process.exit(0); // 正常情况下等不到这里：墙钟先到
  }

  const fileOuts = Object.entries(plan.outputs).filter(([, o]) => o.channel === 'file' && o.path);
  // contract-missing：少写最后一个文件输出（coder 的场景 = 证据伴随产物缺失）
  const skip = plan.mode === 'contract-missing' && fileOuts.length > 0
    ? fileOuts[fileOuts.length - 1][0]
    : null;
  for (const [name, o] of fileOuts) {
    if (name === skip) continue;
    const p = join(process.cwd(), o.path as string);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, contentFor(plan, name));
  }

  if (Object.values(plan.outputs).some((o) => o.channel === 'git')) {
    writeFileSync(join(process.cwd(), '.dsh-fake-change.txt'), `${plan.node}#${plan.attempt}\n`);
    await runGit(['add', '-A']);
    await runGit(['commit', '-m', `fake(${plan.node}#${plan.attempt})`]);
  }
  process.exit(0);
}

main().catch(() => {
  process.exit(1);
});
