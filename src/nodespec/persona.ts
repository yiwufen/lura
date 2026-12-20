import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

/**
 * preset 的人格抽取（ADR-032）：dsh 运行时经 `--patch` 由宿主自行消费 node.patch.yml；
 * codex 运行时没有 cordis patch 消费者，把同一份事实（system-prompt.persona）映射为
 * developerInstructions。缺席/坏形 = 无人格，节点仍按 job 文本的完成标准工作。
 */
export function readPresetPersona(presetsDir: string, presetId: string): string | undefined {
  let raw: string;
  try {
    raw = readFileSync(join(presetsDir, presetId, 'node.patch.yml'), 'utf8');
  } catch {
    return undefined;
  }
  try {
    const doc = parseYaml(raw) as unknown;
    if (!Array.isArray(doc)) return undefined;
    for (const e of doc) {
      if (typeof e !== 'object' || e === null) continue;
      const rec = e as Record<string, unknown>;
      if (rec['id'] !== 'system-prompt') continue;
      const cfg = rec['config'];
      if (typeof cfg !== 'object' || cfg === null) continue;
      const persona = (cfg as Record<string, unknown>)['persona'];
      return typeof persona === 'string' && persona.trim().length > 0 ? persona : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
