import { createHash } from 'node:crypto';
import type { FrozenGraph } from '../graph/loader.ts';

/**
 * job 文本组装（roadmap T2.7 依赖，implementation §6.2）：任务框架 + 输入指针清单 + 完成标准声明。
 * 指针纪律：永不内联制品内容，大规格长报告一律文件形态在场（design §8.4 第⑤步）。
 * 文件输入指针 = inputs/<生产实例>/<basename>，与制品树地址同构（design §8.3）。
 */

export interface JobInput {
  channel: 'git' | 'file';
  /** 生产实例（<node>-<attempt>）：派发时就绪态解析（最新成功登记实例） */
  producerInst: string;
  /** file 信道：制品树内路径 <inst>/<basename>，物化后即消费者 inputs/ 下相对路径 */
  treePath?: string;
}

export function composeJob(opts: {
  graph: FrozenGraph;
  node: string;
  branch: string;
  base: string;
  task: string;
  inputs: Readonly<Record<string, JobInput>>;
}): { text: string; sha: string; inputs: Readonly<Record<string, JobInput>> } {
  const target = opts.graph.nodes.find((n) => n.name === opts.node);
  if (!target) throw new Error(`composeJob: no such node '${opts.node}'`);

  const lines: string[] = [
    `你是图 ${opts.graph.id} 的 ${opts.node} 节点（preset ${target.preset.id}@${target.preset.version}）。`,
    `任务：${opts.task}`,
    '输入（按需读取，不要请求更多）：',
  ];
  for (const [type, input] of Object.entries(opts.inputs)) {
    if (input.channel === 'file') {
      lines.push(`- ${type}: inputs/${input.treePath}（来自 ${input.producerInst} 的登记）`);
    } else {
      lines.push(`- ${type}: 本目录即检出（代码起点来自 ${input.producerInst}）`);
    }
  }
  lines.push(`- 工作区：分支 ${opts.branch}，基线 ${opts.base}`);
  // 运行时只陈述事实（身份/输入/工作区），交付契约（含是否 commit）全在 node-spec completion——
  // 通用尾句曾对 file 信道节点下不可能指令（§8.13-5），契约单源化后删除
  lines.push(`完成标准：${target.spec.completion}`);
  const text = `${lines.join('\n')}\n`;
  return { text, sha: createHash('sha256').update(text).digest('hex'), inputs: opts.inputs };
}
