#!/usr/bin/env node
/**
 * skill references 生成器（M29 T29.3）：从 docs/usage.md 抽取对应节生成
 * skills/dsh-orchestra/references/ 三件——usage.md 是命令面唯一真理，生成件防手改双源漂移。
 * 改 usage.md 后运行 `npm run skill:refs` 重新生成；`npm run skill:refs:check`
 * 重新生成并校验零漂移（exit 1 = 提交前忘了生成）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const usage = readFileSync(join(root, 'docs', 'usage.md'), 'utf8');

/** 起止标题切片（起含终不含）；标题缺失 = usage.md 结构变更，硬失败不静默 */
function section(fromHeading, toHeading) {
  const start = usage.indexOf(fromHeading);
  if (start < 0) throw new Error(`gen-skill-refs: usage.md 未找到起始标题「${fromHeading}」`);
  const end = usage.indexOf(toHeading, start);
  if (end < 0) throw new Error(`gen-skill-refs: usage.md 未找到结束标题「${toHeading}」`);
  return usage.slice(start, end).trimEnd();
}

const note = (title) =>
  `<!-- 生成自 docs/usage.md「${title}」节（scripts/gen-skill-refs.mjs）——不要手改；改 usage.md 后运行 npm run skill:refs -->\n\n`;

const outDir = join(root, 'plugins', 'dsh-orchestra', 'skills', 'dsh-orchestra', 'references');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'commands.md'), note('命令参考') + section('## 命令参考', '## 退出码') + '\n');
writeFileSync(join(outDir, 'errors.md'), note('故障排查') + section('## 故障排查', '## 高级：故障注入（--inject）') + '\n');
writeFileSync(join(outDir, 'graphs.md'), note('内置图 + 内置 preset 一览') + section('## 内置图', '## 自建图指南') + '\n');
console.log('generated: plugins/dsh-orchestra/skills/dsh-orchestra/references/{commands,errors,graphs}.md');
