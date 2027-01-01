import { nodePatchPath } from '../nodespec/install.ts';
import { graphNodePermissionMode, type NodeExecutable } from './process.ts';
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
 * ADR-036：presetDir = 该 preset 的实际来源目录（注册表给：随包或用户目录），不是注册表根。
 */
export function realNodeExecutable(opts: {
  presetDir: string;
  jobText: string;
  /** 默认 headless（黑盒）；orchestra-node 装配了协议实现（hello/usage/终态归因） */
  profile?: 'headless' | 'orchestra-node';
  /** 运行期生成的模型覆盖 patch（agent-default-model 单 entry）：插在节点叠加之前 */
  overridePatch?: string;
  /** 独立图工坊不传 workspace，不申请 Git 元数据目录。 */
  workspace?: { spec: Pick<NodeSpec, 'outputs'>; repoDir: string };
}): NodeExecutable {
  const workspace = graphNodePermissionMode() ? undefined : opts.workspace;
  return {
    // 逻辑命令名。nodeLaunchPlan 在 spawn 前按最终环境核验并绑定绝对入口。
    file: 'dsh',
    args: [
      '--profile',
      opts.profile ?? 'headless',
      ...(opts.overridePatch !== undefined ? ['--patch', opts.overridePatch] : []),
      '--patch',
      nodePatchPath(opts.presetDir),
      ...(workspace && needsGitOutput(workspace.spec) ? ['--add-dir', workspace.repoDir] : []),
      opts.jobText,
    ],
  };
}
