/**
 * FAKE_NODE 桩（roadmap T2.1，implementation §6.7）：按 node-spec 输出约定写产物/提交、
 * 可注入失败的替代执行器。桩不做任何决策，只读环境变量 FAKE_NODE_PLAN（JSON）行动；
 * 与真节点走同一条 spawn 路径（cwd=worktree），T3.4 起被真 dsh 替换。
 * v1.5：兼任节点代理协议参考实现（docs/node-protocol.md §6）——上行行按协议写，
 * plugin.sock 声明时提供下行监听（inject→obey/defy、cancel→exit 1，真节点 abort 语义）。
 */
import { execFile } from 'node:child_process';
import { mkdirSync, openSync, readdirSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createServer } from 'node:net';
import { identityArgs } from '../repo/git.ts';
import { isPipeEndpoint } from '../ipc.ts';
import { COMPOSE_FLOW_GRAPH, COMPOSE_INVALID_GRAPH, COMPOSE_SINGLE_GRAPH } from './graphs.ts';
import type { FakePlan } from './plan.ts';

function runGit(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('git', [...identityArgs(), ...args], { cwd: process.cwd(), windowsHide: true }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** verdict 类产物：red-first = 前 redRounds 轮（默认 1）红、之后绿；red-always 恒红（反馈预算耗尽路径） */
function verdictOf(plan: FakePlan): 'green' | 'red' {
  if (plan.mode === 'red-always') return 'red';
  if (plan.mode === 'red-first' && plan.attempt <= (plan.redRounds ?? 1)) return 'red';
  return 'green';
}

/** v5 composer 桩的图制品（ADR-010）：常量共享见 fake/graphs.ts（M22 起 studio 桩同源） */

/** composer 桩按注入决策产图：invalid / invalid-first 首轮给坏图，flow 给线性流，缺省单节点 */
function composeGraphOf(plan: FakePlan): string {
  if (plan.mode === 'compose-invalid') return COMPOSE_INVALID_GRAPH;
  if (plan.mode === 'compose-invalid-first' && plan.attempt === 1) return COMPOSE_INVALID_GRAPH;
  if (plan.mode === 'compose-flow') return COMPOSE_FLOW_GRAPH;
  return COMPOSE_SINGLE_GRAPH;
}

/** compose-echo-job 的上次失败行：从 job 文本提取「上一次尝试（第 … 次）未通过：…」整行（ADR-010 决策 12） */
function priorFailureLineOf(plan: FakePlan): string {
  return (plan.jobText ?? '').split('\n').find((l) => l.includes('上一次尝试（第')) ?? '';
}

/** composer 桩的决策记录（ADR-010：四维理由 + 否决项——审计锚点制品） */
function composeDecisionOf(plan: FakePlan): string {
  const flow = plan.mode === 'compose-flow';
  const tag = `fake ${plan.node}#${plan.attempt}`;
  if (plan.mode === 'compose-reject') {
    return `${JSON.stringify(
      { form: 'rejected', reason: `${tag}：验收条件自相矛盾，需要用户澄清后重新发起` },
      null,
      2,
    )}\n`;
  }
  // 次轮起四维理由各 = job 文本里的上次失败行（重试反馈回写）；首轮缺「交付充分性」= 形式检查打回样本
  const echo = plan.mode === 'compose-echo-job' && plan.attempt >= 2 ? priorFailureLineOf(plan) : null;
  const rationale = echo !== null
    ? { 交付充分性: echo, token成本: echo, 失败面: echo, 归因难度: echo }
    : {
        token成本: `${tag} 权衡`,
        失败面: `${tag} 权衡`,
        归因难度: `${tag} 权衡`,
        ...(plan.mode === 'compose-echo-job' ? {} : { 交付充分性: `${tag} 权衡` }),
      };
  return `${JSON.stringify(
    {
      form: flow ? 'builtin-graph' : 'single-node',
      graph: flow ? 'flow@1.1.0' : 'single@1.0.0',
      rationale,
      rejected: [{ form: flow ? 'single-node' : 'builtin-graph', why: `${tag} 否决理由` }],
    },
    null,
    2,
  )}\n`;
}

function contentFor(plan: FakePlan, name: string): string {
  // verdict 载体与 ADR-027 报而不红契约同构：checks 与 verdict 一致（red 轮次带一条失败），
  // reservations / unverified 各带一条样例——读面上浮的常驻回归样本
  if (name === plan.verdictOutput) {
    const verdict = verdictOf(plan);
    const tag = `${plan.node}#${plan.attempt}`;
    return `${JSON.stringify(
      {
        verdict,
        summary: `fake ${tag}`,
        checks: [
          { item: 'A1', pass: verdict === 'green', detail: `fake check A1 (${tag})` },
          { item: 'A2', pass: true, detail: `fake check A2 (${tag})` },
        ],
        reservations: [`fake reservation (${tag})`],
        unverified: [`fake unverified (${tag})`],
      },
      null,
      2,
    )}\n`;
  }
  // v3：fanout source 桩——结构化工作包清单（运行时解析 N 的唯一来源，ADR-008 决策 1）
  if (plan.mode === 'arch-plan') {
    const n = plan.pkgCount ?? 3;
    return `work_packages:\n${Array.from({ length: n }, (_, i) => `  - pkg-${i + 1}\n`).join('')}`;
  }
  // v5：composer 桩——图制品与决策记录按注入决策成对产出（ADR-010）
  if (plan.mode.startsWith('compose-')) {
    return name === 'graph' ? composeGraphOf(plan) : composeDecisionOf(plan);
  }
  const cwd = process.cwd();
  let inputs = '';
  try {
    const files = readdirSync(join(cwd, 'inputs'));
    if (files.length > 0) inputs = `\ninputs: ${files.sort().join(', ')}\n`;
  } catch {
    // 无 inputs 目录 = 根节点，正常
  }
  const params = plan.params === undefined
    ? ''
    : `\nparams: ${Object.entries(plan.params).map(([k, v]) => `${k}=${v}`).join(' ')}`;
  const base = `# fake artifact (${plan.preset})\nnode: ${plan.node} attempt: ${plan.attempt}${inputs}${params}\nruntime: ${plan.runtime}`;
  // 思路制品（ADR-027 固定两节）：标题原样使用，读面按标题上浮
  if (name === 'approach') {
    return `${base}\n\n## 歧义解读\n- fake ambiguity: ${plan.node}#${plan.attempt}\n\n## 已知限制\n- fake limitation: ${plan.node}#${plan.attempt}\n`;
  }
  // 规格制品（ADR-027 判据对账两节）：同上
  if (name === 'spec') {
    return `${base}\n\n## 任务原文对账表\n- fake reconcile: ${plan.node}#${plan.attempt}\n\n## 歧义与假设\n- fake assumption: ${plan.node}#${plan.attempt}\n`;
  }
  return base;
}

/** 协议行 writer：fd 常开 + 每行 fsync；IO 失败静默（黑盒降级路径） */
function protocolWriter(eventsFile: string): ((o: Record<string, unknown>) => void) | null {
  try {
    mkdirSync(dirname(eventsFile), { recursive: true });
    const fd = openSync(eventsFile, 'a');
    return (o) => {
      try {
        writeSync(fd, `${JSON.stringify({ t: new Date().toISOString(), ...o })}\n`);
      } catch {
        // 静默
      }
    };
  } catch {
    return null;
  }
}

/** 失败类 mode 的一次性上行（crash/timeout 前落 hello+turn 供归因；不监听下行） */
function writeProtocolLines(plan: FakePlan): void {
  const file = process.env.NODE_AGENT_EVENTS_FILE;
  if (!file || !plan.plugin) return;
  const emit = protocolWriter(file);
  if (!emit) return;
  if (plan.plugin.hello !== false) emit({ proto: 1, type: 'hello', impl: 'fake-node@1' });
  plan.plugin.reasons.forEach((reason, i) => {
    emit({ type: 'turn', n: i + 1, reason });
    const tokens = plan.plugin?.usage?.[i];
    if (tokens) emit({ type: 'usage', turn: i + 1, tokens });
  });
}

/**
 * M6 长跑节奏：hello → 逐 turn 上报（间隔给 supervisor 轮询/注入留窗口）→
 * obey 等 inject 到达再落产物；cancel 立即 exit 1。行为全部由 plan.plugin 驱动，桩零决策。
 */
async function runWithProtocol(plan: FakePlan): Promise<void> {
  const plugin = plan.plugin!;
  const emit = protocolWriter(process.env.NODE_AGENT_EVENTS_FILE ?? '');
  const sockPath = process.env.NODE_AGENT_CTRL_SOCKET;
  let injected = false;

  if (sockPath && emit) {
    try {
      mkdirSync(dirname(sockPath), { recursive: true });
      if (!isPipeEndpoint(sockPath)) {
        try {
          unlinkSync(sockPath);
        } catch {
          // 无残留
        }
      }
      const server = createServer((conn) => {
        conn.unref();
        let buf = '';
        conn.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const replies: string[] = [];
          let nl: number;
          while ((nl = buf.indexOf('\n')) !== -1) {
            const raw = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (raw.trim() === '') continue;
            try {
              const cmd = JSON.parse(raw) as { cmd?: string };
              if (cmd.cmd === 'inject') injected = true;
              else if (cmd.cmd === 'cancel') {
                replies.push('{"ok":true}');
                try {
                  conn.end(replies.map((r) => `${r}\n`).join(''));
                } catch {
                  // 已断
                }
                setTimeout(() => process.exit(1), 30).unref?.();
                return;
              }
              replies.push('{"ok":true}');
            } catch {
              replies.push('{"ok":false,"error":"bad-json"}');
            }
          }
          try {
            conn.end(replies.map((r) => `${r}\n`).join(''));
          } catch {
            // 已断
          }
        });
      });
      server.listen(sockPath);
      server.unref();
    } catch {
      // 下行建立失败：上行照常
    }
  }

  if (emit) {
    if (plugin.hello !== false) emit({ proto: 1, type: 'hello', impl: 'fake-node@1' });
    const interval = plugin.usageIntervalMs ?? 300;
    for (let i = 0; i < plugin.reasons.length; i++) {
      if (i > 0) await sleep(interval);
      emit({ type: 'turn', n: i + 1, reason: plugin.reasons[i] });
      const tokens = plugin.usage?.[i];
      if (tokens) emit({ type: 'usage', turn: i + 1, tokens });
    }
    if (plugin.sock === 'obey') {
      const t0 = Date.now();
      while (!injected && Date.now() - t0 < (plugin.waitMs ?? 8000)) {
        await sleep(50);
      }
      emit({ type: 'tool', name: 'fake', summary: injected ? 'wrap-up after inject' : 'no inject arrived' });
    }
  }
}

