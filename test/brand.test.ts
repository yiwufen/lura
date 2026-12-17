import { test } from 'node:test';
import { strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_MARK_SVG } from '../src/web/ui/brand.ts';

/**
 * 品牌资产漂移守卫：微 logo 是同一份几何的多处副本（brand/ 主文件 → 站点静态资产、
 * web 面内联、构建期拷进 dist/web）。副本是必要的（各自构建上下文/部署路径不同），
 * 但漂移必须现形——尤其"只改一处配色"这类静默失配。
 *
 * 比对前归一：空白抹平（排版自由），取色值单独成项比（web 面按主题写成 CSS 变量）。
 */
const root = join(import.meta.dirname, '..');
const read = (p: string): string => readFileSync(join(root, p), 'utf8');
const norm = (s: string): string => s.replace(/\s+/g, ' ').replace(/> </g, '><').trim();
/** 把 fill/stroke 的取值抹成占位，只留几何与结构 */
const geom = (s: string): string =>
  norm(s).replace(/(fill|stroke)="[^"]*"/g, '$1="·"');
/** 主文件里某个元素的取色 */
const colorOf = (svg: string, tag: string): string => {
  const m = new RegExp(`<${tag}[^>]*?(?:fill|stroke)="(#[0-9a-fA-F]{6})"`).exec(svg);
  if (m === null) throw new Error(`主文件里找不到 <${tag}> 的取色`);
  return m[1];
};
/** style.ts 里某个主题层内的品牌 token 取值（同名 token 在两层各定义一次）：
 *  亮色 = `:root {` 基座（缺省主题，首帧预置恒落 data-theme）；暗色 = `:root[data-theme='dark'] {` 覆盖块。
 *  只在该块的花括号体内找，避免被文件别处的同名 token 或注释误导。 */
const themeToken = (css: string, layer: 'dark' | 'light', name: string): string => {
  const sel = layer === 'dark' ? /:root\[data-theme='dark'\]\s*\{/ : /:root\s*\{/;
  const block = sel.exec(css);
  if (block === null) throw new Error(`style.ts 缺 ${layer} 层主题块`);
  const body = css.slice(block.index + block[0].length, css.indexOf('}', block.index));
  const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(body);
  if (m === null) throw new Error(`style.ts 的 ${layer} 层缺 ${name}`);
  return m[1];
};

test('品牌资产: 站点静态副本与 brand/ 主文件一致', () => {
  const pairs = [
    ['brand/svg/mark.svg', 'website/assets/img/mark.svg'],
    ['brand/svg/mark-badge.svg', 'website/assets/img/mark-badge.svg'],
    ['brand/png/icon-180.png', 'website/assets/img/icon-180.png'],
  ] as const;
  for (const [master, copy] of pairs) {
    strictEqual(norm(read(copy)), norm(read(master)), `${copy} 与 ${master} 不一致——从 brand/ 重新拷入`);
  }
});

test('品牌资产: web 面内联标记与主文件同几何', () => {
  strictEqual(
    geom(BRAND_MARK_SVG),
    geom(read('brand/svg/mark.svg')),
    'src/web/ui/brand.ts 的几何与 brand/svg/mark.svg 漂移（web 面取色写 CSS 变量，故只比几何）',
  );
});

test('品牌资产: web 面两套主题取色与两个主文件同值', () => {
  const css = read('src/web/ui/style.ts');
  const dark = read('brand/svg/mark.svg');
  const light = read('brand/svg/mark-light.svg');
  for (const [layer, svg] of [['dark', dark], ['light', light]] as const) {
    strictEqual(themeToken(css, layer, '--brand-track'), colorOf(svg, 'path'), `${layer} 层 --brand-track 与主文件不符`);
    strictEqual(themeToken(css, layer, '--brand-node'), colorOf(svg, 'circle'), `${layer} 层 --brand-node 与主文件不符`);
    strictEqual(themeToken(css, layer, '--brand-deliver'), colorOf(svg, 'rect'), `${layer} 层 --brand-deliver 与主文件不符`);
  }
});

/** 只比 <svg> 内部的图元：开标签上的 xmlns / 尺寸 / 无障碍属性由各使用场景自己写 */
const primitives = (s: string): string => geom(s).replace(/^<svg[^>]*>/, '<svg>');
/** 站点页面里随主题取色的内联徽标（website/index.html 导航与页脚各一处，取第一处；文档页的从主页现取） */
const siteMark = (): string => {
  const m = /<svg viewBox="0 0 64 64"[^>]*>.*?<\/svg>/.exec(read('website/index.html'));
  if (m === null) throw new Error('website/index.html 里找不到内联徽标');
  return m[0];
};
/** website/assets/style.css 里某个主题层的品牌 token 取值（浅色在 :root{ 基座，深色在 :root[data-theme="dark"]{ 覆盖） */
const siteToken = (layer: 'dark' | 'light', name: string): string => {
  const css = read('website/assets/style.css');
  const split = css.indexOf('\n:root[data-theme="dark"] {');   // 带上花括号：文件头注释里也提到这个选择器
  const scope = layer === 'light' ? css.slice(0, split) : css.slice(split);
  const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(scope);
  if (m === null) throw new Error(`style.css 的 ${layer} 层缺 ${name}`);
  return m[1];
};

test('品牌资产: 站点内联徽标与主文件同几何', () => {
  strictEqual(
    primitives(siteMark()),
    primitives(read('brand/svg/mark.svg')),
    'website/index.html 的内联徽标几何与 brand/svg/mark.svg 漂移（站点取色写 CSS 变量，故只比图元）',
  );
});

test('品牌资产: 站点两套主题取色与两个主文件同值', () => {
  for (const [layer, svg] of [['dark', read('brand/svg/mark.svg')], ['light', read('brand/svg/mark-light.svg')]] as const) {
    strictEqual(siteToken(layer, '--track'), colorOf(svg, 'path'), `${layer} 层 --track 与主文件不符`);
    strictEqual(siteToken(layer, '--unit'), colorOf(svg, 'circle'), `${layer} 层 --unit 与主文件不符`);
    strictEqual(siteToken(layer, '--accent'), colorOf(svg, 'rect'), `${layer} 层 --accent 与主文件不符`);
  }
});

test('品牌资产: PNG 导出的像素尺寸与文件名档位一致', () => {
  for (const size of [16, 20, 24, 32, 48, 64, 128, 180, 512]) {
    const buf = readFileSync(join(root, 'brand', 'png', `icon-${size}.png`));
    // PNG IHDR：签名 8 字节 + 块长 4 + 'IHDR' 4 之后是 width/height
    strictEqual(buf.readUInt32BE(16), size, `icon-${size}.png 宽度不符`);
    strictEqual(buf.readUInt32BE(20), size, `icon-${size}.png 高度不符`);
  }
});
