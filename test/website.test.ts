/**
 * 官网文档渲染器（website/scripts/render-docs.mjs）在镜像构建期的行为。
 * 产物不入 git，线上文档页全靠这一步现渲染——这里钉的是「构建会过 / 会停」：
 * CRLF 检出曾让渲染器停在第一行不前进（Windows 工作副本），断链与缺字必须让构建停下，而不是静默上线；
 * 围栏代码里以 # 开头的命令输出不是标题，不能拿去核对标题字体子集。
 * 每个用例按 Dockerfile builder 阶段的 COPY 清单搭一个最小目录，真跑一遍脚本。
 */
import { test } from 'node:test';
import { ok, match } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
/** 字表里一定有的一级、二级标题用字（两版手册都有这两个标题） */
const H1 = '用户手册';
const H2 = '命令参考';

function render(md: string): { status: number | null; output: string; html: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-render-docs-'));
  try {
    const site = join(dir, 'website');
    mkdirSync(join(dir, 'docs'));
    mkdirSync(join(site, 'scripts'), { recursive: true });
    mkdirSync(join(site, 'assets', 'fonts'), { recursive: true });
    cpSync(join(ROOT, 'website', 'scripts', 'render-docs.mjs'), join(site, 'scripts', 'render-docs.mjs'));
    cpSync(join(ROOT, 'website', 'index.html'), join(site, 'index.html'));
    cpSync(join(ROOT, 'website', 'assets', 'fonts', 'noto-serif-sc-web.chars.txt'), join(site, 'assets', 'fonts', 'noto-serif-sc-web.chars.txt'));
    writeFileSync(join(dir, 'docs', 'usage.md'), md);
    const run = spawnSync(process.execPath, [join(site, 'scripts', 'render-docs.mjs')], { encoding: 'utf8', timeout: 20000 });
    const out = join(site, 'docs', 'usage.html');
    return { status: run.status, output: (run.stdout ?? '') + (run.stderr ?? ''), html: existsSync(out) ? readFileSync(out, 'utf8') : '' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']] as const) {
  test(`官网文档渲染: ${name} 检出的手册照常出页`, () => {
    const md = [`# ${H1}`, '', '正文。', '', `## ${H2}`, '', `[去](${'#' + H2})`, ''].join(eol);
    const r = render(md);
    ok(r.status === 0, `退出码应为 0，输出：${r.output}`);
    match(r.html, new RegExp(`<h1 id="${H1}">`));
    match(r.html, new RegExp(`<h2 id="${H2}">`));
    match(r.html, new RegExp(`href="#${H2}"`));
    // 页面壳的共用件取自主页：徽标、主题按钮、页脚事实
    match(r.html, /<svg viewBox="0 0 64 64"/);
    match(r.html, /id="themeToggle"/);
    match(r.html, /<ul class="facts">/);
    match(r.html, /<link rel="stylesheet" href="\.\.\/assets\/style\.css">/);
  });
}

test('官网文档渲染: 页内链接没有落点，构建停下', () => {
  const r = render(`# ${H1}\n\n[去](#不存在的章节)\n`);
  ok(r.status !== 0, '退出码应非 0');
  match(r.output, /页内链接没有落点：不存在的章节/);
  ok(r.html === '', '不该写出页面');
});

test('官网文档渲染: 标题用了字体子集里没有的字，构建停下', () => {
  // 围栏之后的真标题照样核对
  const r = render(`# ${H1}\n\n\`\`\`bash\n# 命令输出\n\`\`\`\n\n## 龘章\n`);
  ok(r.status !== 0, '退出码应非 0');
  match(r.output, /标题用字不在字体子集里：龘章/);
  ok(r.html === '', '不该写出页面');
});

for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']] as const) {
  test(`官网文档渲染: ${name} 围栏代码里以 # 开头的命令输出不是标题，不拿去核对标题字体`, () => {
    // 手册快速上手贴的是 presets install 的真实输出，bash 围栏里有一行「# codex runtime: … · 桥接随包」
    const md = ['# ' + H1, '', '```bash', '# 龘行是命令输出', '```', '', '## ' + H2, ''].join(eol);
    const r = render(md);
    ok(r.status === 0, `退出码应为 0，输出：${r.output}`);
    match(r.html, /<pre class="md-pre"><code># 龘行是命令输出<\/code><\/pre>/);
    match(r.html, new RegExp(`<h1 id="${H1}">`));
    match(r.html, new RegExp(`<h2 id="${H2}">`));
  });
}
