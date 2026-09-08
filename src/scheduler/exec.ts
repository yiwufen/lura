import { modelPatchPath, nodePatchPath } from '../nodespec/install.ts';
import type { NodeExecutable } from './process.ts';

/**
 * 真节点执行体（roadmap T3.4）：dsh headless + 双 --patch（模型档 + 节点组装叠加）。
 * T3.1 实测：headless 应用层无 preset 旗标、不组装 roster；人格/工具裁剪经 patch 行覆盖，
 * flash 档经 settings.path 覆盖（用户 settings 层会遮蔽组装基座，只能换文档）。
 * job 文本恒为单个 argv 元素（implementation §4 指针纪律）。
 * v1.5：profile 参数切黑盒/增强——orchestra-node = headless + 协议实现插件（node-protocol.md）。
 * ADR-016 修订：变体档（安装期物化）废弃，节点级模型/思考深度覆盖由调用方在 spawn 期
 * 生成实例 settings 文档 + patch（loop），经 overridePatch 插在全局模型档与节点叠加之间。
 */
export function realNodeExecutable(opts: {
  home: string;
  presetsDir: string;
  presetId: string;
  jobText: string;
  /** 默认 headless（黑盒）；orchestra-node 装配了协议实现（hello/usage/终态归因） */
  profile?: 'headless' | 'orchestra-node';
  /** 运行期生成的模型覆盖 patch（settings 换文档）：插在全局模型档与节点叠加之间 */
  overridePatch?: string;
}): NodeExecutable {
  return {
    file: 'dsh',
    args: [
      '--profile',
      opts.profile ?? 'headless',
      '--patch',
      modelPatchPath(opts.home),
      ...(opts.overridePatch !== undefined ? ['--patch', opts.overridePatch] : []),
      '--patch',
      nodePatchPath(opts.presetsDir, opts.presetId),
      opts.jobText,
    ],
  };
}
