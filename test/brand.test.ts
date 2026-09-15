import { test } from 'node:test';
import { strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_MARK_SVG } from '../src/web/ui/brand.ts';

/**
 * 品牌资产漂移守卫：微 logo 是同一份几何的多处副本（brand/ 主文件 → 站点静态资产、
 * web 面内联、构建期拷进 dist/web）。副本是必要的（各自构建上下文/部署路径不同），
 * 但漂移必须现形——尤其"只改一处配色"这类静默失配。
 * 比对前只做空白归一：排版可自由，几何与配色漂移必现。
 */
const root = join(import.meta.dirname, '..');
const read = (p: string): string => readFileSync(join(root, p), 'utf8');
const norm = (s: string): string => s.replace(/\s+/g, ' ').replace(/> </g, '><').trim();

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

test('品牌资产: web 面内联副本与徽标主文件一致', () => {
  strictEqual(
    norm(BRAND_MARK_SVG),
    norm(read('brand/svg/mark-badge.svg')),
    'src/web/ui/brand.ts 的 BRAND_MARK_SVG 与 brand/svg/mark-badge.svg 漂移',
  );
});

test('品牌资产: PNG 导出的像素尺寸与文件名档位一致', () => {
  for (const size of [16, 20, 24, 32, 48, 64, 128, 180, 512]) {
    const buf = readFileSync(join(root, 'brand', 'png', `icon-${size}.png`));
    // PNG IHDR：签名 8 字节 + 块长 4 + 'IHDR' 4 之后是 width/height
    strictEqual(buf.readUInt32BE(16), size, `icon-${size}.png 宽度不符`);
    strictEqual(buf.readUInt32BE(20), size, `icon-${size}.png 高度不符`);
  }
});
