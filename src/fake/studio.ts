/**
 * FAKE_STUDIO 桩（M22，ADR-013 决策 6）：dsh headless 的接口级模拟——
 * argv[2] = task 文本；env FAKE_STUDIO_TURN = 轮次号（1 起）、FAKE_STUDIO_PLAN = JSON 行为
 * 序列（'ok' | 'invalid' | 'fix'，越界缺省 'ok'）。行为：按轮次产图工件
 * （.dsh-outputs/graph.yml + routing-decision.json，对齐 composer outputs 约定）+
 * 会话档**新档**（明文 session.jsonl，行格式同 dsh JSONL 后端）→ stdout 打印回复 → exit 0。
 * 与真 headless 同被 spawn（cwd=会话目录），读路径与工件链路在 FAKE 下与真会话零差异。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { projectKey } from '../web/dshsessions.ts';
import { COMPOSE_INVALID_GRAPH, COMPOSE_SINGLE_GRAPH } from './graphs.ts';

const REPLY: Record<string, string> = {
  ok: '已产出 single@1.0.0（单节点基线）：任务粒度小，单节点最经济。',
  invalid: '已产出 broken@1.0.0：本意单节点，但 preset 引用有误。',
  fix: '已修正为 single@1.0.0：补正 preset 引用，图过静态验证。',
};

function main(): void {
  const task = process.argv[2] ?? '';
  const turn = Number(process.env.FAKE_STUDIO_TURN ?? '1');
  const plan = JSON.parse(process.env.FAKE_STUDIO_PLAN ?? '[]') as string[];
  const mode = plan[turn - 1] ?? 'ok';
  const cwd = process.cwd();

  mkdirSync(join(cwd, '.dsh-outputs'), { recursive: true });
  writeFileSync(
    join(cwd, '.dsh-outputs', 'graph.yml'),
    mode === 'invalid' ? COMPOSE_INVALID_GRAPH : COMPOSE_SINGLE_GRAPH,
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

  // 会话档新档（明文形态——server 读面对 .jsonl/.jsonl.zstd 同权）
  const sid = `studio-${String(turn).padStart(3, '0')}`;
  const dir = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'sessions', projectKey(cwd), sid);
  mkdirSync(dir, { recursive: true });
  const reply = REPLY[mode] ?? REPLY.ok!;
  const j = (o: unknown): string => JSON.stringify(o);
  writeFileSync(
    join(dir, 'session.jsonl'),
    [
      j({ type: 'session', version: 0, id: sid, createdAt: Date.now(), cwd, delegationDepth: 0, agentPreset: 'composer@1.0.0' }),
      j({ type: 'user/message', time: Date.now(), data: { content: [{ type: 'text', text: task }] } }),
      j({ type: 'assistant/message', time: Date.now(), data: { message: { content: [{ type: 'text', text: reply }] } } }),
      '',
    ].join('\n'),
  );

  process.stdout.write(`${reply}\n`);
}

main();
