// @dsh-orchestra/node-runner：节点代理协议（docs/node-protocol.md）的 dsh 参考实现。
// 形态：cordis 函数插件（named exports: name / inject / apply，无 default export）。
// 纪律：插件是节点的出口器官——对上只认协议（env + NDJSON），对内才耦合 dsh；
// 零决策（预算/路由判断在 supervisor）、不打宿主 stdout、一切副作用 try-catch 隔离
// （缺陷 = 无 hello = 黑盒降级，绝不拖垮节点进程）。
import type { Context } from '@deepseek-ai/cordis';

export const name = '@dsh-orchestra/node-runner';

// tokenMeter：N2 用量读数的来源（dsh-base 默认装载，headless profile 可直接注入）
export const inject = ['tokenMeter'];

export function apply(ctx: Context): void {
  // 协议公理 2（寻址环境化）/ 3（缺席无损）：无 env = 无编排器 = 静默不激活
  const eventsFile = process.env.NODE_AGENT_EVENTS_FILE;
  if (!eventsFile) return;
  void ctx; // T5.1 填充：hello / session/event 监听 / NDJSON 上行
}
