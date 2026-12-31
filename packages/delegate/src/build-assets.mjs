// 资产组装脚本（提案 §4.3/4.4）：tsup 之后运行，从四宿主单源组装 skill 资产，
// 同时物化源包 assets/（dev/测试运行面）与纯产物目录 plugins/dsh-delegate/。
// 输出必须字节可重建：同输入同输出，git status 干净（CI 漂移校验依赖此性质）。
// 文本输入一律按 LF 读入：core.autocrlf=true 的检出是 CRLF，原样进产物就与 Linux 重建的字节不同
// （sourcemap 的 sourcesContent 同理，见 tsup.config.ts）。gen-skill-refs.mjs 同口径。
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(pkgRoot, '../..');
const skillDir = join(repoRoot, 'plugins/lura/skills/lura');
const productDir = join(repoRoot, 'plugins/dsh-delegate');
const preambleSrc = join(pkgRoot, 'assets-src/preamble-dsh.md');

const DESCRIPTION_MAX = 500;
const POSITIVE_ANCHOR = '显式委托';
const NEGATIVE_ANCHOR = '不要在普通编码请求';
const REFERENCE_FILES = ['commands.md', 'errors.md', 'graphs.md'];

const readText = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const skillRaw = readText(join(skillDir, 'SKILL.md'));
const { name, description } = extractFrontmatter(skillRaw);

// 单源防漂移硬断言（提案 §4.3）：上游改动破坏注册面即构建失败，不静默
if (name !== 'lura') fail(`frontmatter name = ${JSON.stringify(name)}，期望 lura`);
if (description.length > DESCRIPTION_MAX) {
  fail(`frontmatter description 折叠后 ${description.length} 字符 > ${DESCRIPTION_MAX}（目录渲染截断阈值）`);
}
if (!description.includes(POSITIVE_ANCHOR)) fail(`description 缺正向触发锚「${POSITIVE_ANCHOR}」`);
if (!description.includes(NEGATIVE_ANCHOR)) fail(`description 缺负向触发锚「${NEGATIVE_ANCHOR}」`);

const skillJson = `${JSON.stringify({ name, description }, null, 2)}\n`;
const skillMd = readText(preambleSrc) + skillRaw;

// 源包 assets/：apply 在源布局（src/ 上一级）与产物布局（dist/ 上一级）读同一相对位置
const srcAssets = join(pkgRoot, 'assets');
const productAssets = join(productDir, 'assets');
for (const dir of [srcAssets, productAssets]) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(join(dir, 'skill.json'), skillJson);
  writeFileSync(join(dir, 'skill.md'), skillMd);
  for (const file of REFERENCE_FILES) {
    writeFileSync(join(dir, 'references', file), readText(join(skillDir, 'references', file)));
  }
}

// 产物 dist/：tsup 产物原样拷贝（tsup.config 同目录确定性产物）
const productDist = join(productDir, 'dist');
rmSync(productDist, { recursive: true, force: true });
mkdirSync(productDist, { recursive: true });
for (const file of readdirSync(join(pkgRoot, 'dist')).sort()) {
  copyFileSync(join(pkgRoot, 'dist', file), join(productDist, file));
}

// 产物 manifest：纯产物零构建脚本——无 scripts、无 dependencies（安装即用）
const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'));
writeFileSync(
  join(productDir, 'package.json'),
  `${JSON.stringify(
    {
      name: pkg.name,
      version: pkg.version,
      description: pkg.description,
      license: pkg.license,
      type: pkg.type,
      main: pkg.main,
      types: pkg.types,
      files: pkg.files,
      engines: pkg.engines,
      dsh: pkg.dsh,
    },
    null,
    2,
  )}\n`,
);
writeFileSync(join(productDir, 'cordis.patch.yml'), readText(join(pkgRoot, 'cordis.patch.yml')));

function extractFrontmatter(raw) {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) fail('SKILL.md 缺 frontmatter');
  const nameMatch = match[1].match(/^name:[ \t]*(\S+)[ \t]*$/m);
  if (!nameMatch) fail('frontmatter 缺 name');
  // description 为 YAML 折叠块（>-）：缩进行序列折叠为单行空白连接
  const descMatch = match[1].match(/^description:[ \t]*(?:[>|][^\n]*)?\n((?:[ \t]+\S[^\n]*\n?)+)/m);
  if (!descMatch) fail('frontmatter 缺 description');
  const folded = descMatch[1]
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  return { name: nameMatch[1], description: folded };
}

function fail(message) {
  console.error(`build-assets: ${message}`);
  process.exit(1);
}
