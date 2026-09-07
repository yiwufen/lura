/**
 * preset.yml 人读元数据（name/description）：契约卡「做什么」人话行的数据源（design §18 契约读面）。
 * 注册表只读 node-spec.yml 的既定行为不动（registry.ts sidecar 容忍）；本读取独立且诚实降级——
 * preset.yml 缺失/不可解析/字段非字符串一律对应缺席，不猜不造。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

export interface PresetMeta {
  name?: string;
  description?: string;
}

export function readPresetMeta(presetsDir: string, id: string): PresetMeta {
  const file = join(presetsDir, id, 'preset.yml');
  if (!existsSync(file)) return {};
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  if (raw === null || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
  return {
    ...(str(obj.name) ? { name: obj.name } : {}),
    ...(str(obj.description) ? { description: obj.description } : {}),
  };
}
