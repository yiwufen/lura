/**
 * 实际工作模型档读面（server 侧）：节点跑 dsh preset 时的真实型号在 <home>/dsh/ 的 settings 档里
 * （agent-default-model），不在 preset 契约里——install 只把「变体名」写进 node-spec 的 model 字段，
 * 真实型号是安装期按变体写死的 settings-<变体>.yaml（design §13.1 v6）。本模块把这份
 * 环境事实读出来给 UI：缺省档（settings.yaml）＝未声明 model 变体的节点的实际型号；
 * 变体档（settings-<变体>.yaml）＝声明了该变体的节点的实际型号。展示层据此标注
 * run 图节点「实际工作模型」，与 preset 契约（能做什么/产出什么）分开。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { dshAssetsDir } from '../nodespec/install.ts';

/** 实际型号（agent-default-model 的 provider/model 对） */
export interface AgentDefaultModel {
  provider: string;
  model: string;
}

/** 解析 settings 文档（缺字段/坏 YAML 一律 null，交给上层诚实降级） */
export function parseAgentDefaultModel(text: string): AgentDefaultModel | null {
  try {
    const doc = parseYaml(text) as unknown;
    if (typeof doc !== 'object' || doc === null) return null;
    const adm = (doc as Record<string, unknown>)['agent-default-model'];
    if (typeof adm !== 'object' || adm === null) return null;
    const { provider, model } = adm as Record<string, unknown>;
    if (typeof provider !== 'string' || provider.length === 0 || typeof model !== 'string' || model.length === 0) {
      return null;
    }
    return { provider, model };
  } catch {
    return null;
  }
}

/** <home>/dsh/settings*.yaml 的型号事实；缺省档缺席 = default 缺席，变体档按文件名推导变体名 */
export interface ModelEnv {
  default?: string;
  variants: Record<string, string>;
}

function readModelFile(file: string): AgentDefaultModel | null {
  try {
    return parseAgentDefaultModel(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** 读 home 的模型环境（GET /api/models 数据源）：settings.yaml + settings-<变体>.yaml */
export function readModelEnv(home: string): ModelEnv {
  const dir = dshAssetsDir(home);
  const out: ModelEnv = { variants: {} };
  const def = readModelFile(join(dir, 'settings.yaml'));
  if (def !== null) out.default = def.model;
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return out;
  }
  for (const f of files) {
    const m = /^settings-(.+)\.yaml$/.exec(f);
    if (m === null) continue;
    const v = readModelFile(join(dir, f));
    if (v !== null) out.variants[m[1]!] = v.model;
  }
  return out;
}
