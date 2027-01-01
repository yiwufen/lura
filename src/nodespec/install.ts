import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import {
  agentDefaultModelEntry,
  profilePatchPath,
  readProfilePatch,
  resolveModelComposite,
  splitComposite,
  readModelCatalog,
  syncProviderConfigFromProfiles,
  type ModelCatalog,
  type ProfilePatchEntry,
  type ProviderSyncResult,
} from './dshmodels.ts';
import { defaultHome } from '../repo/project.ts';
import { classifyOfficialCopy, installedFromVersion, writeManifest } from './manifest.ts';
import { repoPresetsDir, scanPresets } from './registry.ts';

/**
 * 节点模板安装（roadmap T3.3；ADR-036 分层）：官方 preset 随包直接读取、不复制进 <home>/presets/；
 * 用户目录只承载定制与自定义 preset。presets install 默认只做环境装配（不改用户副本、不复制随包模板）；
 * --reset-official = 显式对齐官方同名副本，--presets <src> = 把源自带的 preset 装进用户目录。
 * 模板目录同时容纳 node-spec.yml（契约侧车）与 node.patch.yml（dsh 组装叠加）——
 * T3.1 实测 headless 不组装 agent-presets roster，节点人格经 --patch 送达。
 * 模型档（ADR-025）：不再物化 <home>/dsh/ 资产——全局档 = orchestra-node profile patch
 * 的 agent-default-model entry（dsh ≥0.2 公开机制），节点覆盖在 spawn 期生成单 entry patch。
 */

export { repoPresetsDir } from './registry.ts';

/** 让位的副本存放处（注册表扫描跳过点开头目录；唯一目标避免覆盖旧备份，可拷回恢复） */
export const RETIRED_DIR = '.retired';

/** 冒烟档模型（roadmap D-5）：profile patch 无 agent-default-model 时的读面回落（显示/拦截基线） */
export const SMOKE_MODEL = { provider: 'deepseek-official', model: 'deepseek-flash' } as const;

/** 思考深度（dsh reasoningEffort 词汇；缺省 high 由 dsh 侧解析） */
export const REASONING_EFFORTS: readonly string[] = ['off', 'high', 'max'];

/** agent-default-model 单 entry patch 渲染（ADR-025 决策 3：spawn 期换档 = 组合不集成——
 *  patch 层自动继承 profile 用户配置，无整文档替换，透传约束结构性消失） */
export function renderAgentDefaultModelPatch(cfg: {
  provider: string;
  model: string;
  reasoningEffort?: string;
}): string {
  return (
    `- id: agent-default-model\n` +
    `  name: '@deepseek-ai/dsh-agent-default-model'\n` +
    `  config:\n` +
    `    provider: ${cfg.provider}\n` +
    `    model: ${cfg.model}\n` +
    (cfg.reasoningEffort !== undefined ? `    reasoningEffort: ${cfg.reasoningEffort}\n` : '')
  );
}

/** 全局缺省档（orchestra-node profile patch 的 agent-default-model entry；坏形/缺席回落冒烟档）。
 *  发起期能力拦截（ADR-016 修订四）与 spawn 期覆盖生成共用同一基线 */
export function agentBaseModel(paths: { profilePatch?: string } = {}): { provider: string; model: string; reasoningEffort?: string } {
  const adm = agentDefaultModelEntry(readProfilePatch(paths.profilePatch ?? profilePatchPath()));
  return adm ?? { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model };
}

/** spawn 环境装配 patch 的凭据插件启用行（ADR-025 决策 3 凭据面核实结论）：dsh 0.2 的
 *  headless 组合默认禁用 dsh-credentials-local——凭据文件在 $DSH_HOME 原位但无插件读它，
 *  apiKeyEnv 引用的键在环境缺席即 MISSING_CREDENTIAL（web profile 启用故 web 可用）。
 *  Lura spawn 恒注入此行翻回启用，黑盒/增强两路同源。 */
const CREDENTIALS_ENABLE_ENTRY =
  `- id: credentials\n  name: '@deepseek-ai/dsh-credentials-local'\n  disabled: false\n`;

/** 黑盒回退（--profile headless）的 providers 路由段：headless profile patch 无用户模型配置，
 *  第三方 provider 路由不存在即 NO_ADAPTER——orchestra-node patch 的 llm-pi-ai entry 原样
 *  随环境 patch 注入（增强模式下与 profile patch 同值重复，无害）。 */
