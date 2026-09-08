/**
 * dsh 环境的模型目录聚合（ADR-016 修订二）：dsh web 的模型选择列表 = 全部 LLM 插件的
 * provider 目录并集——deepseek-official（llm-deepseek）+ 用户 settings 配置的 llm-pi-ai
 * providers（模型目录在 pi-ai 内置数据 <provider>.json）。orchestra 复刻同一聚合而非硬编
 * 目录（硬编必随 dsh/插件版本漂移——zai-coding-cn 缺失即实测教训）。
 * 值表示 = `<provider>/<型号>` 复合 id（agent-default-model 需要 provider+model 两元）。
 * dsh 包定位失败（未装/桩环境）= 诚实降级为 deepseek 缺省目录，不造 zda 假数据。
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

/** deepseek-official 缺省目录（llm-deepseek DEFAULT_MODELS；settings llm-deepseek.models 可覆盖） */
const DEEPSEEK_DEFAULT_MODELS = ['deepseek-v4-flash', 'deepseek-v4-pro'];

/** 一个 provider 的可选型号 */
export interface ModelGroup {
  provider: string;
  /** 型号 id（不含 provider 前缀）；name = 人读名（pi-ai 目录带，缺席省略） */
  models: { id: string; name?: string }[];
}

export interface ModelCatalog {
  groups: ModelGroup[];
}

/** 用户 dsh settings 路径（$DSH_HOME 语义与 dsh 一致：env 优先，缺省 ~/.dsh） */
export function userDshSettingsFile(): string {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'settings.yaml');
}

/**
 * 沿 PATH 定位 dsh 包根（真实执行体的包，即 orchestra spawn 的同一信任链）：
 * realpath(bin) 逐级上溯找 name === '@deepseek-ai/dsh' 的 package.json。
 * 找不到（未安装/桩脚本）= null。
 */
export function findDshPackageRoot(pathEnv?: string): string | null {
  const dirs = (pathEnv ?? process.env.PATH ?? '').split(delimiter).filter((d) => d.length > 0);
  for (const dir of dirs) {
    const bin = join(dir, 'dsh');
    if (!existsSync(bin)) continue;
    let resolved: string;
    try {
      resolved = realpathSync(bin);
    } catch {
      continue;
    }
    let cur = resolved.startsWith('/') ? resolved.slice(0, resolved.lastIndexOf('/')) : resolved;
    for (let guard = 0; guard < 12 && cur.length > 1; guard += 1) {
      const pkgFile = join(cur, 'package.json');
      if (existsSync(pkgFile)) {
        try {
          const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { name?: string };
          if (pkg.name === '@deepseek-ai/dsh') return cur;
        } catch {
          // 坏 package.json 继续上溯
        }
      }
      cur = cur.slice(0, cur.lastIndexOf('/'));
    }
  }
  return null;
}

/** settings 的 llm-deepseek.models 覆盖（条目 = 对象 {id,...}；坏形条目跳过） */
function deepseekModels(settings: Record<string, unknown>): string[] {
  const section = settings['llm-deepseek'];
  if (typeof section !== 'object' || section === null) return DEEPSEEK_DEFAULT_MODELS;
  const models = (section as Record<string, unknown>)['models'];
  if (!Array.isArray(models)) return DEEPSEEK_DEFAULT_MODELS;
  const ids = models
    .map((m) => (typeof m === 'string' ? m : typeof m === 'object' && m !== null ? (m as Record<string, unknown>)['id'] : undefined))
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
  return ids.length > 0 ? ids : DEEPSEEK_DEFAULT_MODELS;
}

