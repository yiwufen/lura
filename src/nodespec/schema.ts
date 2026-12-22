import { parse as parseYaml } from 'yaml';
import { basename } from 'node:path';
import { assertTreePath } from '../repo/artifacts/registry.ts';

/**
 * Node Spec sidecar 的 schema 与解析（roadmap T1.2，design §13.1，D-6 定稿）。
 * 字段校验全量收集后一次性抛出（错误可读 = 每条带字段定位）。
 */

/** preset id / 图节点名 / 制品类型名的统一词法（implementation §2.2：id = 目录名） */
export const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

export interface OutputConvention {
  channel: 'git' | 'file';
  /** file 信道必填：工作区内相对路径（过安全校验）；git 信道无路径（实例分支提交即制品） */
  path?: string;
  /** file 信道可选（design §13.1 v6 增补 2026-09-18）：path 指向目录，类型制品 = 顶层常规文件集
   *  （≥1、不递归），树地址 <inst>/<目录名>/<文件名>；缺省 = 单文件语义 */
  multiple?: boolean;
  /** file 信道可选（design §13.1 可选输出增补 2026-12-20，ADR-010 决策 11）：制品缺席合法，
   *  契约不判缺失；证据伴随随主制品在场才要求（规划节点的拒绝出口） */
  optional?: boolean;
}

/** 证据伴随（design §8.3）：键 ∈ produces，目标 ∈ outputs 键集 */
export interface EvidenceRule {
  requires: string;
}

export interface NodeSpec {
  id: string;
  version: string;
  consumes: readonly string[];
  produces: readonly string[];
  outputs: Readonly<Record<string, OutputConvention>>;
  completion: string;
  evidence: Readonly<Record<string, EvidenceRule>>;
  /** daemons（v4，ADR-009 决策 8）：须存活的守护进程（PATH 检查 + run 前探活 `<exe> info`） */
  environment: { requires: readonly string[]; daemons?: readonly string[] };
  /** 预算声明：ADR-035 起 wall_clock_s / max_tokens 为退役的角色档位，仅解析不执法（显式约束只有
   *  run 级 --node-time / --node-budget）；max_attempts 仅解析不决策，重试权威在图 retry 声明 */
  budget?: { wall_clock_s?: number; max_attempts?: number; max_tokens?: number };
  /** 可选节点默认型号（ADR-016 修订：具体型号 id，如视觉节点的 `deepseek-v4-flash-vision-exp`；
   *  无档位/能力约束语义；模型目录（dsh 环境聚合）具建议性——可调用型号可不在目录内） */
  model?: string;
  /** 节点所需模型输入能力（ADR-016 修订四）：词汇封闭 vision——发起期对有效型号
   *  （覆盖 ?? model ?? 全局缺省）做 image 声明硬拦截，判定只认 dsh 声明字段 */
  model_requires?: readonly string[];
}

const ROOT_FIELDS = [
  'id', 'version', 'consumes', 'produces', 'outputs',
  'completion', 'evidence', 'environment', 'budget', 'model', 'model_requires',
] as const;

/** model_requires 的封闭词汇（ADR-016 修订四）：当前仅 vision（image 输入） */
const MODEL_REQUIRES_VOCAB = ['vision'] as const;

const BUDGET_FIELDS = ['wall_clock_s', 'max_attempts', 'max_tokens'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function checkNameArray(
  v: unknown,
  field: string,
  errors: string[],
  opts: { required: boolean; allowEmpty: boolean },
): readonly string[] | undefined {
  if (v === undefined) {
    if (opts.required) {
      errors.push(`${field}: required`);
      return undefined;
    }
    return [];
  }
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    errors.push(`${field}: must be an array of strings`);
    return undefined;
  }
  const arr = v as readonly string[];
  if (arr.length === 0 && !opts.allowEmpty) {
    errors.push(`${field}: must not be empty`);
    return undefined;
  }
  const seen = new Set<string>();
  for (const x of arr) {
    if (!NAME_RE.test(x)) errors.push(`${field}: invalid name '${x}' (must match ${NAME_RE.source})`);
    if (seen.has(x)) errors.push(`${field}: duplicate '${x}'`);
    seen.add(x);
  }
  return arr;
}

