/**
 * 品牌微 logo：`brand/svg/mark-badge.svg` 的内联副本。
 *
 * 为什么内联而不是 `<img src>`：案例回放（website/cases/<id>/）把 dist/web 的 main.js
 * 挂到子路径下跑，相对路径资产在那里会 404——内联与部署路径无关。
 * 与主文件的漂移由 test/brand.test.ts 守（比对前只做空白归一）。
 */
export const BRAND_MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="dsh-orchestra">' +
  '<rect x="0" y="0" width="64" height="64" rx="14" fill="#101724"/>' +
  '<path d="M 13 16 L 49 32" fill="none" stroke="#4a6ba8" stroke-width="6.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M 13 48 L 49 32" fill="none" stroke="#4a6ba8" stroke-width="6.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="13" cy="16" r="5.5" fill="#58a6ff"/>' +
  '<circle cx="13" cy="48" r="5.5" fill="#58a6ff"/>' +
  '<rect x="41.7" y="24.7" width="14.6" height="14.6" rx="4.1" fill="#3fb950"/>' +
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
