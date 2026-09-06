import { modelPatchPath, modelVariantPatchPath, nodePatchPath } from '../nodespec/install.ts';
import type { NodeExecutable } from './process.ts';

/**
 * 真节点执行体（roadmap T3.4）：dsh headless + 双 --patch（模型档 + 节点组装叠加）。
 * T3.1 实测：headless 应用层无 preset 旗标、不组装 roster；人格/工具裁剪经 patch 行覆盖，
 * flash 档经 settings.path 覆盖（用户 settings 层会遮蔽组装基座，只能换文档）。
 * job 文本恒为单个 argv 元素（implementation §4 指针纪律）。
 * v1.5：profile 参数切黑盒/增强——orchestra-node = headless + 协议实现插件（node-protocol.md）。
 * v6 增补（design §13.1）：spec 声明模型变体时插第三层 patch（settings 换档，仅声明处生效）。
 */
export function realNodeExecutable(opts: {
  home: string;
  presetsDir: string;
  presetId: string;
  jobText: string;
  /** 默认 headless（黑盒）；orchestra-node 装配了协议实现（hello/usage/终态归因） */
  profile?: 'headless' | 'orchestra-node';
  /** 可选模型变体（node-spec `model` 字段）：insert 到全局模型档与节点叠加之间 */
  modelVariant?: string;
}): NodeExecutable {
  const variantPatch = opts.modelVariant !== undefined ? modelVariantPatchPath(opts.home, opts.modelVariant) : null;
  return {
    file: 'dsh',
    args: [
      '--profile',
      opts.profile ?? 'headless',
      '--patch',
      modelPatchPath(opts.home),
      ...(variantPatch !== null ? ['--patch', variantPatch] : []),
      '--patch',
      nodePatchPath(opts.presetsDir, opts.presetId),
      opts.jobText,
    ],
  };
}
