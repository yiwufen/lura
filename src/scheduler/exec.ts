import { nodePatchPath } from '../nodespec/install.ts';
import type { NodeExecutable } from './process.ts';
import type { NodeSpec } from '../nodespec/schema.ts';

export function needsGitOutput(spec: Pick<NodeSpec, 'outputs'>): boolean {
  return Object.values(spec.outputs).some(output => output.channel === 'git');
}

/**
 * 真节点执行体（roadmap T3.4）：dsh headless + 组装 patch。
 * T3.1 实测：headless 应用层无 preset 旗标、不组装 roster；人格/工具裁剪经 patch 行覆盖。
 * job 文本恒为单个 argv 元素（implementation §4 指针纪律）。
 * v1.5：profile 参数切黑盒/增强——orchestra-node = headless + 协议实现插件（node-protocol.md）。
 * ADR-016 修订：节点级模型/思考深度覆盖由调用方在 spawn 期生成单 entry patch（loop），
 * 经 overridePatch 插在节点叠加之前。ADR-025：全局模型档 = profile patch 的
 * agent-default-model（无覆盖节点直接继承用户 profile 配置），不再有全局模型 patch。
 */
export function realNodeExecutable(opts: {
  presetsDir: string;
  presetId: string;
  jobText: string;
  /** 默认 headless（黑盒）；orchestra-node 装配了协议实现（hello/usage/终态归因） */
  profile?: 'headless' | 'orchestra-node';
  /** 运行期生成的模型覆盖 patch（agent-default-model 单 entry）：插在节点叠加之前 */
  overridePatch?: string;
  /** Git 元数据在 cwd 外，混合输出与纯 Git 输出都只请求同一个根。 */
  workspace?: { spec: Pick<NodeSpec, 'outputs'>; repoDir: string };
}): NodeExecutable {
  return {
    file: 'dsh',
    args: [
      '--profile',
      opts.profile ?? 'headless',
      ...(opts.overridePatch !== undefined ? ['--patch', opts.overridePatch] : []),
      '--patch',
      nodePatchPath(opts.presetsDir, opts.presetId),
      ...(opts.workspace && needsGitOutput(opts.workspace.spec) ? ['--add-dir', opts.workspace.repoDir] : []),
      opts.jobText,
    ],
  };
}
