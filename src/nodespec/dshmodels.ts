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

/** deepseek-official 缺省目录（llm-deepseek DEFAULT_MODELS；settings llm-deepseek.models 可覆盖）。
 *  兜底常量不带模态（ADR-016 修订四）：orchestra 不复制插件内部 JS 常量里的能力声明——
 *  未声明一律 text，能力事实只认 settings / pi-ai data 的显式声明 */
const DEEPSEEK_DEFAULT_MODELS = ['deepseek-v4-flash', 'deepseek-v4-pro'];

/** 一个 provider 的可选型号 */
export interface ModelGroup {
  provider: string;
  /** 型号 id（不含 provider 前缀）；name = 人读名（pi-ai 目录带，缺席省略）；
   *  inputModalities = 输入模态声明（出口统一 dsh-llm 规范字段名；缺省 ["text"]——
   *  ADR-016 修订四：能力 = 声明，与型号本质无关） */
  models: { id: string; name?: string; inputModalities: string[] }[];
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

/** 模态清单读取（坏形 = null 诚实忽略——dsh 在 settings 校验层拒坏形，聚合不重复报错） */
function modalityList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.some((x) => typeof x !== 'string')) return null;
  return [...v as unknown[]] as string[];
}

/** settings 的 llm-deepseek.models 覆盖（条目 = 对象 {id,...} 或裸 id；坏形条目跳过）。
 *  条目可带 inputModalities 声明（ADR-016 修订四）；缺省目录条目一律 text（兜底常量不带模态） */
function deepseekModels(settings: Record<string, unknown>): { id: string; name?: string; inputModalities: string[] }[] {
  const section = settings['llm-deepseek'];
  const models = typeof section === 'object' && section !== null
    ? (section as Record<string, unknown>)['models']
    : undefined;
  if (!Array.isArray(models) || models.length === 0) {
    return DEEPSEEK_DEFAULT_MODELS.map((id) => ({ id, inputModalities: ['text'] }));
  }
  const out: { id: string; name?: string; inputModalities: string[] }[] = [];
  for (const m of models) {
    if (typeof m === 'string') {
      if (m.length > 0) out.push({ id: m, inputModalities: ['text'] });
      continue;
    }
    if (typeof m !== 'object' || m === null) continue;
    const rec = m as Record<string, unknown>;
    if (typeof rec['id'] !== 'string' || rec['id'].length === 0) continue;
    out.push({
      id: rec['id'],
      ...(typeof rec['name'] === 'string' ? { name: rec['name'] } : {}),
      inputModalities: modalityList(rec['inputModalities']) ?? ['text'],
    });
  }
  return out.length > 0 ? out : DEEPSEEK_DEFAULT_MODELS.map((id) => ({ id, inputModalities: ['text'] }));
}

/** pi-ai 内置数据里某 provider 的型号（<dataDir>/<provider>.json：{api: {id: {id, name, input,...}}}）；
 *  input = dsh 侧的输入模态声明（ADR-016 修订四事实源），坏形缺席 */
