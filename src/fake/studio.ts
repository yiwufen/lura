/**
 * FAKE_STUDIO 桩（M22，ADR-013 决策 6）：dsh headless 的接口级模拟——
 * argv[2] = task 文本；env FAKE_STUDIO_TURN = 轮次号（1 起）、FAKE_STUDIO_PLAN = JSON 行为
 * 序列（'ok' | 'invalid' | 'fix' | 'fail'，越界缺省 'ok'）。
 * 行为：按轮次产图工件（.dsh-outputs/graph.yml + routing-decision.json，对齐 composer
 * outputs 约定）+ 会话档**新档** → stdout 打印回复 → exit 0；'fail' = stderr 死因 + exit 1
 * 不写档（真轮秒死的 FAKE 可测形态，供观测面回归）。
 * 桩档 = 与真 dsh 同格式的 zstd 多帧档（§8.43 实测修正：dsh 会话后端首次触碰做全根级
 * 编码检查，同根任何相反后缀 session.* 即拒）——首帧仅 header 行、事件行 seq 从 0 连续、
 * cwd 绝对路径、ZSTD_c_checksumFlag 对齐 dsh 写侧。落点 = 会话目录本地 .dsh-sessions/
 * （ADR-013 决策 6 2026-09-06 修订：真 dsh 对会话根做跨项目目录 id 唯一性检查，桩固定
 * id 不得进共享根——实测曾令 dsh web 拒启动）。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { constants, zstdCompressSync } from 'node:zlib';
import { projectKey } from '../web/dshsessions.ts';
import { COMPOSE_INVALID_GRAPH, COMPOSE_SINGLE_GRAPH } from './graphs.ts';

const REPLY: Record<string, string> = {
  ok: '已产出 single@1.0.0（单节点基线）：任务粒度小，单节点最经济。',
  invalid: '已产出 broken@1.0.0：本意单节点，但 preset 引用有误。',
  fix: '已修正为 single@1.0.0：补正 preset 引用，图过静态验证。',
};

/** dsh 写侧同款单帧（checksum 开启；默认压缩级别） */
function frame(text: string): Buffer {
  return zstdCompressSync(Buffer.from(text, 'utf8'), {
    params: { [constants.ZSTD_c_checksumFlag]: 1 },
  });
}

function main(): void {
  const task = process.argv[2] ?? '';
  const turn = Number(process.env.FAKE_STUDIO_TURN ?? '1');
  const attempt = Number(process.env.FAKE_STUDIO_ATTEMPT ?? '1');
  const plan = JSON.parse(process.env.FAKE_STUDIO_PLAN ?? '[]') as string[];
  // fail 只首试触发（失败轮不落档 → 轮号不增，重试需降级才可恢复）；其余行为按轮位
  const mode = plan[turn - 1] ?? 'ok';
  const effective = mode === 'fail' && attempt > 1 ? 'ok' : mode;
  const cwd = resolve(process.cwd());

  if (effective === 'fail') {
    // 模拟真轮秒死形态（如根级编码冲突）：stderr 死因 + 非零退出 + 零落盘
    process.stderr.write(
      'dsh: session artifact uses .jsonl, but this backend is configured for compression "zstd"; '
        + 'use a separate root or select the matching compression mode\n',
    );
    process.exit(1);
  }

  mkdirSync(join(cwd, '.dsh-outputs'), { recursive: true });
  writeFileSync(
    join(cwd, '.dsh-outputs', 'graph.yml'),
    effective === 'invalid' ? COMPOSE_INVALID_GRAPH : COMPOSE_SINGLE_GRAPH,
  );
  writeFileSync(
    join(cwd, '.dsh-outputs', 'routing-decision.json'),
    `${JSON.stringify(
      {
        form: 'single',
        rationale: { tokenCost: '任务粒度小，单节点最省', failureSurface: '无跨节点类型流，失败面最小', attribution: '单一责任节点，归因直接' },
        rejected: [],
      },
      null,
      2,
    )}\n`,
  );

  // 会话档新档：zstd 两帧（帧1 仅 header 行；帧2 事件行 seq 从 0 连续）——落会话目录本地根
  const sid = `studio-${String(turn).padStart(3, '0')}`;
  const dir = join(cwd, '.dsh-sessions', projectKey(cwd), sid);
  mkdirSync(dir, { recursive: true });
  const reply = REPLY[effective] ?? REPLY.ok!;
  const j = (o: unknown): string => JSON.stringify(o);
  const events = [
    j({ type: 'user/message', seq: 0, time: Date.now(), data: { content: [{ type: 'text', text: task }] } }),
    j({ type: 'assistant/message', seq: 1, time: Date.now(), data: { message: { content: [{ type: 'text', text: reply }] } } }),
  ];
  writeFileSync(
    join(dir, 'session.jsonl.zstd'),
    Buffer.concat([
      frame(`${j({ type: 'session', version: 0, id: sid, createdAt: Date.now(), cwd, delegationDepth: 0, agentPreset: 'composer@1.1.0' })}\n`),
      frame(`${events.join('\n')}\n`),
    ]),
  );

  process.stdout.write(`${reply}\n`);
}

main();
