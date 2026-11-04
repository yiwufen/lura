import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { packageRoot } from '../pkgroot.ts';
import { writeManifest } from './manifest.ts';
import { renderOverrideSettingsDoc, resolveModelComposite, splitComposite, userDshSettingsFile, readModelCatalog, type ModelCatalog } from './dshmodels.ts';
import { defaultHome } from '../repo/project.ts';
import { loadRegistry } from './registry.ts';

/**
 * 节点模板安装（roadmap T3.3）：把随包模板目录复制进 <home>/presets/<id>/，
 * 并写 dsh 运行资产（模型档 settings + patch）。
 * 模板目录同时容纳 node-spec.yml（契约侧车）与 node.patch.yml（dsh 组装叠加）——
 * T3.1 实测 headless 不组装 agent-presets roster，节点人格经 --patch 送达，
 * 故模板不再进 dsh 的 ~/.dsh/.agent-presets（roadmap T3.2 预设的回退方向）。
 */

/** 仓库随包模板目录（presets/） */
export function repoPresetsDir(): string {
  return join(packageRoot(), 'presets');
}

/** 冒烟档模型（roadmap D-5）：凭据沿用 ~/.dsh 原位，仅覆盖默认模型选择 */
export const SMOKE_MODEL = { provider: 'deepseek-official', model: 'deepseek-v4-flash' } as const;

/** 思考深度（dsh llm-deepseek reasoningEffort 词汇；缺省 high 由 dsh 侧解析） */
export const REASONING_EFFORTS: readonly string[] = ['off', 'high', 'max'];

/** agent-default-model 文档渲染（install 与 spawn 期模型覆盖生成共用一份模板） */
export function renderAgentDefaultModel(cfg: {
  provider: string;
  model: string;
  reasoningEffort?: string;
}): string {
  return (
    `agent-default-model:\n  provider: ${cfg.provider}\n  model: ${cfg.model}\n` +
    (cfg.reasoningEffort !== undefined ? `  reasoningEffort: ${cfg.reasoningEffort}\n` : '')
  );
}

/** agent-default-model 文档解析（坏 YAML/缺字段一律 null，交给上层诚实降级） */
export function parseAgentDefaultModel(text: string): { provider: string; model: string; reasoningEffort?: string } | null {
  try {
    const doc = parseYaml(text) as unknown;
    if (typeof doc !== 'object' || doc === null) return null;
    const adm = (doc as Record<string, unknown>)['agent-default-model'];
    if (typeof adm !== 'object' || adm === null) return null;
    const { provider, model, reasoningEffort } = adm as Record<string, unknown>;
    if (typeof provider !== 'string' || provider.length === 0 || typeof model !== 'string' || model.length === 0) {
      return null;
    }
    return {
      provider,
      model,
      ...(typeof reasoningEffort === 'string' && reasoningEffort.length > 0 ? { reasoningEffort } : {}),
    };
  } catch {
    return null;
  }
}

/** <home>/dsh/：orchestra 拥有的 dsh 运行资产（settings + 模型 patch） */
export function dshAssetsDir(home: string): string {
  return join(home, 'dsh');
}

export function modelSettingsPath(home: string): string {
  return join(dshAssetsDir(home), 'settings.yaml');
}

export function modelPatchPath(home: string): string {
  return join(dshAssetsDir(home), 'model.patch.yml');
}

/** 全局缺省档（<home>/dsh/settings.yaml 的 agent-default-model；坏形/缺席回落冒烟档）。
 *  发起期能力拦截（ADR-016 修订四）与 spawn 期覆盖生成共用同一基线 */
export function agentBaseModel(home: string): { provider: string; model: string; reasoningEffort?: string } {
  try {
    return parseAgentDefaultModel(readFileSync(modelSettingsPath(home), 'utf8'))
      ?? { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model };
  } catch {
    return { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model };
  }
}

/** spawn 期模型覆盖文件生成（ADR-016 修订二）：实例 settings 文档 = 用户 dsh settings 全量透传
 *  （llm-pi-ai 等插件段必须随文档——settings 换档是整文档替换，缺段 = provider 未注册）+
 *  agent-default-model 按 <provider>/<型号> 复合改写；写入 dir（实例 .node-agent/，随
 *  worktree GC 自清），返回 patch 路径。ov.model 缺席 = 保留全局基线型号/provider。
 *  裸型号 id（node-spec `model:`，ADR-016 修订四修复）经目录解析 provider——此前裸 id 被
 *  静默丢弃（节点实际跑全局缺省档）；目录外回落基线 provider + 裸 id（fail-loud）。 */
export function writeNodeModelOverride(
  dir: string,
  home: string,
  ov: { model?: string; effort?: string },
  catalog: ModelCatalog = readModelCatalog(),
): string {
  const base = agentBaseModel(home);
  let provider: string;
  let model: string;
  if (ov.model === undefined) {
    provider = base.provider;
    model = base.model;
  } else {
    const composite = resolveModelComposite(ov.model, catalog, base.provider);
    [provider, model] = splitComposite(composite)!;
  }
  const doc = renderOverrideSettingsDoc(
    {
      provider,
      model,
      reasoningEffort: ov.effort ?? base.reasoningEffort,
    },
    userDshSettingsFile(),
  );
  const settingsFile = join(dir, 'model-settings.yaml');
  writeFileSync(settingsFile, doc);
  const patchFile = join(dir, 'model.patch.yaml');
  writeFileSync(patchFile, `- id: settings\n  config:\n    path: ${settingsFile}\n`);
  return patchFile;
}

/** 节点组装叠加文件：与 node-spec.yml 同目录（模板目录即安装单元） */
export function nodePatchPath(presetsDir: string, presetId: string): string {
  return join(presetsDir, presetId, 'node.patch.yml');
}

export interface InstallResult {
  home: string;
  presetsDir: string;
  installed: string[];
}

export function installPresets(opts: { home?: string; presetsDir?: string } = {}): InstallResult {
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

  mkdirSync(dshAssetsDir(home), { recursive: true });
  writeFileSync(
    modelSettingsPath(home),
    renderAgentDefaultModel({ provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model }),
  );
  writeFileSync(
    modelPatchPath(home),
    `# dsh-orchestra 运行资产：把 settings 文档指向 orchestra 自有副本（凭据仍在 ~/.dsh 原位）\n` +
      `- id: settings\n  config:\n    path: ${modelSettingsPath(home)}\n`,
  );
  // 模型档位/变体层已废弃（ADR-016 修订）：运行期覆盖在 spawn 时生成实例 settings 文档 + patch
  return { home, presetsDir, installed };
}