function builtinProviderModels(
  dataDir: string,
  provider: string,
): { id: string; name?: string; input?: string[] }[] {
  const file = join(dataDir, `${provider}.json`);
  if (!existsSync(file)) return [];
  try {
    const doc = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (typeof doc !== 'object' || doc === null) return [];
    const out: { id: string; name?: string; input?: string[] }[] = [];
    for (const models of Object.values(doc as Record<string, unknown>)) {
      if (typeof models !== 'object' || models === null) continue;
      for (const m of Object.values(models as Record<string, unknown>)) {
        if (typeof m !== 'object' || m === null) continue;
        const rec = m as Record<string, unknown>;
        if (typeof rec['id'] === 'string' && rec['id'].length > 0) {
          out.push({
            id: rec['id'],
            ...(typeof rec['name'] === 'string' ? { name: rec['name'] } : {}),
            ...(modalityList(rec['input']) !== null ? { input: modalityList(rec['input'])! } : {}),
          });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** pi-ai 内置数据 + settings profile 的合并（dsh-llm-pi-ai resolveRouteModels 同款合并链）：
 *  models 清单缺席 = 服务内置目录原样（modelOverrides 按 id 逐型号打补丁）；清单在场 =
 *  替换目录，条目能力 = entry.input ?? 内置按 id ?? 路由 defaultInput（缺省 ["text"]）。
 *  modelOverrides/defaultInput 必须照抄——漏读会把合法配置误判 text-only 导致拦截误杀 */
function piAiProviderModels(
  dataDir: string,
  provider: string,
  profile: unknown,
): { id: string; name?: string; inputModalities: string[] }[] {
  const p = typeof profile === 'object' && profile !== null ? profile as Record<string, unknown> : {};
  const builtin = builtinProviderModels(dataDir, provider);
  const defaultInput = modalityList(p['defaultInput']) ?? ['text'];
  const overrides = typeof p['modelOverrides'] === 'object' && p['modelOverrides'] !== null
    ? p['modelOverrides'] as Record<string, unknown>
    : null;
  const configured = Array.isArray(p['models']) ? p['models'] : null;
  if (configured === null) {
    if (builtin.length === 0) return [];
    return builtin.map((b) => {
      const ov = overrides !== null && typeof overrides[b.id] === 'object' && overrides[b.id] !== null
        ? overrides[b.id] as Record<string, unknown>
        : null;
      const input = (ov !== null ? modalityList(ov['input']) : null) ?? b.input ?? defaultInput;
      return { id: b.id, ...(b.name !== undefined ? { name: b.name } : {}), inputModalities: input };
    });
  }
  const out: { id: string; name?: string; inputModalities: string[] }[] = [];
  for (const raw of configured) {
    const rec = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : null;
    const id = typeof raw === 'string' ? raw : rec !== null && typeof rec['id'] === 'string' ? rec['id'] : undefined;
    if (id === undefined || id.length === 0) continue;
    const base = builtin.find((b) => b.id === id);
    const input = (rec !== null ? modalityList(rec['input']) : null) ?? base?.input ?? defaultInput;
    out.push({
      id,
      ...(rec !== null && typeof rec['name'] === 'string' ? { name: rec['name'] } : base?.name !== undefined ? { name: base.name } : {}),
      inputModalities: input,
    });
  }
  return out;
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

  const groups: ModelGroup[] = [{ provider: 'deepseek-official', models: deepseekModels(settings) }];

  const piAi = settings['llm-pi-ai'];
  const providers = typeof piAi === 'object' && piAi !== null ? (piAi as Record<string, unknown>)['providers'] : undefined;
  if (typeof providers === 'object' && providers !== null) {
    const dataDir = paths.piAiDataDir !== undefined ? paths.piAiDataDir : findPiAiDataDir(paths.pathEnv);
    for (const [provider, cfg] of Object.entries(providers as Record<string, unknown>)) {
      const models = dataDir === null ? [] : piAiProviderModels(dataDir, provider, cfg);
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

/** 复合 id → 目录条目；未命中 = null（目录外，无能力事实） */
export function catalogEntryOf(catalog: ModelCatalog, composite: string): { id: string; name?: string; inputModalities: string[] } | undefined {
  const split = splitComposite(composite);
  if (split === null) return undefined;
  return catalog.groups.find((g) => g.provider === split[0])?.models.find((m) => m.id === split[1]);
}

/** 型号 → 复合 id（ADR-016 修订四）：复合形态原样返回；裸 id（node-spec `model:`）按目录解析
 *  provider——优先 baseProvider 组，其次全目录唯一命中；目录外回落 baseProvider + 裸 id
 *  （fail-loud：配置错误由 dsh 请求期诚实报错，不静默降档到全局缺省） */
export function resolveModelComposite(model: string, catalog: ModelCatalog, baseProvider: string): string {
  if (splitComposite(model) !== null) return model;
  const groupsWith = catalog.groups.filter((g) => g.models.some((m) => m.id === model));
  const provider = groupsWith.find((g) => g.provider === baseProvider)?.provider
    ?? (groupsWith.length === 1 ? groupsWith[0]!.provider : baseProvider);
  return `${provider}/${model}`;
}

/** 能力拦截判定节点（结构化入参：FrozenGraph 节点与 registry spec 都满足此形） */
export interface CapabilityNode {
  name: string;
  spec: { model?: string; model_requires?: readonly string[] };
}

/** needs-vision 节点的发起期硬拦截判定（ADR-016 修订四，纯函数）：
 *  有效型号 = run 覆盖 ?? spec.model ?? 全局缺省（base）；经目录解析后——
 *  命中且 inputModalities 无 image → error（dsh 将拒图，fail-fast）；
 *  目录外 → warning（无声明事实不拦，fail-open，运行时 dsh 请求期兜底） */
export function checkVisionRequirement(
  nodes: readonly CapabilityNode[],
  nodeModels: Record<string, string> | undefined,
  catalog: ModelCatalog,
  base: { provider: string; model: string },
): { errors: readonly string[]; warnings: readonly string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const n of nodes) {
    if (!(n.spec.model_requires ?? []).includes('vision')) continue;
    const raw = nodeModels?.[n.name] ?? n.spec.model ?? base.model;
    const composite = resolveModelComposite(raw, catalog, base.provider);
    const entry = catalogEntryOf(catalog, composite);
    if (entry === undefined) {
      warnings.push(
        `node '${n.name}' 需要 vision（model_requires），有效型号 '${composite}' 不在模型目录内——无能力声明事实，放行（运行时由 dsh 请求期拒图兜底）`,
      );
    } else if (!entry.inputModalities.includes('image')) {
      errors.push(
        `node '${n.name}' 需要 vision（model_requires），有效型号 '${composite}' 无 image 输入声明` +
          `（inputModalities: [${entry.inputModalities.join(', ')}]）——dsh 将拒绝图片输入；` +
          `请改选带 image 声明的型号，或在 dsh settings 中为该型号声明 inputModalities`,
      );
    }
  }
  return { errors, warnings };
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