function providersEntryLines(paths: { profilePatch?: string }): string {
  const entry = readProfilePatch(paths.profilePatch ?? profilePatchPath()).find((e) => e.id === 'llm-pi-ai');
  if (entry === undefined) return '';
  return stringifyYaml([entry]);
}

/** spawn 期环境装配 patch 生成（ADR-025）：agent-default-model 单 entry（provider/model/深度）
 *  + credentials 插件启用，写入 dir（实例 .node-agent/，随 worktree GC 自清），返回 patch 路径。
 *  ov.model 缺席 = 保留全局基线型号/provider。裸型号 id（node-spec `model:`，ADR-016 修订四）
 *  经目录解析 provider；目录外回落基线 provider + 裸 id（fail-loud：dsh 请求期诚实报错）。 */
export function writeNodeModelOverride(
  dir: string,
  ov: { model?: string; effort?: string },
  catalog: ModelCatalog = readModelCatalog(),
  paths: { profilePatch?: string } = {},
): string {
  const base = agentBaseModel(paths);
  let provider: string;
  let model: string;
  if (ov.model === undefined) {
    provider = base.provider;
    model = base.model;
  } else {
    const composite = resolveModelComposite(ov.model, catalog, base.provider);
    [provider, model] = splitComposite(composite)!;
  }
  const patchFile = join(dir, 'model.patch.yaml');
  writeFileSync(
    patchFile,
    renderAgentDefaultModelPatch({
      provider,
      model,
      reasoningEffort: ov.effort ?? base.reasoningEffort,
    }) + CREDENTIALS_ENABLE_ENTRY + providersEntryLines(paths),
  );
  return patchFile;
}

/** 节点组装叠加文件：与 node-spec.yml 同目录（preset 来源目录即安装单元） */
export function nodePatchPath(presetDir: string): string {
  return join(presetDir, 'node.patch.yml');
}

export function missingNodePatch(presetDir: string): string | undefined {
  const patch = nodePatchPath(presetDir);
  return existsSync(patch) ? undefined : patch;
}

export interface InstallResult {
  home: string;
  /** 用户层目录 <home>/presets */
  presetsDir: string;
  /** 随包官方 preset（直接从包里读取，不复制） */
  bundled: string[];
  /** 本次从 --presets <src> 装进用户层的 id；默认源 = 空 */
  installed: string[];
  /** 仅 --reset-official：与随包整树完全相同的托管副本已删除，内容可由包复现 */
  cleaned: string[];
  /** 移入 .retired 的副本 id：--reset-official 的非完全一致官方副本，或 --presets 替换掉的旧副本 */
  retired: string[];
  /** 本次备份的 id → 实际唯一目录（.retired/<id>、.retired/<id>-1…）；可据此原样恢复 */
  retiredTo: Record<string, string>;
  /** 旧 <home>/dsh/settings.yaml 迁移进 profile patch 时记录（提示用户）；未迁移 = null */
  migratedFrom: string | null;
  /** 配置同步结果（ADR-025 修订决策 7：web → orchestra-node 镜像） */
  sync: ProviderSyncResult;
}

/** 旧形态资产单次迁移（ADR-025 前的 <home>/dsh/settings.yaml = Lura 自有全局档）：
 *  agent-default-model / llm-pi-ai 段合入 orchestra-node profile patch（patch 已有同 id
 *  entry 不覆盖——用户 patch 优先），旧文件改名 .migrated 留档。 */
function migrateLegacyModelSettings(home: string, patchFile: string): string | null {
  const legacy = join(home, 'dsh', 'settings.yaml');
  let doc: Record<string, unknown>;
  try {
    doc = parseYaml(readFileSync(legacy, 'utf8')) as Record<string, unknown>;
  } catch {
    return null; // 缺席/坏形：无可迁移
  }
  if (typeof doc !== 'object' || doc === null) return null;
  const entries = readProfilePatch(patchFile);
  const merged: ProfilePatchEntry[] = [...entries];
  let changed = false;
  for (const id of ['agent-default-model', 'llm-pi-ai'] as const) {
    const section = doc[id];
    if (section === undefined || merged.some((e) => e.id === id)) continue;
    merged.push({
      id,
      ...(id === 'agent-default-model'
        ? { name: '@deepseek-ai/dsh-agent-default-model' }
        : { name: '@deepseek-ai/dsh-llm-pi-ai' }),
      config: section as Record<string, unknown>,
    });
    changed = true;
  }
  if (changed) writeFileSync(patchFile, stringifyYaml(merged));
  renameSync(legacy, `${legacy}.migrated`);
  return legacy;
}

