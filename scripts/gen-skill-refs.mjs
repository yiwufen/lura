#!/usr/bin/env node
/**
 * skill references 生成器（M29 T29.3）：从 docs/usage.md 抽取对应节生成
 * plugins/dsh-orchestra/skills/dsh-orchestra/references/ 三件——usage.md 是命令面唯一
 * 真理，生成件防手改双源漂移。改 usage.md 后运行 `npm run skill:refs` 重新生成；
 * `npm run skill:refs:check` 校验磁盘与生成内容零漂移（exit 1 = 提交前忘了生成）。
 * check 在本脚本内对比（M35 修复：原 npm script 的 git diff 路径 skills/ 未随 M30
 * 迁移更新，恒空过——输出路径只有本脚本一处事实源，check 不再另立路径）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// 行尾归一：autocrlf 检出（Windows）读进来是 CRLF，而生成件与索引里的 blob 都是 LF——不归一会在 CRLF 检出上假漂移
const usage = readFileSync(join(root, 'docs', 'usage.md'), 'utf8').replace(/\r\n/g, '\n');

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

const generated = {
  'commands.md': note('命令参考') + section('## 命令参考', '## 退出码') + '\n',
  'errors.md': note('故障排查') + section('## 故障排查', '## 评估流水线（仓库自带的独立评估器）') + '\n',
  'graphs.md': note('内置图 + 内置 preset 一览') + section('## 内置图', '## 自建图指南') + '\n',
};

const outDir = join(root, 'plugins', 'dsh-orchestra', 'skills', 'dsh-orchestra', 'references');

if (process.argv.includes('--check')) {
  const drifted = Object.entries(generated).filter(([name, content]) => {
    try {
      return readFileSync(join(outDir, name), 'utf8').replace(/\r\n/g, '\n') !== content;
    } catch {
      return true; // 文件缺失 = 漂移
    }
  });
  if (drifted.length > 0) {
    console.error(`skill refs 漂移（usage.md 变更后未重新生成，跑 npm run skill:refs）：${drifted.map(([n]) => n).join(', ')}`);
    process.exit(1);
  }
  console.log('skill refs 零漂移（references 与 docs/usage.md 单源一致）');
} else {
  mkdirSync(outDir, { recursive: true });
  for (const [name, content] of Object.entries(generated)) {
    writeFileSync(join(outDir, name), content);
  }
  console.log('generated: plugins/dsh-orchestra/skills/dsh-orchestra/references/{commands,errors,graphs}.md');
}
