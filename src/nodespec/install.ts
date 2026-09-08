import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { packageRoot } from '../pkgroot.ts';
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

/** 模型清单（ADR-016 修订：撤销档位制，直选具体型号）——dsh llm-deepseek 官方目录
 *  （packages/llm/llm-deepseek DEFAULT_MODELS：v4-flash/v4-pro）+ vision 实验档。
 *  node-spec `model:`（节点默认型号）与 run 覆盖（--node-model）的封闭值域。 */
export const MODEL_CATALOG: readonly string[] = [
  'deepseek-v4-flash',
  'deepseek-v4-pro',
  'deepseek-v4-flash-vision-exp',
];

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

/** spawn 期模型覆盖文件生成（ADR-016 修订）：把全局缺省档（<home>/dsh/settings.yaml）拷贝改写为
 *  实例 settings 文档 + patch，写入 dir（实例 .node-agent/，随 worktree GC 自清），返回 patch 路径。
 *  ov.model/ov.effort 缺席 = 保留全局基线值；全局档不可读回退冒烟缺省（诚实降级，dsh 侧仍可换文档）。 */
export function writeNodeModelOverride(
  dir: string,
  home: string,
  ov: { model?: string; effort?: string },
): string {
  let base: { provider: string; model: string; reasoningEffort?: string };
  try {
    base = parseAgentDefaultModel(readFileSync(modelSettingsPath(home), 'utf8'))
      ?? { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model };
  } catch {
    base = { provider: SMOKE_MODEL.provider, model: SMOKE_MODEL.model };
  }
  const settingsFile = join(dir, 'model-settings.yaml');
  writeFileSync(
    settingsFile,
    renderAgentDefaultModel({
      provider: base.provider,
      model: ov.model ?? base.model,
      reasoningEffort: ov.effort ?? base.reasoningEffort,
    }),
  );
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
  // 模板先自检：仓库模板必须自身可加载，防止装出坏注册表；声明的默认型号须在清单内
  const srcRegistry = loadRegistry(src);
  for (const spec of srcRegistry.specs.values()) {
    if (spec.model !== undefined && !MODEL_CATALOG.includes(spec.model)) {
      throw new Error(
        `presets install: node-spec 声明的默认型号 '${spec.model}' 不在模型清单（已知：${MODEL_CATALOG.join(', ')}）`,
      );
    }
  }

  const presetsDir = join(home, 'presets');
  mkdirSync(presetsDir, { recursive: true });
  const installed: string[] = [];
  for (const name of readdirSync(src)) {
    const from = join(src, name);
    const to = join(presetsDir, name);
    rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { recursive: true });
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
