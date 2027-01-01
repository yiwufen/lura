/**
 * dsh 环境的模型目录聚合（ADR-016 修订二 → ADR-025 事实源迁移）：dsh web 的模型选择列表 =
 * 全部 LLM 插件的 provider 目录并集。dsh ≥0.2 废弃 settings.yaml，配置存 active profile 的
 * Cordis patch（cordis.patch.yml，entry id 定位的 config 覆盖数组）——Lura 读侧主事实源
 * = orchestra-node profile patch（spawn 实际消费的同一配置，聚合与执行单源）；pi-ai 内置数据
 * 目录降级为 builtin 目录与能力声明（inputModalities）补充源。
 * 值表示 = `<provider>/<型号>` 复合 id（agent-default-model 需要 provider+model 两元）。
 * dsh 包定位失败（未装/桩环境）= 诚实降级为 deepseek 缺省目录，不造假数据。
 */
import { existsSync, realpathSync, statSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { verifiedDsh, dshUpgrade } from './dsh-policy.ts';
import { selectedNodeEntry } from '../pathenv.ts';
import { dshHome, ORCHESTRA_PROFILE } from './profile.ts';

/** deepseek-official 兜底目录：已安装 dsh 的公开配置导出不可读时使用（ADR-025 决策 2）。
 *  兜底不带模态（ADR-016 修订六）：加载失败只诚实回退为纯文本，不凭空声明视觉能力。 */
const DEEPSEEK_DEFAULT_MODELS = ['deepseek-flash', 'deepseek-v4-pro'];

/** 一个 provider 的可选型号 */
export interface ModelGroup {
  provider: string;
  /** 型号 id（不含 provider 前缀）；name = 人读名（pi-ai 目录带，缺席省略）；
   *  inputModalities = 输入模态声明（出口统一 dsh-llm 规范字段名；缺省 ["text"]——
   *  ADR-016 修订四：能力 = 声明，与型号本质无关） */
  models: {
    id: string;
    name?: string;
    inputModalities: string[];
    /** 型号声明的思考深度词表（codex model/list；dsh 目录不带 = 用运行时基线词表） */
    reasoningEfforts?: string[];
    /** 运行时缺省档（codex model/list 的 isDefault；dsh 缺省档来自 profile patch，不在此字段） */
    isDefault?: boolean;
  }[];
}

export interface ModelCatalog {
  groups: ModelGroup[];
}

/** profile patch 的一个 entry（cordis.patch.yml 数组元素；config = 该插件 entry 的配置覆盖） */
export interface ProfilePatchEntry {
  id: string;
  name?: string;
  config?: Record<string, unknown>;
}

/** 指定 dsh home 下的 profile patch 路径（web 测试缝注入用；运行时缺省走 profilePatchPath()） */
export function profilePatchPathIn(dshHomeDir: string, profile: string = ORCHESTRA_PROFILE): string {
  return join(dshHomeDir, 'profiles', profile, 'cordis.patch.yml');
}

/** Lura spawn 所用 profile 的 patch 路径（读侧聚合与写侧换档的事实源单点） */
export function profilePatchPath(profile: string = ORCHESTRA_PROFILE): string {
  return profilePatchPathIn(dshHome(), profile);
}

/** profile patch 读取（缺席/坏形 = 空数组——上层按「无该配置」诚实降级，不重复报错） */
export function readProfilePatch(file: string): ProfilePatchEntry[] {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  try {
    const doc = parseYaml(raw) as unknown;
    if (!Array.isArray(doc)) return [];
    const out: ProfilePatchEntry[] = [];
    for (const e of doc) {
      if (typeof e !== 'object' || e === null) continue;
      const rec = e as Record<string, unknown>;
      if (typeof rec['id'] !== 'string' || rec['id'].length === 0) continue;
      out.push({
        id: rec['id'],
        ...(typeof rec['name'] === 'string' ? { name: rec['name'] } : {}),
        ...(typeof rec['config'] === 'object' && rec['config'] !== null && !Array.isArray(rec['config'])
          ? { config: rec['config'] as Record<string, unknown> }
          : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** patch 的 agent-default-model entry（全局缺省档；坏形字段缺席 = null 交上层回落） */
export function agentDefaultModelEntry(
  entries: readonly ProfilePatchEntry[],
): { provider: string; model: string; reasoningEffort?: string } | null {
  const cfg = entries.find((e) => e.id === 'agent-default-model')?.config;
  if (cfg === undefined) return null;
  const { provider, model, reasoningEffort } = cfg;
  if (typeof provider !== 'string' || provider.length === 0 || typeof model !== 'string' || model.length === 0) {
    return null;
  }
  return {
    provider,
    model,
    ...(typeof reasoningEffort === 'string' && reasoningEffort.length > 0 ? { reasoningEffort } : {}),
  };
}

/** 官方 npm 安装的首个命令必须指向包声明的真实 bin，不能仅凭上级目录名放行。 */
export function findDshPackageRoot(pathEnv?: string, pathExt?: string): string | null {
  const entry = selectedNodeEntry('dsh', { pathEnv, pathExt });
  if (!entry) return null;
  try {
    const root = dirname(dirname(entry));
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    if (pkg.name !== '@deepseek-ai/dsh' || pkg.bin?.dsh !== 'lib/bin.js') return null;
    return entry === join(root, pkg.bin.dsh) && statSync(entry).isFile() ? root : null;
  } catch {
    return null;
  }
}

/** 模态清单读取（坏形 = null 诚实忽略——dsh 在 settings 校验层拒坏形，聚合不重复报错） */
function modalityList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.some((x) => typeof x !== 'string')) return null;
  return [...v as unknown[]] as string[];
}

/** 从已安装 dsh 的 llm-deepseek 公开配置导出读取默认型号声明（ADR-025 决策 2）：
 *  优先 deepSeekConfigFields.models.meta.default，其次 plainOptions(Config({})).models。
 *  模块缺失或结构不可读 = null（调用方诚实回退纯文本缺省目录）。 */
function declaredDeepseekModels(pathEnv?: string): { id: string; name?: string; inputModalities: string[] }[] | null {
  const host = dshVersionInfo(pathEnv);
  if (!host?.supported) return null;
  const root = host.root;
  try {
    const require = createRequire(join(root, 'package.json'));
    const mod = require('@deepseek-ai/dsh-llm-deepseek') as Record<string, unknown>;
    let raw: unknown;
    const fields = mod['deepSeekConfigFields'];
    if (typeof fields === 'object' && fields !== null) {
      const models = (fields as Record<string, unknown>)['models'];
      if (typeof models === 'object' && models !== null) {
        const meta = (models as Record<string, unknown>)['meta'];
        if (typeof meta === 'object' && meta !== null) raw = (meta as Record<string, unknown>)['default'];
      }
    }
    if (raw === undefined) {
      const Config = mod['Config'];
      const plainOptions = mod['plainOptions'];
      if (typeof Config === 'function' && typeof plainOptions === 'function') {
        const resolved = (plainOptions as (value: unknown) => unknown)((Config as (value: unknown) => unknown)({}));
        const models = typeof resolved === 'object' && resolved !== null
          ? (resolved as Record<string, unknown>)['models']
          : undefined;
        raw = Array.isArray(models) ? models : undefined;
      }
    }
    if (!Array.isArray(raw)) return null;
    const out: { id: string; name?: string; inputModalities: string[] }[] = [];
    for (const m of raw) {
      if (typeof m !== 'object' || m === null) continue;
      const rec = m as Record<string, unknown>;
      if (typeof rec['id'] !== 'string' || rec['id'].length === 0) continue;
      out.push({
        id: rec['id'],
        ...(typeof rec['name'] === 'string' ? { name: rec['name'] } : {}),
        inputModalities: modalityList(rec['inputModalities']) ?? ['text'],
      });
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

/** patch 的 llm-deepseek entry config 的 models 覆盖（条目 = 对象 {id,...} 或裸 id；坏形条目跳过）。
 *  条目可带 inputModalities 声明（ADR-016 修订六）；无 patch 覆盖时读已安装 dsh 的公开声明，
 *  读取失败才回退纯文本兜底常量。 */
function deepseekModels(
  config: Record<string, unknown> | undefined,
  pathEnv?: string,
): { id: string; name?: string; inputModalities: string[] }[] {
  const models = config === undefined ? undefined : config['models'];
  if (!Array.isArray(models) || models.length === 0) {
    return declaredDeepseekModels(pathEnv)
      ?? DEEPSEEK_DEFAULT_MODELS.map((id) => ({ id, inputModalities: ['text'] }));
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
  return out.length > 0
    ? out
    : declaredDeepseekModels(pathEnv) ?? DEEPSEEK_DEFAULT_MODELS.map((id) => ({ id, inputModalities: ['text'] }));
}

/** pi-ai 内置数据里某 provider 的型号（<dataDir>/<provider>.json：{api: {id: {id, name, input,...}}}）；
 *  input = dsh 侧的输入模态声明（ADR-016 修订四事实源），坏形/数据目录缺席 = 空清单 */
function builtinProviderModels(
  dataDir: string | null,
  provider: string,
): { id: string; name?: string; input?: string[] }[] {
  if (dataDir === null) return [];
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
  dataDir: string | null,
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
 * 聚合 dsh 环境模型目录（ADR-025）：orchestra-node profile patch 的 llm-deepseek entry
 * （models 覆盖或缺省）+ llm-pi-ai entry 的 providers 各 provider（models 清单在场即聚合——
 * patch 显式清单是事实源；pi-ai 内置数据补 builtin 目录与模态，dsh 包定位失败只降模态不隐组；
 * 清单缺席的 provider 则依赖 builtin，数据目录缺席 = 该组诚实缺席）。
 * @param paths 覆盖注入（测试缝）：profile patch 文件路径 / pi-ai data 目录 / PATH
 */
export function readModelCatalog(paths: { profilePatch?: string; piAiDataDir?: string | null; pathEnv?: string } = {}): ModelCatalog {
  const entries = readProfilePatch(paths.profilePatch ?? profilePatchPath());

  const deepseekConfig = entries.find((e) => e.id === 'llm-deepseek')?.config;
  const groups: ModelGroup[] = [{ provider: 'deepseek-official', models: deepseekModels(deepseekConfig, paths.pathEnv) }];

  const piAiConfig = entries.find((e) => e.id === 'llm-pi-ai')?.config;
  const providers = piAiConfig === undefined ? undefined : piAiConfig['providers'];
  if (typeof providers === 'object' && providers !== null && !Array.isArray(providers)) {
    const dataDir = paths.piAiDataDir !== undefined ? paths.piAiDataDir : findPiAiDataDir(paths.pathEnv);
    for (const [provider, cfg] of Object.entries(providers as Record<string, unknown>)) {
      const models = piAiProviderModels(dataDir, provider, cfg);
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
        `node '${n.name}' 需要 vision（model_requires），有效型号 '${composite}' 不在模型目录内——无能力声明事实，放行（运行时请求期拒图兜底）；若图片被拒，用 --node-model ${n.name}=<provider>/<带 image 声明的型号> 覆盖`,
      );
    } else if (!entry.inputModalities.includes('image')) {
      errors.push(
        `node '${n.name}' 需要 vision（model_requires），有效型号 '${composite}' 无 image 输入声明` +
          `（inputModalities: [${entry.inputModalities.join(', ')}]）——运行时将拒绝图片输入；` +
          `请改选带 image 声明的型号：--node-model ${n.name}=<provider>/<型号>`,
      );
    }
  }
  return { errors, warnings };
}

export interface DshVersionInfo {
  root: string;
  version: string;
  supported: boolean;
}

// Node 按消费方查找最近的安装。每轮重新读清单，按真实目录去重，避免缓存旧版或漏掉嵌套副本。
function verifiedDependencies(root: string, version: string): boolean {
  const seen = new Set<string>();
  const prefix = '@deepseek-ai/dsh-';
  const consumers = ['agent', 'agent-loop', 'llm', 'session-projection', 'token-meter', 'tool-todo', 'user-approval'];
  const required = new Map<string, string[]>([
    ['@deepseek-ai/dsh', ['base', 'headless', 'session-projection', 'token-meter']],
    [prefix + 'base', consumers],
  ]);
  const visit = (dir: string, name: string): boolean => {
    const key = dir + '\0' + name;
    if (seen.has(key)) return true;
    seen.add(key);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (pkg.name !== name || typeof pkg.version !== 'string') return false;
    if (name.startsWith(prefix) && pkg.version !== version) return false;
    if (name === 'zod') {
      const match = /^4\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(pkg.version);
      if (!match || Number(match[1]) < 6 || (match[1] === '6' && Number(match[2]) < 6)) return false;
      // 直接检查官方包的 ESM/CJS 入口，避免 require.resolve 缓存上次派发时的路径。
      const entry = pkg.exports?.['.'];
      return entry?.import === './index.js' && entry?.require === './index.cjs' &&
        ['index.js', 'index.cjs'].every(file => statSync(join(dir, file)).isFile() &&
          realpathSync(join(dir, file)) === join(dir, file));
    }
    const deps = { ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
    for (const part of required.get(name) ?? []) {
      if (!pkg.dependencies?.[prefix + part]) return false;
    }
    if (name.startsWith(prefix) && consumers.includes(name.slice(prefix.length)) && !pkg.dependencies?.zod) return false;
    // 普通包名的搜索路径只取当前包的祖先，排除 NODE_PATH 和全局补齐。
    const paths: string[] = createRequire(join(dir, 'package.json')).resolve.paths('zod') ?? [];
    for (const dep of Object.keys(deps)) {
      const optional = pkg.optionalDependencies?.[dep] !== undefined ||
        (!pkg.dependencies?.[dep] && pkg.peerDependenciesMeta?.[dep]?.optional === true);
      const parent = paths.find(p => basename(p) === 'node_modules' &&
        (dir === dirname(p) || dir.startsWith(join(dirname(p), '/'))) && existsSync(join(p, dep)));
      if (!parent) {
        if (optional) continue;
        throw new Error(dep);
      }
      const child = realpathSync(join(parent, dep));
      if (!visit(child, dep)) return false;
    }
    return true;
  };
  return visit(root, '@deepseek-ai/dsh');
}

/** 每次派发按子进程环境重新核验，直接运行已核验的绝对入口，不再由 shell / PATH 二次选择。 */
export function dshLaunch(args: readonly string[], env: Record<string, string | undefined>) {
  const host = dshVersionInfo(env.PATH ?? env.Path ?? '', env.PATHEXT ?? env.PathExt);
  if (!host?.supported) throw new Error(dshUpgrade(host?.version ?? null));
  const clean = { ...env };
  for (const key of Object.keys(clean)) {
    if (/^(NODE_OPTIONS|NODE_PATH)$/i.test(key)) delete clean[key];
  }
  return { file: process.execPath, args: [join(host.root, 'lib', 'bin.js'), ...args], env: clean };
}

export function dshVersionInfo(pathEnv?: string, pathExt?: string): DshVersionInfo | null {
  const root = findDshPackageRoot(pathEnv, pathExt);
  if (root === null) return null;
  try {
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-(?:rc|alpha|beta)\.(?:0|[1-9]\d*))?$/.test(version)) return null;
    return { root, version, supported: verifiedDsh.test(version) && verifiedDependencies(root, version) };
  } catch {
    return null;
  }
}

/** dsh 环境矛盾清单（ADR-025 决策 4：红灯项）——run 前轻检与 doctor 共用。
 *  「配置在他处」= 迁移痕迹（settings.yaml.imported）或其他 profile patch 有 llm-pi-ai，
 *  而 orchestra-node patch 没有——dsh ≥0.2 配置 per-profile，Lura 读不到即如实报。 */
export type DshEnvIssue =
  | { kind: 'version-unsupported'; version: string }
  | { kind: 'legacy-settings'; file: string }
  | { kind: 'config-elsewhere'; found: string[]; profilePatch: string };

/** 矛盾检测（纯读）。legacy-settings = `~/.dsh/settings.yaml` 在场（0.1.x 世界残留，dsh ≥0.2
 *  不再消费）；version-unsupported = 宿主检查未通过（Lura 不支持，ADR-025 决策 1） */
export function dshEnvIssues(
  paths: { profilePatch?: string; dshHomeDir?: string; pathEnv?: string } = {},
  ver = dshVersionInfo(paths.pathEnv),
): DshEnvIssue[] {
  const issues: DshEnvIssue[] = [];
  if (ver !== null && !ver.supported) issues.push({ kind: 'version-unsupported', version: ver.version });
  const home = paths.dshHomeDir ?? dshHome();
  const legacy = join(home, 'settings.yaml');
  if (existsSync(legacy)) issues.push({ kind: 'legacy-settings', file: legacy });
  const patchFile = paths.profilePatch ?? profilePatchPath();
  const hasPiAi = readProfilePatch(patchFile).some((e) => e.id === 'llm-pi-ai');
  if (!hasPiAi) {
    const found: string[] = [];
    const imported = `${legacy}.imported`;
    if (existsSync(imported)) found.push(imported);
    try {
      const profilesDir = join(home, 'profiles');
      if (existsSync(profilesDir)) {
        for (const name of readdirSync(profilesDir)) {
          if (name === ORCHESTRA_PROFILE) continue;
          const other = join(profilesDir, name, 'cordis.patch.yml');
          if (existsSync(other) && readProfilePatch(other).some((e) => e.id === 'llm-pi-ai')) {
            found.push(other);
          }
        }
      }
    } catch {
      // profiles 目录不可读：其他 profile 的检测跳过（imported 痕迹已独立覆盖升级机场景）
    }
    if (found.length > 0) issues.push({ kind: 'config-elsewhere', found, profilePatch: patchFile });
  }
  return issues;
}

/** 矛盾红灯文案（CLI stderr / web 400 / doctor 共用单一出口） */
export function describeDshEnvIssues(issues: readonly DshEnvIssue[]): string {
  const lines: string[] = [];
  for (const it of issues) {
    if (it.kind === 'version-unsupported') {
      lines.push(dshUpgrade(it.version));
    } else if (it.kind === 'legacy-settings') {
      lines.push(
        `检测到 dsh 0.1.x 时代的 ${it.file}：dsh ≥0.2 不再读取该文件（首次启动会单向迁移走）。Lura 的模型配置在 ${profilePatchPath()}`,
      );
    } else {
      lines.push(
        `检测到 llm-pi-ai 配置在别处（${it.found.join('、')}），而 ${it.profilePatch} 没有 llm-pi-ai 段——跑 'presets install' 或 'doctor --fix' 自动同步（ADR-025 修订：配置镜像自动维护）`,
      );
    }
  }
  return lines.join('\n');
}

/** 配置同步结果（ADR-025 修订决策 7）——presets install 输出与 doctor --fix 报告共用 */
export interface ProviderSyncResult {
  /** 源 profile patch 路径（有 llm-pi-ai 或 agent-default-model 可采的） */
  sources: string[];
  /** 合入/更新的 provider 名（源值覆盖既有同名）；空 = 无变化 */
  updatedProviders: string[];
  /** agent-default-model 补缺值（orchestra-node patch 已有时为 null——只补缺不覆盖） */
  filledDefaultModel: { provider: string; model: string; reasoningEffort?: string } | null;
}

/**
 * 配置同步（ADR-025 修订决策 7）：llm-pi-ai 的用户事实源 = 其他 profile patch（web 为主阵地，
 * 字母序扫描、web 最后处理最高优先），Lura 维护 orchestra-node patch 内的镜像。
 * 合并语义：providers 字典合并、源覆盖同名、Lura 特有 provider 保留（源删不跟删）；
 * agent-default-model 只补缺（已有 = 用户为 Lura 特意选过档，尊重）；无源不动。
 * 写侧动作只发生在 install / doctor --fix 显式命令，run 前置检查保持纯读。
 */
export function syncProviderConfigFromProfiles(
  patchFile: string,
  opts: { dshHomeDir?: string } = {},
): ProviderSyncResult {
  const home = opts.dshHomeDir ?? dshHome();
  const result: ProviderSyncResult = { sources: [], updatedProviders: [], filledDefaultModel: null };

  const names: string[] = [];
  try {
    const profilesDir = join(home, 'profiles');
    if (existsSync(profilesDir)) {
      for (const name of readdirSync(profilesDir)) {
        if (name === ORCHESTRA_PROFILE) continue;
        names.push(name);
      }
    }
  } catch {
    return result; // profiles 目录不可读：无源可同步，诚实空手而归
  }
  names.sort();
  const webIdx = names.indexOf('web');
  if (webIdx >= 0) names.push(...names.splice(webIdx, 1)); // web 最后处理（同名覆盖最高优先）

  const mergedProviders: Record<string, unknown> = {};
  let mergedDefault: { provider: string; model: string; reasoningEffort?: string } | null = null;
  for (const name of names) {
    const file = join(home, 'profiles', name, 'cordis.patch.yml');
    if (!existsSync(file)) continue;
    const entries = readProfilePatch(file);
    const piAi = entries.find((e) => e.id === 'llm-pi-ai')?.config?.['providers'];
    const adm = agentDefaultModelEntry(entries);
    if (piAi === undefined && adm === null) continue;
    result.sources.push(file);
    if (typeof piAi === 'object' && piAi !== null && !Array.isArray(piAi)) {
      Object.assign(mergedProviders, piAi as Record<string, unknown>);
    }
    if (adm !== null) mergedDefault = adm;
  }
  if (result.sources.length === 0) return result;

  const entries = readProfilePatch(patchFile);
  const merged: ProfilePatchEntry[] = [...entries];
  let changed = false;

  const existing = merged.find((e) => e.id === 'llm-pi-ai');
  if (Object.keys(mergedProviders).length > 0) {
    const current = (existing?.config?.['providers'] ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...current, ...mergedProviders };
    for (const [k, v] of Object.entries(mergedProviders)) {
      if (JSON.stringify(current[k]) !== JSON.stringify(v)) result.updatedProviders.push(k);
    }
    if (result.updatedProviders.length > 0 || existing === undefined) {
      changed = true;
      const config = { ...(existing?.config ?? {}), providers: next };
      const entry: ProfilePatchEntry = { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config };
      const idx = merged.findIndex((e) => e.id === 'llm-pi-ai');
      if (idx >= 0) merged[idx] = entry;
      else merged.push(entry);
    }
  }

  if (mergedDefault !== null && !merged.some((e) => e.id === 'agent-default-model')) {
    changed = true;
    result.filledDefaultModel = mergedDefault;
    merged.push({
      id: 'agent-default-model',
      name: '@deepseek-ai/dsh-agent-default-model',
      config: { ...mergedDefault },
    });
  }

  if (changed) writeFileSync(patchFile, stringifyYaml(merged));
  return result;
}