async function main(): Promise<void> {
  const plan = JSON.parse(process.env.FAKE_NODE_PLAN ?? '{}') as FakePlan;
  const longRun = plan.plugin !== undefined && plan.plugin.sock !== undefined && plan.mode === 'ok';
  if (longRun) {
    await runWithProtocol(plan);
  } else {
    writeProtocolLines(plan);
  }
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
  // 拒绝出口与不产图桩：只写决策记录，graph 可选输出缺席（ADR-010 决策 11）
  const noGraph = plan.mode === 'compose-reject' || plan.mode === 'compose-no-graph';
  for (const [name, o] of fileOuts) {
    if (name === skip || (noGraph && name === 'graph')) continue;
    if (o.multiple) {
      // multiple 目录输出（design §8.3 2026-09-18）：桩侧写 2 个文件——登记/回带/读面按集校验
      const dir = join(process.cwd(), o.path as string);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, '1.png'), contentFor(plan, name));
      writeFileSync(join(dir, '2.png'), contentFor(plan, name));
    } else {
      const p = join(process.cwd(), o.path as string);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, contentFor(plan, name));
    }
  }

  if (Object.values(plan.outputs).some((o) => o.channel === 'git')) {
    // 交付纯度（与真实 coder 纪律同构，M4 收口备注）：file 信道产物（.dsh-outputs/ 等）
    // 永不进分支——显式 add git 信道文件；断电重试后轨间 attempt 混合，若 file 产物随 add -A
    // 入分支且内容含 attempt 序号，fan-in 会把它当真实冲突（v4 断电矩阵实测发现）
    if (plan.mode === 'fanout-clean') {
      // v3：每轨写互异文件——fan-in 试合并干净路径（ADR-008）
      writeFileSync(
        join(process.cwd(), `slot-${plan.slot ?? 0}.txt`),
        `node: ${plan.node} slot: ${plan.slot ?? 0} attempt: ${plan.attempt}\n`,
      );
      await runGit(['add', `slot-${plan.slot ?? 0}.txt`]);
      await runGit(['commit', '-m', `fake(${plan.node}#i${plan.slot ?? 0}a${plan.attempt})`]);
    } else if (plan.mode === 'fanout-conflict') {
      // v3：全轨写同文件异内容——fan-in 试合并冲突注入路径（ADR-008）
      writeFileSync(join(process.cwd(), 'shared.txt'), `slot ${plan.slot ?? 0}\n`);
      await runGit(['add', 'shared.txt']);
      await runGit(['commit', '-m', `fake(${plan.node}#i${plan.slot ?? 0}a${plan.attempt})`]);
    } else if (plan.mode === 'resolve-conflict') {
      await resolveConflictScene(plan);
    } else if (plan.mode === 'ux-quiet') {
      // v6（ux-loop）：传递面生产者稳态——零自有提交（契约非空性对照 run 起点的合法形态）
    } else if (plan.mode === 'ux-precip') {
      // v6：经验执笔——.dsh/skills/ 落技能条目并提交（eval 唯一写域）
      const skill = join(process.cwd(), '.dsh', 'skills', `${plan.node}-${plan.attempt}.md`);
      mkdirSync(dirname(skill), { recursive: true });
      writeFileSync(
        skill,
        `---\nname: ${plan.node}-${plan.attempt}\ndescription: fake skill from ${plan.node}#${plan.attempt}\n---\n\nfake precip skill (${plan.node}#${plan.attempt})\n`,
      );
      await runGit(['add', '.dsh/skills']);
      await runGit(['commit', '-m', `fake(${plan.node}#${plan.attempt}: skill)`]);
    } else {
      writeFileSync(join(process.cwd(), '.dsh-fake-change.txt'), `${plan.node}#${plan.attempt}\n`);
      await runGit(['add', '.dsh-fake-change.txt']);
      await runGit(['commit', '-m', `fake(${plan.node}#${plan.attempt})`]);
    }
  }
  process.exit(0);
}