function existsEntry(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** 让位到 .retired 下的下一个空位：已有 <id> 时依次用 <id>-1、<id>-2…，绝不覆盖旧备份 */
function retire(presetsDir: string, id: string): string {
  const dir = join(presetsDir, RETIRED_DIR);
  mkdirSync(dir, { recursive: true });
  let dest = join(dir, id);
  for (let n = 1; existsEntry(dest); n++) dest = join(dir, `${id}-${n}`);
  renameSync(join(presetsDir, id), dest);
  return dest;
}

/**
 * 环境装配 + 显式用户层变更（ADR-036 决策 3）。presetsDir = 安装源（--presets <src>）：把 src 的
 * 每个 preset 装进用户目录（同 id 旧副本唯一备份、清单标 custom、不动其他 id）；resetOfficial =
 * 显式把官方同名副本对齐到随包（整树完全相同的托管副本删除，其余唯一备份）；两者都没有时只装配
 * 环境，不改写、不移动用户目录里的任何副本。随后迁移旧 settings、同步 provider 配置——这两件与
 * profile 装配（cli.ts）一样只在显式命令里发生，读路径不写。
 */
export function installPresets(opts: {
  home?: string;
  presetsDir?: string;
  resetOfficial?: boolean;
  skipDsh?: boolean;
  profilePatch?: string;
  dshHomeDir?: string;
} = {}): InstallResult {
  if (opts.presetsDir !== undefined && opts.resetOfficial === true) {
    throw new Error('--reset-official 不能与 --presets 同时使用');
  }
  const home = opts.home ?? defaultHome();
  const bundledDir = repoPresetsDir();
  const presetsDir = join(home, 'presets');
  // 随包与安装源先自检：必须自身可加载，防止装出坏注册表（节点默认型号不校验目录——
  // 目录是 dsh 环境聚合事实且具建议性，vision-exp 等可调用型号可不在目录内）
  const bundled = scanPresets(bundledDir);
  mkdirSync(presetsDir, { recursive: true });
  const installed: string[] = [];
  const cleaned: string[] = [];
  const retired: string[] = [];
  const retiredTo: Record<string, string> = {};
  if (opts.presetsDir !== undefined) {
    for (const id of scanPresets(opts.presetsDir).keys()) {
      const to = join(presetsDir, id);
      if (existsEntry(to)) {
        retiredTo[id] = retire(presetsDir, id);
        retired.push(id);
      }
      cpSync(join(opts.presetsDir, id), to, { recursive: true });
      writeManifest(to, installedFromVersion(), 'custom');
      installed.push(id);
    }
  } else if (opts.resetOfficial === true) {
    for (const name of readdirSync(presetsDir)) {
      if (name.startsWith('.') || !bundled.has(name)) continue;
      const to = join(presetsDir, name);
      if (!statSync(to).isDirectory()) continue;
      const c = classifyOfficialCopy(to, join(bundledDir, name));
      if (c.disposition === 'managed' && c.identical) {
        rmSync(to, { recursive: true, force: true });
        cleaned.push(name);
      } else {
        retiredTo[name] = retire(presetsDir, name);
        retired.push(name);
      }
    }
  }

  const patchFile = opts.profilePatch ?? profilePatchPath();
  let migratedFrom: string | null = null;
  let sync: ProviderSyncResult = { sources: [], updatedProviders: [], filledDefaultModel: null };
  if (!opts.skipDsh) {
    mkdirSync(dirname(patchFile), { recursive: true });
    migratedFrom = migrateLegacyModelSettings(home, patchFile);
    sync = syncProviderConfigFromProfiles(patchFile, { dshHomeDir: opts.dshHomeDir });
  }
  return {
    home,
    presetsDir,
    bundled: [...bundled.keys()].sort(),
    installed: installed.sort(),
    cleaned: cleaned.sort(),
    retired: retired.sort(),
    retiredTo,
    migratedFrom,
    sync,
  };
}
