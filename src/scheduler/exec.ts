import { modelPatchPath, nodePatchPath } from '../nodespec/install.ts';
import type { NodeExecutable } from './process.ts';

/**
 * 真节点执行体（roadmap T3.4）：dsh headless + 双 --patch（模型档 + 节点组装叠加）。
 * T3.1 实测：headless 应用层无 preset 旗标、不组装 roster；人格/工具裁剪经 patch 行覆盖，
 * flash 档经 settings.path 覆盖（用户 settings 层会遮蔽组装基座，只能换文档）。
 * job 文本恒为单个 argv 元素（implementation §4 指针纪律）。
 */
export function realNodeExecutable(opts: {
  home: string;
  presetsDir: string;
  presetId: string;
  jobText: string;
}): NodeExecutable {
  return {
    file: 'dsh',
    args: [
      '--profile',
      'headless',
      '--patch',
      modelPatchPath(opts.home),
      '--patch',
      nodePatchPath(opts.presetsDir, opts.presetId),
      opts.jobText,
    ],
  };
}