/** pi-ai 内置数据里某 provider 的型号（<dataDir>/<provider>.json：{api: {id: {id, name,...}}}） */
function piAiProviderModels(dataDir: string, provider: string, configured: unknown): { id: string; name?: string }[] {
  // settings 显式声明的 models 优先（schema：条目对象或裸 id）
  if (Array.isArray(configured)) {
    const ids = configured
      .map((m) => (typeof m === 'string' ? m : typeof m === 'object' && m !== null ? (m as Record<string, unknown>)['id'] : undefined))
      .filter((v): v is string => typeof v === 'string' && v.length > 0);
    if (ids.length > 0) return ids.map((id) => ({ id }));
  }
  const file = join(dataDir, `${provider}.json`);
  if (!existsSync(file)) return [];
  try {
    const doc = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (typeof doc !== 'object' || doc === null) return [];
    const out: { id: string; name?: string }[] = [];
    for (const models of Object.values(doc as Record<string, unknown>)) {
      if (typeof models !== 'object' || models === null) continue;
      for (const m of Object.values(models as Record<string, unknown>)) {
        if (typeof m !== 'object' || m === null) continue;
        const rec = m as Record<string, unknown>;
        if (typeof rec['id'] === 'string' && rec['id'].length > 0) {
          out.push({ id: rec['id'], ...(typeof rec['name'] === 'string' ? { name: rec['name'] } : {}) });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 聚合 dsh 环境模型目录：deepseek-official（settings 覆盖或缺省）+ settings llm-pi-ai.providers
 * 各 provider（pi-ai 内置数据；dsh 包定位失败 = 该组缺席——诚实降级不造假）。
 * @param paths 覆盖注入（测试缝）：settings 文件路径 / pi-ai data 目录 / PATH
 */
export function readModelCatalog(paths: { settingsFile?: string; piAiDataDir?: string | null; pathEnv?: string } = {}): ModelCatalog {
  const settingsFile = paths.settingsFile ?? userDshSettingsFile();
  let settings: Record<string, unknown> = {};
  try {
    const doc = parseYaml(readFileSync(settingsFile, 'utf8')) as unknown;
    if (typeof doc === 'object' && doc !== null) settings = doc as Record<string, unknown>;
  } catch {
    settings = {};
  }

  const groups: ModelGroup[] = [{ provider: 'deepseek-official', models: deepseekModels(settings).map((id) => ({ id })) }];

  const piAi = settings['llm-pi-ai'];
  const providers = typeof piAi === 'object' && piAi !== null ? (piAi as Record<string, unknown>)['providers'] : undefined;
  if (typeof providers === 'object' && providers !== null) {
    const dataDir = paths.piAiDataDir !== undefined ? paths.piAiDataDir : findPiAiDataDir(paths.pathEnv);
    for (const [provider, cfg] of Object.entries(providers as Record<string, unknown>)) {
      const models = dataDir === null ? [] : piAiProviderModels(dataDir, provider, typeof cfg === 'object' && cfg !== null ? (cfg as Record<string, unknown>)['models'] : undefined);
      if (models.length > 0) groups.push({ provider, models });
    }
  }
  return { groups };
}

/** pi-ai 内置数据目录（<dshPkg>/node_modules/@earendil-works/pi-ai/dist/providers/data）；dsh 未装 = null */
export function findPiAiDataDir(pathEnv?: string): string | null {
  const root = findDshPackageRoot(pathEnv);
  if (root === null) return null;
  const dir = join(root, 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'providers', 'data');
  try {
    if (existsSync(dir) && readdirSync(dir).length > 0) return dir;
  } catch {
    return null;
  }
  return null;
}

/** 目录 → 复合 id 平集（`<provider>/<型号>`；发起覆盖的值域与校验源） */
export function catalogIds(catalog: ModelCatalog): string[] {
  return catalog.groups.flatMap((g) => g.models.map((m) => `${g.provider}/${m.id}`));
}

/** 复合 id 拆分（首个 `/`）：[provider, model]；无斜杠 = null（覆盖值必须是复合形态） */
export function splitComposite(value: string): [string, string] | null {
  const i = value.indexOf('/');
  if (i <= 0 || i === value.length - 1) return null;
  return [value.slice(0, i), value.slice(i + 1)];
}

/** 生成 settings 文档（spawn 期模型覆盖）：用户 settings 全量透传（插件段如 llm-pi-ai 必须随文档——
 *  settings 换档是整文档替换，缺段 = provider 未注册）+ agent-default-model 改写 */
export function renderOverrideSettingsDoc(base: { provider: string; model: string; reasoningEffort?: string }, settingsFile: string): string {
  let doc: Record<string, unknown> = {};
  try {
    const parsed = parseYaml(readFileSync(settingsFile, 'utf8')) as unknown;
    if (typeof parsed === 'object' && parsed !== null) doc = parsed as Record<string, unknown>;
  } catch {
    doc = {};
  }
  delete doc['agent-default-model'];
  doc['agent-default-model'] = {
    provider: base.provider,
    model: base.model,
    ...(base.reasoningEffort !== undefined ? { reasoningEffort: base.reasoningEffort } : {}),
  };
  return stringifyYaml(doc);
}
