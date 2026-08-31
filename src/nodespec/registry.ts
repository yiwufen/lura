import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseNodeSpec, type NodeSpec } from './schema.ts';

/**
 * preset 注册表（roadmap T1.3）：扫描安装目录下每个 preset 子目录的 node-spec.yml，建立 preset-id → Node Spec 契约。
 * 侧车位置按「目录内约定」实现（roadmap M1 gate），R4 若在 M3 证伪则迁移 ~/.dsh-orchestra/nodespecs/。
 */

/** dsh 的 preset 安装位置（implementation §2.2）；每目录一 id 一版本 */
export function defaultPresetsDir(): string {
  return join(homedir(), '.dsh', '.agent-presets');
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
