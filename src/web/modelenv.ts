/**
 * 实际工作模型读面（server 侧）：节点跑 dsh preset 时的真实型号在 <home>/dsh/ 的 settings 档里
 * （agent-default-model），不在 preset 契约里——install 只写全局缺省档（provider/model/思考深度），
 * 节点级差异由 spawn 期模型覆盖生成的实例 settings 文档承载（ADR-016 修订，不落安装资产）。
 * 本模块把全局缺省档读出来给 UI：未覆盖节点的实际型号与思考深度基线。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAgentDefaultModel } from '../nodespec/install.ts';
import { dshAssetsDir } from '../nodespec/install.ts';

export { parseAgentDefaultModel };

/** 实际型号与思考深度基线（agent-default-model；思考深度缺席 = dsh 侧解析缺省 high） */
export interface AgentDefaultModel {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

/** 全局缺省档缺席的诚实降级读面；型号/深度由上层 UI 按缺席呈现 */
export interface ModelEnv {
  default?: string;
  reasoningEffort?: string;
}

/** 读 home 的全局模型缺省档（GET /api/models 数据源）：settings.yaml 的 agent-default-model */
export function readModelEnv(home: string): ModelEnv {
  let doc: AgentDefaultModel | null = null;
  try {
    doc = parseAgentDefaultModel(readFileSync(join(dshAssetsDir(home), 'settings.yaml'), 'utf8'));
  } catch {
    doc = null;
  }
  if (doc === null) return {};
  return {
    default: doc.model,
    ...(doc.reasoningEffort !== undefined ? { reasoningEffort: doc.reasoningEffort } : {}),
  };
}
