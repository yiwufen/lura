/**
 * 实际工作模型读面（server 侧）：节点跑 dsh preset 时的真实型号在 orchestra-node profile
 * patch 的 agent-default-model entry 里（ADR-025），不在 preset 契约里——全局缺省档
 * （provider/model/思考深度）+ 节点级差异由 spawn 期单 entry patch 承载（不落安装资产）。
 * 本模块把全局缺省档读出来给 UI：未覆盖节点的实际型号与思考深度基线。
 */
import { agentDefaultModelEntry, profilePatchPath, readProfilePatch } from '../nodespec/dshmodels.ts';

export { agentDefaultModelEntry };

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

/** 读全局模型缺省档（GET /api/models 数据源）：profile patch 的 agent-default-model entry */
export function readModelEnv(paths: { profilePatch?: string } = {}): ModelEnv {
  const doc = agentDefaultModelEntry(readProfilePatch(paths.profilePatch ?? profilePatchPath()));
  if (doc === null) return {};
  return {
    default: doc.model,
    ...(doc.reasoningEffort !== undefined ? { reasoningEffort: doc.reasoningEffort } : {}),
  };
}
