import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { packageRoot } from '../pkgroot.ts';
import { writeManifest } from './manifest.ts';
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
import { loadRegistry } from './registry.ts';

/**
 * 节点模板安装（roadmap T3.3）：把随包模板目录复制进 <home>/presets/<id>/。
 * 模板目录同时容纳 node-spec.yml（契约侧车）与 node.patch.yml（dsh 组装叠加）——
 * T3.1 实测 headless 不组装 agent-presets roster，节点人格经 --patch 送达。
 * 模型档（ADR-025）：不再物化 <home>/dsh/ 资产——全局档 = orchestra-node profile patch
 * 的 agent-default-model entry（dsh ≥0.2 公开机制），节点覆盖在 spawn 期生成单 entry patch。
 */

/** 仓库随包模板目录（presets/） */
export function repoPresetsDir(): string {
  return join(packageRoot(), 'presets');
}

/** 冒烟档模型（roadmap D-5）：profile patch 无 agent-default-model 时的读面回落（显示/拦截基线） */
export const SMOKE_MODEL = { provider: 'deepseek-official', model: 'deepseek-v4-flash' } as const;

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
 *  orchestra spawn 恒注入此行翻回启用，黑盒/增强两路同源。 */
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

/** 节点组装叠加文件：与 node-spec.yml 同目录（模板目录即安装单元） */
export function nodePatchPath(presetsDir: string, presetId: string): string {
  return join(presetsDir, presetId, 'node.patch.yml');
}

export function missingNodePatch(dir: string, id: string): string | undefined {
  const patch = nodePatchPath(dir, id);
  return existsSync(patch) ? undefined : patch;
}

export interface InstallResult {
  home: string;
  presetsDir: string;
  installed: string[];
  /** 旧 <home>/dsh/settings.yaml 迁移进 profile patch 时记录（提示用户）；未迁移 = null */
  migratedFrom: string | null;
  /** 配置同步结果（ADR-025 修订决策 7：web → orchestra-node 镜像） */
  sync: ProviderSyncResult;
}

/** 旧形态资产单次迁移（ADR-025 前的 <home>/dsh/settings.yaml = orchestra 自有全局档）：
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

export function installPresets(opts: { home?: string; presetsDir?: string; profilePatch?: string; dshHomeDir?: string } = {}): InstallResult {
  const home = opts.home ?? defaultHome();
  const src = opts.presetsDir ?? repoPresetsDir();
  // 模板先自检：仓库模板必须自身可加载，防止装出坏注册表（节点默认型号不校验目录——
  // 目录是 dsh 环境聚合事实且具建议性，vision-exp 等可调用型号可不在目录内）
  loadRegistry(src);

  const presetsDir = join(home, 'presets');
  mkdirSync(presetsDir, { recursive: true });
  const installed: string[] = [];
  for (const name of readdirSync(src)) {
    const from = join(src, name);
    const to = join(presetsDir, name);
    rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { recursive: true });
    writeManifest(to); // ADR-023：安装清单——preset@版本标签之外的内容基线
    installed.push(name);
  }

  const patchFile = opts.profilePatch ?? profilePatchPath();
  mkdirSync(dirname(patchFile), { recursive: true });
  const migratedFrom = migrateLegacyModelSettings(home, patchFile);
  const sync = syncProviderConfigFromProfiles(patchFile, { dshHomeDir: opts.dshHomeDir });
  return { home, presetsDir, installed, migratedFrom, sync };
}