/** 冲突解决桩（现场直送的消费侧）：解当前冲突现场 → 提交合并 → 逐一合并剩余分支（冲突就地解决） */
async function resolveConflictScene(plan: FakePlan): Promise<void> {
  const resolveNow = async (): Promise<void> => {
    const status = await new Promise<string>((resolve, reject) => {
      execFile('git', ['status', '--porcelain'], { cwd: process.cwd(), windowsHide: true }, (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout as string);
      });
    });
    const conflicted = status
      .split('\n')
      .filter((l) => /^(UU|AA|DD|AU|UA|DU|UD)\s/.test(l))
      .map((l) => l.slice(3).trim());
    for (const f of conflicted) {
      writeFileSync(join(process.cwd(), f), `resolved by fake(${plan.node}#${plan.attempt})\n`);
    }
    await runGit(['add', '-A']).catch(() => undefined);
    await runGit(['commit', '-m', `fake(${plan.node}#${plan.attempt}: resolve conflict)`]).catch(() => undefined);
  };
  await resolveNow();
  for (const b of plan.mergeQueue ?? []) {
    try {
      await runGit(['merge', '--no-ff', '-m', `fake merge ${b}`, b]);
    } catch {
      await resolveNow();
    }
  }
}

main().catch(() => {
  process.exit(1);
});
