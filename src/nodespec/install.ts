import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

/** 模型档变体表（design §13.1 v6 增补）：node-spec `model` 字段的取值 → provider/model。
 *  型号目录以 dsh llm-deepseek 官方目录为准（deepseek-v4-flash/pro 两正式型号）+ vision 实验档；
 *  install 全量物化所有变体档（ADR-016）——run 发起的节点级覆盖（--node-model）不依赖 preset 恰好声明过。 */
export const MODEL_VARIANTS: Readonly<Record<string, { provider: string; model: string }>> = {
  pro: { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
  vision: { provider: 'deepseek-official', model: 'deepseek-v4-flash-vision-exp' },
};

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

/** 变体档：settings-<variant>.yaml + model.patch.<variant>.yml（exec 组装第三层 patch） */
export function modelVariantSettingsPath(home: string, variant: string): string {
  return join(dshAssetsDir(home), `settings-${variant}.yaml`);
}

export function modelVariantPatchPath(home: string, variant: string): string {
  return join(dshAssetsDir(home), `model.patch.${variant}.yml`);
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
  // 模板先自检：仓库模板必须自身可加载，防止装出坏注册表
  loadRegistry(src);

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
    `agent-default-model:\n  provider: ${SMOKE_MODEL.provider}\n  model: ${SMOKE_MODEL.model}\n`,
  );
  writeFileSync(
    modelPatchPath(home),
    `# dsh-orchestra 运行资产：把 settings 文档指向 orchestra 自有副本（凭据仍在 ~/.dsh 原位）\n` +
      `- id: settings\n  config:\n    path: ${modelSettingsPath(home)}\n`,
  );
  // 模型变体档全量物化（ADR-016）：不再只写 preset 声明的变体——run 发起可对任意节点覆盖到任意档；
  // preset 声明未知变体（不在 MODEL_VARIANTS）仍 fail-fast
  for (const spec of loadRegistry(presetsDir).specs.values()) {
    if (spec.model !== undefined && MODEL_VARIANTS[spec.model] === undefined) {
      throw new Error(
        `presets install: node-spec 声明了未知模型变体 '${spec.model}'（已知：${Object.keys(MODEL_VARIANTS).join(', ')}）`,
      );
    }
  }
  for (const [variant, v] of Object.entries(MODEL_VARIANTS)) {
    writeFileSync(
      modelVariantSettingsPath(home, variant),
      `agent-default-model:\n  provider: ${v.provider}\n  model: ${v.model}\n`,
    );
    writeFileSync(
      modelVariantPatchPath(home, variant),
      `# 模型变体档（${variant}）：settings 换文档（组装基座行会被用户 settings 层遮蔽，只能换文档）\n` +
        `- id: settings\n  config:\n    path: ${modelVariantSettingsPath(home, variant)}\n`,
    );
  }
  return { home, presetsDir, installed };
}
