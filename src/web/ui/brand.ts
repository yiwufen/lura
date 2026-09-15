/**
 * 品牌微 logo：`brand/svg/mark.svg` 的裸标形态，内联进 web 面。
 *
 * 两处刻意的差异，都与部署面绑定：
 * - 颜色写成 CSS 变量（`--brand-*`，见 style.ts 的品牌 token 层）：主题切换是纯换色，
 *   不必重渲染，也就不会有「亮模式下扛着一块深色底」的错配。变量只在 web 面内定义，
 *   本常量不可外用到没有这套 token 的地方。
 * - 内联而非 `<img src>`：案例回放（website/cases/<id>/）把 dist/web/main.js 挂在子路径下跑，
 *   相对路径资产在那里会 404——内联与部署路径无关。
 *
 * 与主文件的几何漂移由 test/brand.test.ts 守（比对前归一抹平空白与取色写法）。
 */
export const BRAND_MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="dsh-orchestra">' +
  '<path d="M 14 17 L 48 32" fill="none" stroke="var(--brand-track)" stroke-width="6.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M 14 47 L 48 32" fill="none" stroke="var(--brand-track)" stroke-width="6.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="14" cy="17" r="5.2" fill="var(--brand-node)"/>' +
  '<circle cx="14" cy="47" r="5.2" fill="var(--brand-node)"/>' +
  '<rect x="41.1" y="25.1" width="13.8" height="13.8" rx="3.9" fill="var(--brand-deliver)"/>' +
  '</svg>';

/**
 * 内联标记容器（调用时才触 DOM）。尺寸由使用处 CSS 定；
 * 标记在侧栏与欢迎页都是纯装饰（紧邻文本），故整棵子树统一 aria-hidden。
 */
export function brandMarkElement(className: string): HTMLSpanElement {
  const box = document.createElement('span');
  box.className = className;
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = BRAND_MARK_SVG;
  return box;
}
