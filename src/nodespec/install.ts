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
  return { home, presetsDir, installed };
}