export function parseNodeSpec(text: string, ctx?: string): NodeSpec {
  const at = ctx ?? 'input';
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (e) {
    throw new Error(`invalid node-spec ${at}: YAML parse failed: ${(e as Error).message}`);
  }
  if (!isRecord(doc)) {
    throw new Error(`invalid node-spec ${at}: root must be a mapping`);
  }

  const errors: string[] = [];
  for (const key of Object.keys(doc)) {
    if (!(ROOT_FIELDS as readonly string[]).includes(key)) {
      errors.push(`${key}: unknown field (allowed: ${ROOT_FIELDS.join(', ')})`);
    }
  }

  if (typeof doc.id !== 'string' || !NAME_RE.test(doc.id)) {
    errors.push(`id: must match ${NAME_RE.source}`);
  }
  if (typeof doc.version !== 'string' || !SEMVER_RE.test(doc.version)) {
    errors.push('version: must be semver X.Y.Z (e.g. 1.0.0)');
  }

  const consumes = checkNameArray(doc.consumes, 'consumes', errors, { required: false, allowEmpty: true });
  const produces = checkNameArray(doc.produces, 'produces', errors, { required: true, allowEmpty: false });

  const outputs: Record<string, OutputConvention> = {};
  const rawOutputs = doc.outputs;
  if (rawOutputs === undefined) {
    errors.push('outputs: required (collection convention, design §8.4 step ②)');
  } else if (!isRecord(rawOutputs)) {
    errors.push('outputs: must be a mapping');
  } else {
    for (const [name, raw] of Object.entries(rawOutputs)) {
      if (!isRecord(raw)) {
        errors.push(`outputs.${name}: must be a mapping with 'channel'`);
        continue;
      }
      if (raw.channel === 'git') {
        for (const key of Object.keys(raw)) {
          if (key !== 'channel') errors.push(`outputs.${name}: git channel takes no ${key} (instance branch commits are the artifact)`);
        }
        outputs[name] = { channel: 'git' };
      } else if (raw.channel === 'file') {
        for (const key of Object.keys(raw)) {
          if (!['channel', 'path', 'multiple', 'optional'].includes(key)) {
            errors.push(`outputs.${name}: unknown field '${key}' (allowed: channel, path, multiple, optional)`);
          }
        }
        if (typeof raw.path !== 'string' || raw.path.length === 0) {
          errors.push(`outputs.${name}: file channel requires a workspace-relative 'path'`);
        } else {
          try {
            assertTreePath(raw.path);
          } catch {
            errors.push(`outputs.${name}: unsafe path '${raw.path}' (workspace-relative, no '..'/absolute/backslash)`);
          }
        }
        if (raw.multiple !== undefined && raw.multiple !== true) {
          errors.push(`outputs.${name}: multiple must be true if present (directory-form output, design §13.1)`);
        }
        if (raw.optional !== undefined && raw.optional !== true) {
          errors.push(`outputs.${name}: optional must be true if present (absent artifact is legal, design §13.1)`);
        }
        outputs[name] = {
          channel: 'file',
          path: typeof raw.path === 'string' ? raw.path : undefined,
          ...(raw.multiple === true ? { multiple: true } : {}),
          ...(raw.optional === true ? { optional: true } : {}),
        };
      } else {
        errors.push(`outputs.${name}: channel must be 'git' or 'file'`);
      }
    }
    if (produces) {
      for (const t of produces) {
        if (!(t in rawOutputs)) errors.push(`outputs: produced type '${t}' has no output convention`);
      }
    }
    // 树地址 = <inst>/<basename>，multiple 输出 = 目录前缀 <inst>/<目录名>/（design §8.3）：
    // 同 basename 即同地址（含目录 vs 目录）；单文件/嵌套路径落在 multiple 目录内 = 同一工作区文件双重收集
    const owner = new Map<string, string>();
    const dirs: { name: string; path: string }[] = [];
    for (const [name, o] of Object.entries(outputs)) {
      if (o.channel !== 'file' || !o.path) continue;
      const b = basename(o.path);
      const prev = owner.get(b);
      if (prev !== undefined) {
        errors.push(`outputs.${name}: basename '${b}' collides with outputs.${prev} (artifact tree address must be unique per spec)`);
      } else {
        owner.set(b, name);
      }
      if (o.multiple) dirs.push({ name, path: o.path });
    }
    for (const [name, o] of Object.entries(outputs)) {
      if (o.channel !== 'file' || !o.path) continue;
      for (const d of dirs) {
        if (name !== d.name && o.path.startsWith(`${d.path}/`)) {
          errors.push(`outputs.${name}: path '${o.path}' lies inside multiple output outputs.${d.name} directory '${d.path}' (would be collected twice)`);
        }
      }
    }
  }

  const completion = typeof doc.completion === 'string' ? doc.completion : '';
  if (completion.trim().length === 0) {
    errors.push('completion: required non-empty free text (verbatim into job text, implementation §6.2)');
  }

  const evidence: Record<string, EvidenceRule> = {};
  if (doc.evidence !== undefined) {
    if (!isRecord(doc.evidence)) {
      errors.push('evidence: must be a mapping { <produced type>: { requires: <outputs key> } }');
    } else {
      for (const [k, v] of Object.entries(doc.evidence)) {
        if (produces && !produces.includes(k)) errors.push(`evidence.${k}: key must be a produced type`);
        if (!isRecord(v) || typeof v.requires !== 'string') {
          errors.push(`evidence.${k}: must be { requires: <outputs key> }`);
        } else if (isRecord(rawOutputs) && !(v.requires in rawOutputs)) {
          errors.push(`evidence.${k}: requires '${v.requires}' is not an outputs key`);
        } else {
          evidence[k] = { requires: v.requires };
        }
      }
    }
  }

  let environment: { requires: readonly string[]; daemons?: readonly string[] } = { requires: [] };
  if (doc.environment !== undefined) {
    if (!isRecord(doc.environment)) {
      errors.push('environment: must be a mapping');
    } else {
      for (const key of Object.keys(doc.environment)) {
        if (!['requires', 'daemons'].includes(key)) {
          errors.push(`environment.${key}: unknown field (allowed: requires, daemons)`);
        }
      }
      const req = doc.environment.requires;
      if (req !== undefined) {
        if (!Array.isArray(req) || req.some((x) => typeof x !== 'string' || x.length === 0 || x.includes('/'))) {
          errors.push('environment.requires: must be an array of executable names (no path separators)');
        } else {
          environment = { ...environment, requires: [...req] };
        }
      }
      const dae = doc.environment.daemons;
      if (dae !== undefined) {
        if (!Array.isArray(dae) || dae.some((x) => typeof x !== 'string' || x.length === 0 || x.includes('/'))) {
          errors.push('environment.daemons: must be an array of executable names (no path separators)');
        } else {
          environment = { ...environment, daemons: [...dae] };
        }
      }
    }
  }

  let budget: NodeSpec['budget'];
  if (doc.budget === undefined) {
    budget = undefined; // ADR-035：budget 整体可缺席
  } else if (!isRecord(doc.budget)) {
    errors.push('budget: must be a mapping');
  } else {
    for (const key of Object.keys(doc.budget)) {
      if (!(BUDGET_FIELDS as readonly string[]).includes(key)) {
        errors.push(`budget.${key}: unknown field (allowed: ${BUDGET_FIELDS.join(', ')})`);
      }
    }
    const wcs = doc.budget.wall_clock_s;
    if (wcs !== undefined && (typeof wcs !== 'number' || !Number.isInteger(wcs) || wcs <= 0)) {
      errors.push('budget.wall_clock_s: must be a positive integer (seconds)');
    }
    const ma = doc.budget.max_attempts;
    if (ma !== undefined && (typeof ma !== 'number' || !Number.isInteger(ma) || ma < 1)) {
      errors.push('budget.max_attempts: must be an integer >= 1');
    }
    const mt = doc.budget.max_tokens;
    if (mt !== undefined && (typeof mt !== 'number' || !Number.isInteger(mt) || mt <= 0)) {
      errors.push('budget.max_tokens: must be a positive integer (token 预算口径: 未命中输入+输出+缓存写+缓存读)');
    }
    budget = {
      ...(typeof wcs === 'number' ? { wall_clock_s: wcs } : {}),
      ...(typeof ma === 'number' ? { max_attempts: ma } : {}),
      ...(typeof mt === 'number' ? { max_tokens: mt } : {}),
    };
  }

  let model: string | undefined;
  if (doc.model !== undefined) {
    if (typeof doc.model !== 'string' || !NAME_RE.test(doc.model)) {
      errors.push(`model: must match ${NAME_RE.source} (default model id, e.g. 'deepseek-v4-flash-vision-exp')`);
    } else {
      model = doc.model;
    }
  }

  let model_requires: readonly string[] | undefined;
  if (doc.model_requires !== undefined) {
    if (!Array.isArray(doc.model_requires) || doc.model_requires.length === 0
      || doc.model_requires.some((x) => typeof x !== 'string')) {
      errors.push(`model_requires: must be a non-empty array of capability names (known: ${MODEL_REQUIRES_VOCAB.join(', ')})`);
    } else {
      const arr = doc.model_requires as readonly string[];
      const seen = new Set<string>();
      for (const x of arr) {
        if (!(MODEL_REQUIRES_VOCAB as readonly string[]).includes(x)) {
          errors.push(`model_requires: unknown capability '${x}' (known: ${MODEL_REQUIRES_VOCAB.join(', ')})`);
        }
        if (seen.has(x)) errors.push(`model_requires: duplicate '${x}'`);
        seen.add(x);
      }
      if (arr.every((x) => (MODEL_REQUIRES_VOCAB as readonly string[]).includes(x))) model_requires = arr;
    }
  }

  if (errors.length > 0) {
    throw new Error(`invalid node-spec ${at}:\n- ${errors.join('\n- ')}`);
  }

  return {
    id: doc.id as string,
    version: doc.version as string,
    consumes: consumes ?? [],
    produces: produces ?? [],
    outputs,
    completion,
    evidence,
    environment,
    ...(budget !== undefined ? { budget } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(model_requires !== undefined ? { model_requires } : {}),
  };
}
