import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { defaultHome } from '../repo/project.ts';
import { parseNodeSpec, type NodeSpec } from './schema.ts';

/**
 * preset 注册表（roadmap T1.3）：扫描安装目录下每个 preset 子目录的 node-spec.yml，建立 preset-id → Node Spec 契约。
 * 安装位置 = <home>/presets（T3.2 落定：headless 不组装 dsh 的 preset roster，
 * 模板与 sidecar 全部落在 orchestra 自有命名空间，不再进 ~/.dsh/.agent-presets）。
 */

/** 节点模板安装位置；每目录一 id 一版本，node.patch.yml 与 node-spec.yml 同目录 */
export function defaultPresetsDir(): string {
  return join(defaultHome(), 'presets');
}

export interface Registry {
  dir: string;
  specs: ReadonlyMap<string, NodeSpec>;
}

export function loadRegistry(dir: string = defaultPresetsDir()): Registry {
  const specs = new Map<string, NodeSpec>();
  if (!existsSync(dir)) return { dir, specs };
  for (const name of readdirSync(dir)) {
    const presetDir = join(dir, name);
    if (!statSync(presetDir).isDirectory()) continue;
    // 目录内其他 sidecar（agent.cordis.yml / preset.yml 等）容忍：注册表只读 node-spec.yml
    const sidecar = join(presetDir, 'node-spec.yml');
    if (!existsSync(sidecar)) {
      throw new Error(`preset '${name}': missing node-spec.yml in ${presetDir}`);
    }
    const spec = parseNodeSpec(readFileSync(sidecar, 'utf8'), sidecar);
    if (spec.id !== name) {
      throw new Error(`preset '${name}': node-spec id '${spec.id}' must equal directory name (${sidecar})`);
    }
    specs.set(spec.id, spec);
  }
  return { dir, specs };
}
