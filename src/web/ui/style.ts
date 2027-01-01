/**
 * 全量样式（TS 注入 <style>，零额外 loader）。
 * 设计 token 与壳层结构移植自 deepseek-harness（MIT，Copyright (c) 2026 DeepSeek）：
 * ui-theme/styles/design-platform.css（静态色板 + 暗色别名层）、ui-layout/AppFrame.module.css、
 * ui-sidebar/SidebarRoot.module.css、ui-workspace/{WorkspaceBrowser,rows/Rows}.module.css。
 * 「一致」= 结构与交互级（主题走 html[data-theme] 别名层：启动缺省亮色、暗色仅随存储偏好；
 * 无 data-theme 时 :root 基座为亮色别名 = 缺省主题本身，暗色只在 :root[data-theme='dark'] 覆盖块；
 * 主题态由 ui/theme.ts + index.html 首帧预置脚本驱动，见文末亮色微调块）。
 */

export const CSS = `
/* =====================================================================
   设计令牌（2026-12 重设计）
   原则：颜色只表达语义，层级靠留白与字重；亮暗两套同构，变量名沿用旧别名层。
   ===================================================================== */
:root {
  color-scheme: light;
  /* 品牌微 logo：三色语义（绿=已交付 · 蓝=运行中的单元 · 钢蓝=结构边），不随界面色漂移 */
  --brand-track: #3b568c;
  --brand-node: #2563eb;
  --brand-deliver: #16a34a;
  /* 静态色板：亮色档（深一档保可读） */
  --dsw-static-amber-400: #b45309;
  --dsw-static-amber-500: #f59e0b;
  --dsw-static-amber-600: #d97706;
  --dsw-static-blue-400: #2563eb;
  --dsw-static-deepseek-400: #3b82f6;
  --dsw-static-deepseek-450: #2f6fed;
  --dsw-static-green-400: #16734b;
  --dsw-static-green-500: #16a34a;
  --dsw-static-red-400: #dc2626;
  --dsw-static-neutral-550: #737373;
  --dsw-static-neutral-600: #525252;
  --dsw-static-neutral-700: #404040;
  --dsw-static-neutral-bluish-00: #ffffff;
  --dsw-static-neutral-bluish-50: #f7f7f6;
  --dsw-static-neutral-bluish-100: #efefed;
  --dsw-static-neutral-bluish-300: #d4d4d4;
  --dsw-static-neutral-bluish-400: #a3a3a3;
  --dsw-static-neutral-bluish-600: #737373;
  --dsw-static-neutral-bluish-750: #525252;
  --dsw-static-neutral-bluish-800: #404040;
  --dsw-static-neutral-bluish-850: #333333;
  --dsw-static-neutral-bluish-875: #2b2b2b;
  --dsw-static-neutral-bluish-900: #262626;
  --dsw-static-neutral-bluish-950: #1a1a1a;
  --dsw-static-neutral-bluish-1000: #111111;

  /* 语义别名层（亮色） */
  --dsw-alias-bg-base: #ffffff;
  --dsw-alias-bg-layer-2: #f7f7f6;
  --dsw-alias-bg-layer-3: #efefed;
  --dsw-alias-border-l1: #ececeb;
  --dsw-alias-border-l2: #dedede;
  --dsw-alias-border-l3: #c9c9c7;
  --dsw-alias-brand-text: #0d0d0d;
  --dsw-alias-button-elevated-fill: #ffffff;
  --dsw-alias-button-floating-fill: #ffffff;
  --dsw-alias-button-floating-hover: #f4f4f2;
  --dsw-alias-button-info-fill: #0d0d0d;
  --dsw-alias-button-info-hover: #2b2b2b;
  --dsw-alias-interactive-bg-hover: rgba(13, 13, 13, 0.045);
  --dsw-alias-interactive-bg-active: rgba(13, 13, 13, 0.075);
  --dsw-alias-label-primary: #0d0d0d;
  --dsw-alias-label-primary-inverted: #ffffff;
  --dsw-alias-label-secondary: #525252;
  --dsw-alias-label-tertiary: #8a8a86;
  --dsw-alias-markdown-code-block: #f6f6f4;
  --dsw-alias-state-error-primary: #b4232c;
  --dsw-alias-state-success-primary: #16734b;
  --dsw-alias-state-warn-primary: #946000;
  --dsw-specific-bubble: #f2f2f0;
  --dsw-specific-input-major: #ffffff;
  --dsw-specific-sidebar-fill: #f7f7f6;
  --dsw-specific-sidebar-nav-item-active: #e9e9e7;

  /* 新语义令牌 */
  --font-sans: -apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', Roboto,
    'Helvetica Neue', Arial, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
  --font-mono: ui-monospace, 'Cascadia Code', 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace;
  --ink: #0d0d0d;
  --ink-2: #525252;
  --ink-3: #8a8a86;
  --surface: #ffffff;
  --surface-2: #f7f7f6;
  --surface-3: #efefed;
  --line: #ececeb;
  --line-2: #dedede;
  --accent: #0d0d0d;
  --accent-hover: #2b2b2b;
  --accent-contrast: #ffffff;
  --focus-ring: rgba(13, 13, 13, 0.14);
  --ok: #16734b;
  --ok-bg: rgba(22, 115, 75, 0.1);
  --danger: #b4232c;
  --danger-bg: rgba(180, 35, 44, 0.08);
  --warn: #946000;
  --warn-bg: rgba(148, 96, 0, 0.1);
  --info: #235db8;
  --info-bg: rgba(35, 93, 184, 0.09);
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.04);
  --shadow-md: 0 8px 24px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04);
  --shadow-lg: 0 24px 64px rgba(0, 0, 0, 0.14), 0 2px 8px rgba(0, 0, 0, 0.06);
  --radius-xs: 6px;
  --radius-sm: 8px;
  --radius-md: 10px;
  --radius-lg: 12px;
  --radius-xl: 16px;
  --radius-2xl: 20px;
  --ds-ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);
  --ds-transition-duration-slow: 220ms;
  --ds-transition-duration-fast: 120ms;
}

:root[data-theme='dark'] {
  color-scheme: dark;
  --brand-track: #4a6ba8;
  --brand-node: #58a6ff;
  --brand-deliver: #3fb950;
  --dsw-static-amber-400: #f2bd65;
  --dsw-static-amber-500: #f59e0b;
  --dsw-static-amber-600: #fbbf24;
  --dsw-static-blue-400: #8ab4ff;
  --dsw-static-deepseek-400: #8ab4ff;
  --dsw-static-deepseek-450: #60a5fa;
  --dsw-static-green-400: #6dd6a3;
  --dsw-static-green-500: #34d399;
  --dsw-static-red-400: #ff9096;
  --dsw-static-neutral-550: #a0a0a0;
  --dsw-static-neutral-600: #b4b4b4;
  --dsw-static-neutral-700: #d4d4d4;

  --dsw-alias-bg-base: #212121;
  --dsw-alias-bg-layer-2: #262626;
  --dsw-alias-bg-layer-3: #2f2f2f;
  --dsw-alias-border-l1: #333333;
  --dsw-alias-border-l2: #404040;
  --dsw-alias-border-l3: #525252;
  --dsw-alias-brand-text: #ececec;
  --dsw-alias-button-elevated-fill: #2a2a2a;
  --dsw-alias-button-floating-fill: #2a2a2a;
  --dsw-alias-button-floating-hover: #333333;
  --dsw-alias-button-info-fill: #f5f5f5;
  --dsw-alias-button-info-hover: #ffffff;
  --dsw-alias-interactive-bg-hover: rgba(255, 255, 255, 0.06);
  --dsw-alias-interactive-bg-active: rgba(255, 255, 255, 0.1);
  --dsw-alias-label-primary: #ececec;
  --dsw-alias-label-primary-inverted: #0d0d0d;
  --dsw-alias-label-secondary: #b4b4b4;
  --dsw-alias-label-tertiary: #8a8a8a;
  --dsw-alias-markdown-code-block: #2a2a2a;
  --dsw-alias-state-error-primary: #ff9096;
  --dsw-alias-state-success-primary: #6dd6a3;
  --dsw-alias-state-warn-primary: #f2bd65;
  --dsw-specific-bubble: #2f2f2f;
  --dsw-specific-input-major: #212121;
  --dsw-specific-sidebar-fill: #171717;
  --dsw-specific-sidebar-nav-item-active: #2a2a2a;

  --ink: #ececec;
  --ink-2: #b4b4b4;
  --ink-3: #8a8a8a;
  --surface: #212121;
  --surface-2: #262626;
  --surface-3: #2f2f2f;
  --line: #333333;
  --line-2: #404040;
  --accent: #f5f5f5;
  --accent-hover: #ffffff;
  --accent-contrast: #0d0d0d;
  --focus-ring: rgba(255, 255, 255, 0.16);
  --ok: #6dd6a3;
  --ok-bg: rgba(109, 214, 163, 0.12);
  --danger: #ff9096;
  --danger-bg: rgba(255, 144, 150, 0.12);
  --warn: #f2bd65;
  --warn-bg: rgba(242, 189, 101, 0.12);
  --info: #8ab4ff;
  --info-bg: rgba(138, 180, 255, 0.12);
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.3);
  --shadow-md: 0 8px 24px rgba(0, 0, 0, 0.35), 0 1px 2px rgba(0, 0, 0, 0.3);
  --shadow-lg: 0 24px 64px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.3);
}

/* ---- 基座 ---- */
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
/* 滚动条全域隐藏（滚动能力保留：滚轮/触控板/键盘均可滚） */
* { scrollbar-width: none; }
*::-webkit-scrollbar { display: none; width: 0; height: 0; }
/* 高度链关键环：#app 断链则 .frame 的 100% 退化为 auto，内部滚动失效、整页滚动把侧栏带跑 */
#app { height: 100%; }
body {
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
.mono { font-family: var(--font-mono); font-size: 0.92em; }
.muted { color: var(--dsw-alias-label-tertiary); }
button {
  font: inherit; color: inherit; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--radius-md);
  background: var(--dsw-alias-button-elevated-fill); padding: 6px 14px;
  transition: background-color var(--ds-transition-duration-fast) ease, border-color var(--ds-transition-duration-fast) ease,
    color var(--ds-transition-duration-fast) ease, opacity var(--ds-transition-duration-fast) ease;
}
button:hover:not(:disabled) { background: var(--dsw-alias-button-floating-hover); }
button:disabled { opacity: 0.5; cursor: default; }
button.primary { border-color: transparent; background: var(--accent); color: var(--accent-contrast); font-weight: 500; }
button.primary:hover:not(:disabled) { background: var(--accent-hover); }
button.danger { color: var(--danger); }
input, textarea, select {
  font: inherit; color: var(--dsw-alias-label-primary);
  background: var(--dsw-specific-input-major);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--radius-md);
  padding: 6px 10px; outline: none; width: 100%;
  transition: border-color var(--ds-transition-duration-fast) ease, box-shadow var(--ds-transition-duration-fast) ease;
}
input:focus, textarea:focus, select:focus { border-color: var(--dsw-alias-border-l3); box-shadow: 0 0 0 3px var(--focus-ring); }
a { color: var(--dsw-alias-label-secondary); text-decoration: none; }
a:hover { color: var(--dsw-alias-label-primary); }
:focus-visible { outline: 2px solid var(--info); outline-offset: 2px; }

/* ---- AppFrame（ui-layout）：侧栏列 + 内容列，收起 = 网格轨过渡 ---- */
.frame {
  display: grid;
  /* 280：项目行常驻「新建任务/归档」操作（12px 小字按钮）后，260 会挤断超 9 字符的项目名 */
  grid-template-columns: 280px 1fr;
  height: 100%;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  transition: grid-template-columns var(--ds-transition-duration-slow) var(--ds-ease-in-out);
}
.frame[data-collapsed] { grid-template-columns: 56px 1fr; }
.sidebarCol {
  position: relative;
  min-width: 0; overflow: hidden;
  background: var(--dsw-specific-sidebar-fill);
  border-right: 1px solid var(--dsw-alias-border-l1);
}
.centerCol { min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
/* 路由视图挂载点（与窄屏顶栏同为中心列的子项，桌面端顶栏不显示） */
.viewMount { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }

/* ---- 窄屏壳（≤760px）：侧栏变覆盖式抽屉，内容列独占整行；开合是瞬时状态 ---- */
.mobileBar, .mobileScrim { display: none; }
.frame[data-mobile] { grid-template-columns: minmax(0, 1fr); transition: none; }
.frame[data-mobile] .sidebarCol {
  position: fixed; top: 0; bottom: 0; left: 0; z-index: 60;
  width: min(320px, calc(100vw - 56px));
  transform: translateX(-100%);
  transition: transform var(--ds-transition-duration-slow) var(--ds-ease-in-out);
  border-right: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-specific-sidebar-fill);
}
.frame[data-mobile][data-mobile-open] .sidebarCol { transform: translateX(0); box-shadow: 0 8px 32px rgb(0 0 0 / 0.28); }
.frame[data-mobile] .colResizer { display: none; }
.frame[data-mobile] .centerCol { grid-column: 1; grid-row: 1; }
.frame[data-mobile] .mobileBar {
  display: flex; flex: none; align-items: center; gap: 8px;
  height: 48px; padding: 0 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.frame[data-mobile] .mobileBar .sbIconButton { width: 36px; height: 36px; }
.mobileBarTitle { font-size: 14px; font-weight: 600; letter-spacing: 0.2px; }
.frame[data-mobile][data-mobile-open] .mobileScrim {
  display: block; position: fixed; inset: 0; z-index: 55; background: rgb(0 0 0 / 0.35);
}
.frame[data-mobile] .sbRoot { padding-top: max(6px, env(safe-area-inset-top)); }
@media (prefers-reduced-motion: reduce) { .frame[data-mobile] .sidebarCol { transition: none; } }

/* ---- 侧栏列宽拖拽把手（colresize.ts）：贴被调列的内缘，悬停/拖拽高亮 ---- */
.colResizer {
  position: absolute; top: 0; bottom: 0; z-index: 6;
  width: 6px; cursor: col-resize; touch-action: none;
  background: transparent;
}
.colResizer.right { right: 0; }
.colResizer.left { left: 0; }
.colResizer::after {
  content: ''; position: absolute; top: 0; bottom: 0; left: 2px; width: 2px;
  background: transparent; transition: background var(--ds-transition-duration-fast) ease;
}
.colResizer:hover::after, .colResizer:focus-visible::after, .colResizer.active::after {
  background: var(--dsw-alias-border-l3);
}
.colResizer:focus-visible { outline: none; }
body.colResizing { cursor: col-resize; user-select: none; }
/* 收起成 rail 时把手隐藏（拖拽逻辑同步禁用） */
.frame[data-collapsed] .colResizer { display: none; }
/* 拖拽时关掉网格轨过渡，跟手不滞后 */
body.colResizing .frame { transition: none; }

/* ---- 侧栏（ui-sidebar SidebarRoot）---- */
.sbRoot {
  --dsh-sidebar-inline-padding: 12px;
  display: flex; flex-direction: column; height: 100%;
  padding: 6px var(--dsh-sidebar-inline-padding);
  background: var(--dsw-specific-sidebar-fill);
  font-size: 14px;
  overflow: hidden;
}
.sbLogoRow {
  flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  height: 60px; padding: 8px 0 8px 4px; margin-bottom: 8px; overflow: hidden;
}
.sbBrand {
  flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 7px;
  overflow: hidden; border: none; padding: 0; background: transparent;
  color: inherit; cursor: pointer; font-weight: 600; letter-spacing: 0.2px;
}
.sbBrandMark { flex: none; display: inline-flex; width: 22px; height: 22px; }
.sbBrandMark svg { display: block; width: 100%; height: 100%; }
.sbIconButton {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border: none; border-radius: 50%; padding: 0;
  background: transparent; color: var(--dsw-alias-label-secondary);
}
.sbIconButton:hover { background: var(--dsw-alias-interactive-bg-hover); }
.sbNewSession {
  flex: none; display: flex; align-items: center; justify-content: center; gap: 6px;
  height: 38px; padding: 8px 16px; margin: 0 2px 8px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px;
  background: var(--dsw-alias-button-elevated-fill);
  color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500;
  overflow: hidden;
}
.sbNewSession:hover { background: var(--dsw-alias-button-floating-hover); }
.sbRegion { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.sbFoot { flex: none; padding: 8px 4px 2px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }

/* 收起态（rail）：控件变 36px、文本内容隐藏 */
.frame[data-collapsed] .sbRoot { padding: 18px 10px 6px; }
.frame[data-collapsed] .sbLogoRow { height: 36px; padding: 0; margin-bottom: 12px; justify-content: flex-start; }
.frame[data-collapsed] .sbBrand { display: none; }
.frame[data-collapsed] .sbIconButton { width: 36px; height: 36px; color: var(--dsw-alias-label-primary); }
.frame[data-collapsed] .sbNewSession {
  width: 36px; height: 36px; padding: 0; margin: 0 0 12px; gap: 0;
  border-color: transparent; background: transparent; align-self: flex-start;
}
.frame[data-collapsed] .sbNewSession:hover { background: var(--dsw-alias-interactive-bg-hover); }
.frame[data-collapsed] .sbNewLabel { max-width: 0; overflow: hidden; white-space: nowrap; }
.frame[data-collapsed] .sbRegion, .frame[data-collapsed] .sbFoot { display: none; }
/* 收起态导航：图工坊/图库图标（展开态隐藏，入口在侧栏清单里） */
.sbRailLinks { display: none; }
.frame[data-collapsed] .sbRailLinks {
  display: flex; flex-direction: column; gap: 4px; margin: 0 0 12px;
}
.sbRailLinks a {
  width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center;
  border-radius: 8px; color: var(--dsw-alias-label-secondary); font-size: 15px;
}
.sbRailLinks a:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }

/* ---- 工作区浏览器（ui-workspace WorkspaceBrowser + rows）---- */
/* 高度链中间环：sbRegion(flex) → wbRoot(flex 列，可收缩) → wbList(flex:1 内部滚动) */
.wbRoot { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.wbSearch { margin: 2px 2px 8px; }
.wbSearch input { border-radius: 16px; height: 30px; padding: 0 12px; font-size: 13px; }
.wbList { flex: 1; min-height: 0; overflow-y: auto; padding: 0 4px 16px 0; }
.wbSection + .wbSection { margin-top: 4px; }
.wbSection > * + * { margin-top: 2px; }
/* 列表节的 flex 列形态：wbList 的 flex:1/内部滚动以此为直接父层（见 sidebar.ts 注） */
.wbSectionGrow { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
.wbSectionGrow .wbList { padding-right: 4px; }

.wbProjectRow, .wbSessionRow, .wbStudioRow {
  display: flex; align-items: center; gap: 6px;
  border-radius: 8px; padding: 0 8px; cursor: pointer; user-select: none;
  color: var(--dsw-alias-label-primary);
}
.wbProjectRow:hover, .wbSessionRow:hover, .wbStudioRow:hover { background: var(--dsw-alias-interactive-bg-hover); }
.wbSessionRow.selected { background: var(--dsw-alias-interactive-bg-hover); }
.wbProjectRow { height: 34px; }
.wbProjectRow .arrow { flex: none; width: 16px; color: var(--dsw-alias-label-tertiary); transition: transform 150ms var(--ds-ease-in-out); }
.wbProjectRow[data-open] .arrow { transform: rotate(90deg); }
.wbProjectRow .pname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wbProjectRow .count { flex: none; margin-left: 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
/* 项目行操作（新建任务/归档/恢复）：小字贴行右，悬停上浮；点击不冒泡（行点击仍是折叠切换） */
.wbProjectRow .wbProjActs { flex: none; display: inline-flex; align-items: center; gap: 2px; }
.wbProjAct {
  height: 22px; padding: 0 7px; border: none; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 22px; white-space: nowrap;
}
.wbProjAct:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.wbProjAct:active { color: var(--dsw-alias-label-primary); }
/* 项目组「已归档（N）」切换行：组标签下整行按钮（展开 = 归档项目视图，行上「恢复」回列） */
.wbArchToggle {
  display: flex; align-items: center; width: 100%; height: 30px; margin: 2px 0;
  padding: 0 10px; border: none; border-radius: 8px; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 12.5px; text-align: left;
}
.wbArchToggle:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.wbSessionRow { height: 32px; gap: 0; animation: row-in 150ms var(--ds-ease-in-out); }
/* 已上屏过的会话行（侧栏 5s 轮询会整树重建并把行节点移挂新容器）：CSS 动画在节点重新挂载时
   会从头重放——若不加抑制，每次轮询整列都会从透明淡入一次（可见闪烁）。seen 行跳过入场动画，
   只有真正新出现的行仍做一次 row-in。 */
.wbSessionRow.seen { animation: none; }
@keyframes row-in { from { opacity: 0; } }
.wbSessionRow .slot { flex: none; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; }
.wbSessionRow .title { margin: 0 6px 0 4px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 20px; }
.wbSessionRow .time { margin-left: auto; flex: none; font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-tertiary); }
.wbSessionRow .wbRunTag { flex: none; font-size: 11px; line-height: 16px; padding: 0 6px; border-radius: 999px; border: 1px solid var(--line); color: var(--ink-3); }
/* 任务行 = 链接 + 贴行右动作按钮（归档/恢复）：按钮不在 <a> 内（嵌套交互元素非法），悬停整行仍高亮 */
.wbRunRowWrap { display: flex; align-items: center; border-radius: 8px; }
.wbRunRowWrap .wbSessionRow { flex: 1; min-width: 0; }
.wbRunRowWrap:hover .wbSessionRow { background: var(--dsw-alias-interactive-bg-hover); }
.wbRunAct {
  flex: none; height: 22px; padding: 0 7px; border: none; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 22px; white-space: nowrap;
}
.wbRunAct:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.wbRunAct:active { color: var(--dsw-alias-label-primary); }
/* 过长任务列表的「显示更多」行：每点一次多放 8 条（runArchive.ts RUN_PAGE_SIZE） */
.wbMoreRuns {
  display: block; width: calc(100% - 8px); margin: 2px 4px; height: 28px; padding: 0 10px;
  border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-tertiary);
  font-size: 12.5px; text-align: left;
}
.wbMoreRuns:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dsw-static-neutral-bluish-600); }
.dot.dot-run { background: var(--dsw-static-deepseek-450); animation: dot-pulse 1.6s ease-in-out infinite; }
.dot.dot-gate { background: var(--dsw-alias-state-warn-primary); }
.dot.dot-ok { background: var(--dsw-alias-state-success-primary); }
/* 失败点 = 菱形：红绿色盲靠形状而非颜色区分状态 */
.dot.dot-fail { background: var(--dsw-alias-state-error-primary); border-radius: 2px; transform: rotate(45deg) scale(0.9); }
@keyframes dot-pulse { 50% { opacity: 0.35; } }
.wbStudioRow { height: 34px; color: var(--dsw-alias-label-secondary); }
.wbStudioRow.selected { background: var(--dsw-specific-sidebar-nav-item-active); color: var(--dsw-alias-label-primary); }
.wbStudioRow .glyph { flex: none; width: 16px; text-align: center; color: var(--dsw-alias-brand-text); }
.wbStudioRow .title { margin-left: 4px; }
.wbEmpty { padding: 16px 12px; color: var(--dsw-alias-label-tertiary); font-size: 13px; }
.wbHint { padding: 2px 10px 6px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
/* 侧栏组标签（构图 / 进行中 / 项目）：低饱和小节标，给主流程让位 */
.wbGroupLabel { padding: 10px 8px 2px; font-size: 11.5px; letter-spacing: 0.5px; color: var(--dsw-alias-label-tertiary); user-select: none; }
/* 项目组头行：组标签左占满 + 右端「＋ 添加项目」小圆钮（贴组顶、不冒泡） */
.wbGroupHead { display: flex; align-items: flex-end; padding: 8px 4px 0; }
.wbGroupHead .wbGroupLabel { flex: 1; min-width: 0; padding: 0 8px 3px; line-height: 16px; }
.wbGroupHead .wbAddProj {
  flex: none; width: 24px; height: 24px; margin: 0 2px 0 0; border: none; border-radius: 7px;
  background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 15px; line-height: 24px;
}
.wbGroupHead .wbAddProj:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }

/* ---- 工作台（#/ 落地页）---- */
.dashLaunch { max-width: 820px; }
.dashLaunch .launchCard { width: auto; max-width: none; padding: 16px 20px 18px; }
.dashHint { max-width: 820px; font-size: 12.5px; margin-top: -6px; }
.dashSection h2 { margin-bottom: 8px; }
.dashSection { margin-top: 22px; }
.dashRow {
  display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 10px;
  border-radius: 8px; max-width: 820px;
}
.dashRow:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dashRow .slot { flex: none; width: 16px; display: inline-flex; align-items: center; justify-content: center; }
.dashRowMain { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 8px; color: inherit; }
.dashRowMain .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dashRowMain .meta { flex: none; font-size: 12px; }
.dashRow .badge { flex: none; }
.dashRow .time { flex: none; font-size: 12px; }
.dashRowActions { flex: none; display: inline-flex; gap: 6px; }
/* 「最近」过长时的「显示更多」行（每点一次多放 12 条，与侧栏任务行同一渐进披露语义） */
.dashMore {
  display: block; width: 100%; max-width: 820px; height: 34px; margin-top: 2px; padding: 0 10px;
  border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-tertiary);
  font-size: 12.5px; text-align: left;
}
.dashMore:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
/* 工作台内容整体收窄为居中列（阅读宽 820，margin auto）：宽屏右缘空白与左侧对称，不再偏置 */
.dashCol { max-width: 820px; margin: 0 auto; }
.dashCol > * + * { margin-top: 14px; }

/* ---- 内容区 ---- */
.contentScroll { flex: 1; min-height: 0; overflow-y: auto; padding: 20px 28px 48px; }
.contentScroll > * + * { margin-top: 14px; }
.contentHead { flex: none; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 14px 28px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.contentHead h1 { font-size: 16px; font-weight: 600; margin: 0; }
/* 动作常驻内容头：状态徽标贴标题，操作按钮靠右（等门禁不用滚就能拍板） */
.headStatus { display: inline-flex; align-items: center; gap: 6px; }
.headActions { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; }
.contentScroll h2 { font-size: 13px; font-weight: 500; color: var(--dsw-alias-label-secondary); text-transform: uppercase; letter-spacing: 0.5px; margin: 10px 0 0; }
.kv { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.badge {
  display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 6px; font-size: 12px;
  background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary);
}
.badge.b-green { background: rgba(34, 197, 94, 0.16); color: var(--dsw-static-green-400); }
.badge.b-red { background: rgba(242, 90, 90, 0.16); color: var(--dsw-alias-state-error-primary); }
.badge.b-amber { background: rgba(245, 158, 11, 0.16); color: var(--dsw-static-amber-400); }
.badge.b-blue { background: rgba(86, 134, 254, 0.18); color: var(--dsw-static-deepseek-400); }
/* 集成状态行：PR 徽章即链接——链接下划线/默认色不进徽章观感 */
.integrationChips a.badge { text-decoration: none; }
.integrationChips a.badge:hover { filter: brightness(1.15); }
/* run 头部任务旁注（id 锚点后常显单行；定长截断在 renderHead 做（26 字同侧栏会话标题），ellipsis 只是窄口兜底） */
.headTask { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.error { border: 1px solid rgba(242, 90, 90, 0.4); background: rgba(242, 90, 90, 0.1); color: var(--dsw-alias-state-error-primary); border-radius: 8px; padding: 8px 12px; }
/* run 详情页已归档提示条：状态徽标 + 说明 + 就地恢复（归档后列表不再出现，详情页是找回入口之一） */
.runArchBar { display: flex; align-items: center; gap: 10px; border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px; padding: 8px 14px; margin-bottom: 14px; font-size: 13px; }
.runArchBar.off { display: none; }
.runHistory > div:not(:empty) { margin-top: 14px; }
.runHistory .kv { align-items: flex-start; overflow-wrap: anywhere; }
.runHistory pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.runHistory .nodeErrHead { margin-top: 8px; font-size: 12px; color: var(--ink-3); }
.runHistory .nodeErr .errText { color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
details.fold[hidden], .runConclusion[hidden] { display: none; }
/* 参考细节折叠组（决策记录/人工门禁/路由） */
details.fold { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 8px 14px 10px; }
details.fold > summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 13px; }
table { border-collapse: collapse; width: 100%; font-size: 13px; }
th, td { text-align: left; padding: 5px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); white-space: nowrap; }
th { color: var(--dsw-alias-label-tertiary); font-weight: 500; }
pre {
  background: var(--dsw-alias-markdown-code-block); border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px; padding: 10px 14px; overflow: auto; font-size: 12.5px; line-height: 1.55;
  white-space: pre-wrap; word-break: break-word; max-height: 420px;
}
.meta-block { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 10px 14px; }

/* 制品树 */
.art-tree { font-size: 13px; }
.art-inst { margin-top: 8px; font-weight: 500; }
.art-item { padding: 2px 0 2px 18px; cursor: pointer; color: var(--dsw-alias-label-secondary); }
.art-item:hover { color: var(--dsw-alias-label-primary); }
.art-item.open { color: var(--dsw-alias-label-primary); }
.art-item::before { content: '· '; }
/* 制品查看器滚入视口时与内容头保持间距 */
.artView { scroll-margin-top: 16px; }
/* 图片制品查看器（ADR-014 读面补齐） */
.artImg { display: block; max-width: 100%; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; margin-top: 4px; }
/* markdown 制品查看器（与会话 assistant 正文同一渲染件）：卡片内滚（同 pre 的阅读位保持契约）、
   标题分段不喧宾夺主；表格宽度按内容、宽过卡片时容器内滚（全局 table 规则在此覆盖） */
.artMd { max-height: 70vh; overflow: auto; font-size: 13px; line-height: 1.6; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 12px 16px; }
.artMd p { margin: 0 0 6px; }
.artMd p:last-child { margin-bottom: 0; }
.artMd pre { background: var(--dsw-alias-markdown-code-block); max-height: none; }
.artMd pre code { font: 12px ui-monospace, Consolas, monospace; background: none; padding: 0; border: none; }
.artMd code { font: 12px ui-monospace, Consolas, monospace; background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 1px 5px; }
.artMd ul, .artMd ol { margin: 4px 0 6px; padding-left: 22px; }
.artMd li { margin: 1px 0; }
.artMd h1, .artMd h2, .artMd h3, .artMd h4, .artMd h5, .artMd h6 { margin: 12px 0 6px; font-weight: 600; line-height: 1.45; color: var(--dsw-alias-label-primary); }
.artMd h1 { font-size: 16px; }
.artMd h2 { font-size: 15px; }
.artMd h3 { font-size: 14px; }
.artMd h4, .artMd h5, .artMd h6 { font-size: 13px; }
.artMd > :first-child { margin-top: 0; }
.artMd .mdTable { margin: 6px 0; overflow-x: auto; }
.artMd table { width: auto; font-size: 12.5px; }
.artMd th, .artMd td { white-space: normal; border: 1px solid var(--dsw-alias-border-l2); padding: 4px 9px; text-align: left; vertical-align: top; }
.artMd th { background: var(--dsw-alias-bg-layer-2); font-weight: 600; color: var(--dsw-alias-label-primary); }
.artMd th.ta-r, .artMd td.ta-r { text-align: right; }
.artMd th.ta-c, .artMd td.ta-c { text-align: center; }
.artMd blockquote { margin: 6px 0; border-left: 2px solid var(--dsw-alias-border-l3); padding: 1px 0 1px 10px; color: var(--dsw-alias-label-secondary); }
.artMd hr { margin: 10px 0; border: none; border-top: 1px solid var(--dsw-alias-border-l2); }
.artMd strong { color: var(--dsw-alias-label-primary); font-weight: 600; }
/* 抽屉内联查看器里的 markdown：受卡宽约束，高度收在 45vh（与 dvView pre 同口径） */
.dvView .artMd { max-height: 45vh; }
/* 交付出口（ADR-015）：主动作与更多菜单常驻内容头；结果以轻量反馈条落正文顶部——
   成功轻声（绿点 muted 一行）、停摆/失败才提高存在感（琥珀/红左边线）、CLI 原文默认折叠、可关闭 */
.syncInto { width: 300px; max-width: 30vw; }
.exitNote { display: flex; align-items: baseline; gap: 8px; margin: 0 0 8px; padding: 6px 10px; border-left: 2px solid var(--dsw-static-green-500); }
.exitNote.e-halt { border-left-color: var(--dsw-static-amber-500); }
.exitNote.e-error { border-left-color: var(--dsw-static-red-400); }
.exitNoteDot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-static-green-500); align-self: center; }
.e-halt .exitNoteDot { background: var(--dsw-static-amber-500); }
.e-error .exitNoteDot { background: var(--dsw-static-red-400); }
.exitNoteSummary { color: var(--dsw-alias-label-secondary); min-width: 0; }
.exitNote details { margin-left: auto; }
.exitNote summary { cursor: pointer; color: var(--dsw-alias-label-tertiary); font-size: 12px; white-space: nowrap; user-select: none; }
.exitNote details[open] { margin-left: 0; }
.exitNote details[open] summary { margin-bottom: 4px; }
.exitNote pre { margin: 0; white-space: pre-wrap; word-break: break-all; max-height: 200px; overflow: auto; font-size: 12px; }
.exitNoteClose { flex: none; align-self: center; background: none; border: none; color: var(--dsw-alias-label-tertiary); cursor: pointer; padding: 0 2px; font-size: 14px; line-height: 1; }
.exitNoteClose:hover { color: var(--dsw-alias-label-primary); }
/* 交付动作 */
.exitMore { position: relative; flex: none; }
.exitMore:not([open]) > .exitList { display: none; }
.exitMore > summary, .viewPr {
  display: inline-flex; align-items: center; height: 32px; padding: 0 10px;
  font-size: 13px; font-weight: 500; border-radius: var(--radius-md); cursor: pointer;
}
.exitMore > summary { color: var(--ink-2); list-style: none; }
.exitMore > summary::-webkit-details-marker { display: none; }
.exitMore[open] > summary, .exitMore > summary:hover { background: var(--surface-3); }
.viewPr { background: var(--accent); color: var(--accent-contrast); padding: 0 14px; }
.viewPr:hover { color: var(--accent-contrast); background: var(--accent-hover); }
.exitList {
  position: absolute; right: 0; top: calc(100% + 6px); width: 220px;
  display: grid; gap: 2px; padding: 6px; border-radius: var(--radius-md);
  background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow-md);
}
.headActions .exitList button { height: auto; padding: 8px 10px; border: none; text-align: left; overflow-wrap: anywhere; }
.exitList button:not(:hover) { background: transparent; }
.mergeTarget { display: flex; align-items: center; gap: 10px; padding: 6px 10px; font-size: 13px; white-space: nowrap; }
.mergeTarget select { flex: 1; min-width: 0; font-size: 12px; }
.headActions > span:not(:empty) { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.instsTable { overflow-x: auto; }
.instsTable td:last-child { white-space: normal; min-width: 16em; overflow-wrap: anywhere; }
.fold .instsTable { margin-top: 12px; }

/* 图视图：状态只落在角标，边框留给悬停和选择。 */
#graph-view { overflow-x: auto; }
.gsvg-wrap { width: 100%; min-width: 0; overflow: auto; }
.gsvg { display: block; margin: 0 auto; max-width: 100%; height: auto; font: 11.5px var(--font-sans); }
/* 可交互的窄面板保留自然字号，滚动只发生在画布内。 */
/* 图一律原尺寸呈现（缩放会把 11px 次级字缩成 8px）：放不下就在 .gsvg-wrap 内横向滚动——run 页 / 发起面板 / 图库预览 / 图工坊同一规则 */
.gsvg { min-width: max-content; }
.gsvg-wrap { scrollbar-width: thin; scrollbar-color: var(--line-2) transparent; }
.gsvg-wrap::-webkit-scrollbar { display: block; height: 6px; }
/* 节点抽屉（fixed 420px）打开时：图的滚动区右侧留等宽余量，被盖住的节点能滚进可见区 */
#graph-view.drawerOpen .gsvg-wrap { padding-right: 440px; }
.gsvg .gnode { cursor: pointer; }
.gsvg .gnode rect {
  fill: var(--surface); stroke: var(--line-2); stroke-width: 1;
  filter: drop-shadow(var(--shadow-sm));
}
.gsvg .gnode:hover rect { stroke: var(--ink-3); }
.gsvg .gnode.gsel rect { stroke: var(--info); stroke-width: 1.75; }
.gsvg .gname { font: 600 13.5px var(--font-sans); fill: var(--ink); }
.gsvg .gpreset, .gsvg .gmodel { font: 11.5px var(--font-sans); fill: var(--ink-2); }
/* 运行中调过参数的节点：覆盖行用信息色与「已调整」徽标同色，扫一眼就认得出哪些节点不是默认 */
.gsvg .gparam { font: 500 11.5px var(--font-sans); fill: var(--info); }
.gsvg .goverlay { font: 11px var(--font-mono); fill: var(--ink-2); }
.gsvg .gstatus { fill: var(--ink-3); }
.gsvg .gn-ok .gstatus { fill: var(--ok); }
.gsvg .gn-run .gstatus { fill: var(--info); animation: gn-breathe 2.4s ease-in-out infinite; }
@keyframes gn-breathe { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) { .gsvg .gn-run .gstatus { animation: none; } }
.gsvg .gn-ready .gstatus { fill: var(--surface); stroke: var(--info); stroke-width: 1.5; }
.gsvg .gn-idle .gstatus { fill: var(--surface); stroke: var(--ink-2); stroke-dasharray: 3 2; }
.gsvg .gn-fail .gstatus { fill: var(--danger); }
.gsvg .gv-green { fill: var(--ok); }
.gsvg .gv-red { fill: var(--danger); }
.gsvg .gv path { fill: none; stroke: var(--surface); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.gsvg .gclear { stroke: var(--surface-2); stroke-width: 7; fill: none; }
.gsvg .gedge { stroke: var(--ink-3); stroke-width: 1.35; fill: none; marker-end: url(#arr); }
.gsvg .groute { stroke: var(--ink-3); stroke-width: 1.2; stroke-dasharray: 4 4; fill: none; marker-end: url(#arr); }
.gsvg .groute-on { stroke: var(--danger); stroke-width: 1.5; fill: none; marker-end: url(#arr); }
.gsvg :is(.gwhen, .ggate, .ggate-on, .groute-label, .groute-label-on) { fill: var(--ink-2); font-weight: 500; }
.gsvg :is(.gwhen, .ggate, .ggate-on, .groute-label, .groute-label-on) rect { fill: var(--surface); stroke: var(--line-2); }
.gsvg .ggate-on, .gsvg .groute-label-on { font-weight: 600; }
.gsvg .ggate-on text { fill: var(--warn); }
.gsvg .ggate-on rect { fill: var(--warn-bg); stroke: color-mix(in srgb, var(--warn) 65%, var(--line-2)); }
.gsvg .groute-label-on text { fill: var(--danger); }
.gsvg .groute-label-on rect { stroke: var(--danger); }
:root[data-theme='dark'] .gsvg :is(.gedge, .groute) {
  stroke: color-mix(in srgb, var(--ink-3) 70%, var(--ink-2));
}
:root[data-theme='dark'] .gsvg :is(.gwhen, .ggate, .groute-label) rect {
  fill: var(--surface-3); stroke: color-mix(in srgb, var(--line-2) 75%, var(--ink-3));
}
.glegend { margin: 4px 0 12px; font-size: 12px; color: var(--ink-2); }
.lgspan { display: inline-flex; align-items: center; gap: 6px; }
.lg { display: inline-block; width: 8px; height: 8px; border-radius: 50%; }
.lg-ok { background: var(--ok); }
.lg-run { background: var(--info); }
.lg-ready { border: 1.5px solid var(--info); }
.lg-fail { background: var(--danger); border-radius: 1px; transform: rotate(45deg); }
.lg-vgreen, .lg-vred { position: relative; width: 12px; height: 12px; }
.lg-vgreen { background: var(--ok); }
.lg-vred { background: var(--danger); }
.lg-vgreen::after, .lg-vred::before, .lg-vred::after {
  content: ""; position: absolute; top: 5px; left: 3px; width: 6px; height: 1.5px; background: var(--surface); transform: rotate(45deg);
}
.lg-vgreen::after {
  box-sizing: border-box; top: 3px; width: 7px; height: 5px; background: none; border: solid var(--surface); border-width: 0 0 1.5px 1.5px; transform: rotate(-45deg);
}
.lg-vred::after { transform: rotate(-45deg); }
.lg-route { width: 16px; height: 0; border-radius: 0; border-top: 1.5px dashed var(--ink-3); }
.lg-gate { width: 14px; height: 9px; border-radius: 5px; border: 1px solid var(--ink-3); }

.gvbadge { display: inline-flex; align-items: center; border-radius: 999px; padding: 1px 8px; font-size: 12px; }
.gvbadge.bv-green { background: rgba(34, 197, 94, 0.16); color: var(--dsw-static-green-400); }
.gvbadge.bv-red { background: rgba(242, 90, 90, 0.16); color: var(--dsw-static-red-400); }

/* ---- 节点详情抽屉（刀 2b） ---- */
.nodeDrawer {
  position: fixed; top: 0; right: 0; bottom: 0; width: 420px; max-width: 92vw; z-index: 25;
  background: var(--dsw-alias-bg-layer-2); border-left: 1px solid var(--dsw-alias-border-l2);
  box-shadow: -12px 0 32px rgba(0, 0, 0, 0.35); padding: 16px 20px 24px; overflow-y: auto;
}
.nodeDrawer.off { display: none; }
.nodeDrawer .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.nodeDrawer h3 { margin: 0; font-size: 15px; }
.nodeDrawer .sub { margin-top: 2px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.instCard {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px;
  background: var(--dsw-alias-bg-base); padding: 10px 12px; margin-top: 10px; font-size: 12.5px;
}
.instCard .kv { margin: 3px 0; }
.instCard .mono { word-break: break-all; }
.instCard .muted { word-break: break-all; }
.instCard button { margin-top: 4px; }
/* 注意力卡结论区（D-14）：verdict 徽标 + summary 原文同行，证据按钮跟排 */
.verdictLine { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 6px 0; }
.verdictLine button { margin-top: 0; }
/* 验证证据行（ADR-027 报而不红）：验收计数 / 未过条目 / 保留项 / 未验证项；长文本折行不撑破右栏 */
.verdictEvidence { align-items: flex-start; margin: 2px 0; }
.verdictEvidence .veText { flex: 1 1 240px; min-width: 0; white-space: pre-wrap; word-break: break-word; font-size: 13px; line-height: 20px; }
.gvbadge.bv-note { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.drawerArts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.drawerArts .artJump { margin-top: 0; padding: 1px 8px; font-size: 12px; }
/* 抽屉内联查看区（D-14 视觉实测修正）：点开的制品在卡内就地展开，内容不出右栏 */
.dvView { margin-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 8px; }
.dvView .dvHead { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.dvView .dvHead button { margin-top: 0; }
.dvView .dvLoad { margin: 4px 0; }
.dvView pre { max-height: 45vh; overflow: auto; margin: 4px 0 0; }
.dvView .artImg { max-width: 100%; margin-top: 4px; }

/* ---- 节点契约卡（图节点详情：preset 契约 join，图库/图工坊/run 抽屉共用） ---- */
.nodeInfoCard {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px;
  background: var(--dsw-alias-bg-base); padding: 10px 12px; margin-top: 10px; font-size: 12.5px;
}
.nodeInfoCard .kv { margin: 3px 0; }
.nodeInfoCard .nodeInfoHead { align-items: baseline; gap: 8px; }
.nodeInfoCard .nodeInfoDesc { margin: 5px 0 3px; }
.nodeInfoCard .nodeInfoCompletion { margin-top: 6px; }
.nodeInfoCard .nodeInfoCompletion summary { cursor: pointer; color: var(--dsw-alias-label-secondary); }
.nodeInfoCard pre {
  white-space: pre-wrap; word-break: break-word; margin: 6px 0 0; font-size: 11.5px; line-height: 1.55;
  max-height: 240px; overflow: auto; padding: 8px 10px;
  background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
}
/* 图库/图工坊预览：未选节点时的占位提示 */
.gNodeHint { margin-top: 8px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }

/* ---- 节点会话视图（刀 2c）：三事件气泡 ---- */
.chat { display: flex; flex-direction: column; gap: 10px; max-width: 880px; margin-top: 10px; }
.sessionChat { margin-left: auto; margin-right: auto; }
.msg { font-size: 13px; line-height: 1.6; border-radius: 12px; padding: 9px 13px; }
.msg.user { align-self: flex-end; max-width: 76%; white-space: pre-wrap; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); }
.msg.assistant { background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); }
.msg.assistant .reasoning { margin-bottom: 6px; }
.msg.assistant .reasoning summary { cursor: pointer; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
.msg.assistant .reasoning .rbody { margin-top: 4px; white-space: pre-wrap; font-size: 12px; color: var(--dsw-alias-label-tertiary); border-left: 2px solid var(--dsw-alias-border-l2); padding-left: 10px; }
.msg .mbody p { margin: 0 0 6px; }
.msg .mbody p:last-child { margin-bottom: 0; }
.msg .mbody pre { background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 10px; overflow-x: auto; }
.msg .mbody pre code { font: 12px ui-monospace, Consolas, monospace; background: none; padding: 0; border: none; }
.msg .mbody code { font: 12px ui-monospace, Consolas, monospace; background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 1px 5px; }
.msg .mbody ul, .msg .mbody ol { margin: 4px 0 6px; padding-left: 22px; }
.msg .mbody ul ul, .msg .mbody ul ol, .msg .mbody ol ul, .msg .mbody ol ol { margin: 2px 0; }
.msg .mbody li { margin: 1px 0; }
/* 块级构造（标题/表格/引用/分隔线）：字号收在气泡内，标题只作分段不喧宾夺主 */
.msg .mbody h1, .msg .mbody h2, .msg .mbody h3, .msg .mbody h4, .msg .mbody h5, .msg .mbody h6 { margin: 10px 0 5px; font-weight: 600; line-height: 1.45; color: var(--dsw-alias-label-primary); }
.msg .mbody h1 { font-size: 15.5px; }
.msg .mbody h2 { font-size: 14.5px; }
.msg .mbody h3 { font-size: 13.5px; }
.msg .mbody h4, .msg .mbody h5, .msg .mbody h6 { font-size: 13px; }
.msg .mbody > :first-child { margin-top: 0; }
.msg .mbody > :last-child { margin-bottom: 0; }
/* 表格宽度由列内容决定，宽过气泡时容器内滚（页宽不随表格变宽） */
.msg .mbody .mdTable { margin: 6px 0; overflow-x: auto; }
.msg .mbody table { border-collapse: collapse; font-size: 12.5px; }
.msg .mbody th, .msg .mbody td { border: 1px solid var(--dsw-alias-border-l2); padding: 4px 9px; text-align: left; vertical-align: top; }
.msg .mbody th { background: var(--dsw-alias-bg-layer-2); font-weight: 600; color: var(--dsw-alias-label-primary); }
.msg .mbody th.ta-r, .msg .mbody td.ta-r { text-align: right; }
.msg .mbody th.ta-c, .msg .mbody td.ta-c { text-align: center; }
.msg .mbody blockquote { margin: 6px 0; border-left: 2px solid var(--dsw-alias-border-l3); padding: 1px 0 1px 10px; color: var(--dsw-alias-label-secondary); }
.msg .mbody hr { margin: 10px 0; border: none; border-top: 1px solid var(--dsw-alias-border-l2); }
.msg .mbody strong { color: var(--dsw-alias-label-primary); font-weight: 600; }
.msg.assistant .usage { margin-top: 6px; font-size: 11px; }
.msg.tool { display: flex; gap: 10px; align-items: baseline; background: none; border: none; border-left: 2px solid var(--dsw-alias-border-l3); border-radius: 0; padding: 2px 0 2px 10px; font-size: 12px; }
.msg.tool .tname { color: var(--dsw-alias-label-secondary); flex: none; }
.msg.tool .targs { color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 52ch; }
.msg.tool .tstate { color: var(--dsw-alias-label-tertiary); flex: none; }
.msg.tool.terr { border-left-color: var(--dsw-static-red-400); }
.msg.tool.terr .tstate { color: var(--dsw-static-red-400); }
/* 节点自报错误（会话档 turn/end reason=error）：死因事实行——红左边线提高存在感，原文换行不截断 */
.msg.err { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; border-left: 3px solid var(--dsw-static-red-400); border-radius: 0; background: rgba(242, 90, 90, 0.08); padding: 8px 12px; }
.msg.err .ebadge { flex: none; font-size: 11px; font-weight: 600; color: var(--dsw-static-red-400); }
.msg.err .ecode { flex: none; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.msg.err .etext { min-width: 0; color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; overflow-wrap: anywhere; }

/* ---- 图工坊（M22） ---- */
/* 首页内容居中阅读宽列（与工作台 .dashCol 同语义）：整体在 contentScroll 内水平居中 */
.studioHome { max-width: 720px; margin: 0 auto; }
.studioList { display: flex; flex-direction: column; gap: 4px; }
/* 首页介绍文案与新建面板同列宽（720，避免文本横贯整屏的散架观感） */
.studioIntro { margin: 2px 0 4px; max-width: 720px; }
/* 新建构图会话面板：与发起 run 面板同设计语法（layer-2 面板 + border-l2 + 圆角 16 + 底部动作行），
   替换早前小号抽屉卡（instCard）造成的「演示框」感；输入框是首要创作面，加高加内衬 */
.studioCreate {
  max-width: 720px; display: flex; flex-direction: column; gap: 12px;
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px;
  padding: 16px 18px 14px;
}
.studioCreate textarea {
  min-height: 108px; max-height: 300px; resize: vertical;
  padding: 12px 14px; border-radius: 12px;
  font-size: 14px; line-height: 22px;
}
.studioCreateFoot { display: flex; justify-content: flex-end; }
/* 占位提示统一次级文字色（浏览器默认占位灰深浅不一，落设计 token） */
.studioCreate textarea::placeholder,
.studioChat .composerBar textarea::placeholder { color: var(--dsw-alias-label-tertiary); opacity: 1; }
/* 图工坊构建按钮（开始构图会话 / 发送 / 定稿入图库）：主操作蓝升档产品化——去掉默认小钮观感，
   提高字重与圆角；hover/disabled 语义沿用全局 primary */
.studioCreate button.primary,
.studioChat .composerBar button.primary,
.studioCanvasHead button.primary {
  min-height: 38px; padding: 7px 18px; border-radius: 10px;
  font-size: 14px; font-weight: 500;
}
/* 图工坊字段焦点态：主操作蓝描边 + 柔光晕（亮色主题换深蓝档见文末微调块） */
.studioCreate textarea:focus,
.studioChat .composerBar textarea:focus {
  outline: none; border-color: var(--dsw-static-deepseek-450);
  box-shadow: 0 0 0 3px rgba(103, 158, 254, 0.18);
}
.studioCreate button.primary:focus-visible,
.studioChat .composerBar button.primary:focus-visible,
.studioCanvasHead button.primary:focus-visible {
  outline: none; box-shadow: 0 0 0 3px rgba(103, 158, 254, 0.38);
}
.studioErrors {
  font: 11.5px ui-monospace, Consolas, monospace; white-space: pre; word-break: normal;
  background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px; padding: 8px 10px; margin: 6px 0; max-height: 260px; overflow: auto;
}
.check { display: inline-flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); margin-right: 12px; }
.check input { width: auto; }
/* 0 轮死会话行：可达但弱化（不与正常会话平起平坐） */
.studioRowDead { opacity: 0.55; }
.studioRowDead:hover { opacity: 1; }
/* 会话视图：画布主列（草稿图 = 对象）+ 聊天窄列（发送框贴聊天列底，不随聊天滚动） */
.studioShell { flex: 1; min-height: 0; display: flex; }
.studioCanvas { flex: 1; min-width: 0; overflow-y: auto; padding: 16px 24px 40px; }
.studioCanvasHead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-height: 32px; }
.studioCanvasBody { margin-top: 10px; }
.studioCanvasEmpty { border: 1px dashed var(--dsw-alias-border-l2); border-radius: 10px; padding: 40px 20px; text-align: center; }
.studioChat {
  position: relative;
  width: 400px; flex: none; min-width: 0; display: flex; flex-direction: column;
  border-left: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-specific-sidebar-fill);
}
.studioChatMeta { flex: none; padding: 10px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.studioChatMeta .kv { flex-wrap: wrap; }
.studioChatScroll { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 16px; }
.composerBar { flex: none; display: flex; gap: 10px; align-items: flex-end; }
.composerBar textarea { flex: 1; min-height: 52px; max-height: 160px; resize: none; }
.composerBar button { flex: none; }
.studioChat .composerBar { border-top: 1px solid var(--dsw-alias-border-l1); padding: 10px 12px 12px; }
.studioChat .composerBar textarea {
  min-height: 56px; max-height: 200px;
  padding: 9px 12px; border-radius: 12px;
  font-size: 14px; line-height: 21px;
}
/* 多轮对话观感（构图会话按轮组织）：轮标显式同一会话的推进；每轮内部过程（组装上下文/
   环境注入/工具调用）折叠为审计路径，正文回复留在主流 */
.studioTurnNo { margin: 10px 0 2px; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.studioTurnNo:first-child { margin-top: 0; }
.studioFold { margin: 2px 0; }
.studioFold summary { cursor: pointer; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); padding: 2px 0; }
.studioFold summary:hover { color: var(--dsw-alias-label-secondary); }
.studioFold .studioErrors { max-height: 180px; margin-top: 6px; }
.studioFold .msg.tool { margin: 2px 0 0; }
.studioPending { font-size: 12px; }
.studioTask .studioTaskYou { font-weight: 600; white-space: pre-wrap; }

/* ---- 发起 run（M26 hero 形态，dsh 新建会话蓝本：前置条件 chip 化 + 输入卡主角） ---- */
.launchMask {
  position: fixed; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}
.launchCard {
  width: 720px; max-width: calc(100vw - 48px); max-height: calc(100vh - 96px); overflow-y: auto;
  background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 16px; padding: 20px 24px;
}
.launchCard h2 { font-size: 15px; font-weight: 600; margin: 0 0 4px; }
.launchCard .row { margin-top: 12px; }
.launchCard label { display: block; font-size: 12px; color: var(--dsw-alias-label-tertiary); margin-bottom: 4px; }
.launchCard textarea { min-height: 96px; resize: vertical; }
.launchCard input[type='number'] { appearance: textfield; -moz-appearance: textfield; }
.launchCard input[type='number']::-webkit-inner-spin-button,
.launchCard input[type='number']::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
.launchCard .foot { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; }
/* 前置条件 chip 行（项目/图/起点分支）：一行三列排定不换行——项目/起点定宽、图占余宽；
 * flex-wrap 的自然换行会把第三个 chip 挤到第二行（浏览器验收实锤），grid 列模板消歧 */
.launchChips { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px 12px; align-items: center; margin-top: 4px; }
.lchip { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.lchip .lchipTag { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.lchip select {
  width: auto; max-width: 100%; height: 28px; padding: 0 24px 0 10px;
  border-radius: 14px; font-size: 12.5px; cursor: pointer;
  background: var(--dsw-alias-bg-layer-3);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.lchip select:hover { background: var(--dsw-alias-button-floating-hover); }
.launchChips .lchip:nth-child(1) select { max-width: 150px; }
.launchChips .lchip:nth-child(2) { display: flex; min-width: 0; }
.launchChips .lchip:nth-child(2) select { flex: 1 1 0; min-width: 0; }
.launchChips .lchip:nth-child(3) select { max-width: 200px; }
/* 图配置面板（M26）：可视化 + 节点覆盖编辑 */
.launchGraphPanel {
  margin-top: 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
  background: var(--dsw-alias-bg-base); padding: 12px;
}
.launchGraphTitle { font-size: 12px; margin-bottom: 8px; }
.launchGraphFallback { padding: 8px 4px; font-size: 12.5px; }
.launchNodeCfg { margin-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 10px; container-type: inline-size; }
.launchNodeCfgHead { display: flex; gap: 10px; align-items: baseline; font-size: 13px; margin-bottom: 8px; }
/* 节点配置格：token 档位 + 自定义、时限数字 + 单位都是双控件，窄容器（弹窗 / 工作台内嵌）一行放不下四格 → 2×2，控件保持单行 */
.launchNodeCfgRow { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; }
@container (min-width: 640px) { .launchNodeCfgRow { grid-template-columns: 130px minmax(0, 1fr) 110px 150px 130px; } }
.launchVisionWarn { margin-top: 6px; font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.launchOvChips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; }
.launchOvChips:empty { display: none; }
.launchOvChipsLabel { font-size: 12px; }
.launchOvChip {
  display: inline-flex; align-items: center; gap: 4px; font-size: 12px;
  padding: 2px 4px 2px 10px; border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px; background: var(--dsw-alias-bg-layer-3);
}
.launchOvChip .launchOvX {
  border: none; background: none; color: var(--dsw-alias-label-tertiary);
  font-size: 13px; padding: 0 5px; cursor: pointer; line-height: 1;
}
.launchOvChip .launchOvX:hover { color: var(--dsw-alias-state-error-primary); }
.launchGraphFold { margin-top: 10px; }
.launchGraphFold summary { cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.launchGraphFold[open] summary { margin-bottom: 4px; }
/* 紧凑形态（工作台内嵌）：chip 行 + 任务 + 图配置折叠 + 单行底部（任务预算 + 发起） */
.launchCard.dashCompact .row { margin-top: 10px; }
.launchCard.dashCompact textarea { min-height: 56px; resize: vertical; }
.launchCard.dashCompact .launchChips { margin-top: 0; }
.launchCard.dashCompact .launchGraphPanel { margin-top: 8px; }
.launchCard.dashCompact .dashFoot { display: flex; align-items: center; gap: 14px; justify-content: flex-start; margin-top: 12px; }
.launchCard.dashCompact .dashFoot details { margin: 0; }
.launchCard.dashCompact .dashFoot .grow { flex: 1; }
.launchCard.dashCompact .launchStatus { margin-top: 8px; }
.launchCard details { margin-top: 10px; }
.launchCard details summary { color: var(--dsw-alias-label-tertiary); font-size: 12px; cursor: pointer; }
.launchStatus { margin-top: 10px; font-size: 12.5px; color: var(--dsw-alias-label-tertiary); }

/* ---- 添加项目弹层（目录浏览器；结构与 dsh web 添加工作区 DirectoryBrowser 同构） ---- */
.apMask {
  position: fixed; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}
.apCard {
  width: 680px; max-width: calc(100vw - 48px); max-height: calc(100vh - 80px);
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px;
}
.apCard h2 { font-size: 15px; font-weight: 600; margin: 18px 24px 2px; }
.apSub { margin: 0 24px 12px; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-tertiary); }
/* 「位置」行：主目录 + 可达盘符（Windows 多盘符才占位；POSIX 无盘符 → apDrivesEmpty 整行隐藏） */
.apDrives {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  padding: 0 24px 10px;
}
.apDrives.apDrivesEmpty { display: none; }
/* 副标题里的盘符提示：单独一行（空 = 无盘符平台，不占行） */
.apDrivesHint:not(:empty) { display: block; margin-top: 2px; }
.apDrivesLabel { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin-right: 2px; }
button.apDrive {
  height: 24px; padding: 0 9px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px;
  background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12.5px;
}
button.apDrive:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
button.apDrive.cur { border-color: var(--dsw-static-deepseek-450); color: var(--dsw-static-deepseek-450); background: rgba(103, 158, 254, 0.12); }
button.apDrive:disabled { opacity: 0.55; cursor: default; }
/* 路径面包屑：当前目录链（点击回跳；末位禁点只是定位） */
.apCrumb {
  display: flex; align-items: center; flex-wrap: wrap; gap: 2px;
  padding: 8px 16px; border-top: 1px solid var(--dsw-alias-border-l1); border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-specific-sidebar-fill); font-size: 12.5px;
}
button.apCrumb {
  height: 24px; padding: 0 7px; border: none; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-secondary); font-size: 12.5px;
}
button.apCrumb:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
button.apCrumb.cur { color: var(--dsw-alias-label-tertiary); }
button.apCrumb.apCrumbTag { color: var(--dsw-alias-label-tertiary); }
button.apCrumb:disabled { opacity: 1; }
.apCrumbSep { color: var(--dsw-alias-label-tertiary); padding: 0 2px; }
/* Miller 双栏：选中目录右列出子目录；hairline 分隔 */
.apPanes { flex: 1; min-height: 240px; max-height: 330px; display: flex; align-items: stretch; }
.apPane { flex: 1; min-width: 0; overflow-y: auto; padding: 8px; }
.apDivider { flex: none; width: 1px; margin: 8px 0; background: var(--dsw-alias-border-l1); }
.apRow {
  display: flex; align-items: center; gap: 6px; width: 100%; height: 30px; padding: 0 8px;
  border: none; border-radius: 7px; background: transparent; text-align: left;
  color: var(--dsw-alias-label-primary); font-size: 13px; cursor: pointer;
}
.apRow:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.apRow.selected { background: var(--dsw-specific-sidebar-nav-item-active); }
.apRow:disabled { opacity: 0.55; cursor: default; }
.apRow svg { flex: none; color: var(--dsw-alias-label-tertiary); }
.apRow.selected svg { color: var(--dsw-static-deepseek-450); }
.apRowName { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.apRepo {
  flex: none; padding: 0 5px; border-radius: 5px; font-size: 10.5px; line-height: 16px;
  background: rgba(34, 197, 94, 0.16); color: var(--dsw-static-green-500);
}
.apRowChev { flex: none; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.apWait { padding: 16px 10px; color: var(--dsw-alias-label-tertiary); font-size: 12.5px; }
.apStatus { padding: 0 24px 8px; }
.apStatus .error { margin-top: 6px; }
/* 「已添加/需恢复」说明条（重复添加不是错误——绿边提示，归档态指向「恢复」动作，不复用红 error） */
.apStatus .apNote {
  margin-top: 6px; padding: 6px 10px; border-left: 2px solid var(--dsw-static-green-500);
  background: rgba(34, 197, 94, 0.08); border-radius: 0 8px 8px 0;
  color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 18px;
}
.apBusy { margin-top: 8px; font-size: 12.5px; color: var(--dsw-alias-label-tertiary); }
.apFoot { display: flex; align-items: center; gap: 8px; padding: 4px 24px 16px; }
.apFoot .grow { flex: 1; }
.apOpt {
  height: 28px; padding: 0 10px; border: none; border-radius: 7px; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 12px;
}
.apOpt:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.apOpt[aria-pressed='true'] {
  background: rgba(103, 158, 254, 0.14); color: var(--dsw-static-deepseek-450);
}
.apCancel { min-width: 64px; padding: 5px 14px; }
/* 形态切换（ADR-021）：本地目录（目录浏览器）/ Git URL（手填）——同 seg 形态词表 */
.apMode { display: flex; gap: 6px; margin: 10px 24px 8px; }
button.apModeBtn {
  height: 24px; padding: 0 11px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
  background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12.5px;
}
button.apModeBtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
button.apModeBtn.cur {
  border-color: var(--dsw-static-deepseek-450); color: var(--dsw-static-deepseek-450);
  background: rgba(103, 158, 254, 0.12);
}
button.apModeBtn:disabled { opacity: 0.55; cursor: default; }
/* 目录形态主体（面包屑 + 双栏包一层，URL 形态时整块隐藏） */
.apDirBody { flex: 1; min-height: 0; display: flex; flex-direction: column; }
/* URL 形态：手填输入 + slug 预览 + 登记信任提示（ADR-021 决策 3 的界面补偿） */
.apUrlPane { flex: 1; padding: 8px 24px 4px; display: flex; flex-direction: column; gap: 8px; }
.apUrlInput { width: 100%; height: 32px; padding: 0 10px; font-size: 13px; }
.apSlugLine { font-size: 12px; color: var(--dsw-alias-label-tertiary); min-height: 16px; }
.apTrust {
  padding: 7px 10px; border-left: 2px solid var(--dsw-alias-state-warn-primary); background: rgba(245, 158, 11, 0.08);
  border-radius: 0 8px 8px 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 17px;
}

/* ---- 欢迎页 / 图工坊占位 ---- */
.welcome { max-width: 620px; margin: 8vh auto 0; text-align: center; color: var(--dsw-alias-label-secondary); }
.welcome .glyph { display: block; width: 48px; height: 48px; margin: 0 auto; }
.welcome .glyph svg { display: block; width: 100%; height: 100%; }
.welcome h1 { font-size: 20px; font-weight: 600; color: var(--dsw-alias-label-primary); margin: 12px 0 6px; }
.welcome p { margin: 4px 0; }
.welcome code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 5px; padding: 1px 6px; }
.studio-note { max-width: 680px; }

/* ---- 亮色主题微调（token 换值在上层别名块，此处只补硬编码 400 档/投影的浅底可读性） ---- */
:root[data-theme='light'] button.primary { color: #fff; }
:root[data-theme='light'] .badge.b-green { color: rgb(22, 163, 74); }
:root[data-theme='light'] .badge.b-amber { color: rgb(180, 83, 9); }
:root[data-theme='light'] .badge.b-blue { color: rgb(29, 78, 216); }
:root[data-theme='light'] .dot.dot-run { background: rgb(37, 99, 235); }
/* 工具消息错误态（tool 行左缘 + 状态字） */
:root[data-theme='light'] .msg.tool.terr { border-left-color: rgb(207, 34, 46); }
:root[data-theme='light'] .msg.tool.terr .tstate { color: rgb(207, 34, 46); }
/* 抽屉投影：白纸底黑影太重，减淡 */
:root[data-theme='light'] .nodeDrawer { box-shadow: -12px 0 24px rgba(27, 27, 28, 0.12); }
/* 图工坊字段/按钮焦点光晕：浅底换深一档主操作蓝 */
:root[data-theme='light'] .studioCreate textarea:focus,
:root[data-theme='light'] .studioChat .composerBar textarea:focus {
  border-color: rgb(37, 99, 235); box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
}
:root[data-theme='light'] .studioCreate button.primary:focus-visible,
:root[data-theme='light'] .studioChat .composerBar button.primary:focus-visible,
:root[data-theme='light'] .studioCanvasHead button.primary:focus-visible {
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.3);
}

/* ---- 主题开关按钮 ---- */
.sbTheme { flex: none; }
/* 收起态（rail）56px 只容纳单钮，主题钮让位（展开态随时可切） */
.frame[data-collapsed] .sbTheme { display: none; }


/* =====================================================================
   重设计组件层（2026-12）：在原有结构规则之上统一视觉语言
   ===================================================================== */

/* ---- 通用 ---- */
/* 文本控件聚焦：边框加深 + 外圈已表达焦点，去掉键盘导航用的蓝色 outline（按钮/链接保留） */
input:focus-visible, textarea:focus-visible, select:focus-visible { outline: none; }
::selection { background: rgba(13, 13, 13, 0.12); }
:root[data-theme='dark'] ::selection { background: rgba(255, 255, 255, 0.18); }
h1, h2, h3, h4 { letter-spacing: -0.01em; }
.icon { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; flex: none; }
.icon svg { display: block; width: 100%; height: 100%; }
.icon-sm { width: 14px; height: 14px; }
.icon-lg { width: 18px; height: 18px; }

/* ---- 侧栏 ---- */
.frame { grid-template-columns: 264px 1fr; }
.sidebarCol { background: var(--dsw-specific-sidebar-fill); border-right: 1px solid var(--line); }
.sbRoot { padding: 10px 12px 12px; gap: 0; }
.sbLogoRow { height: 44px; padding: 0 2px; margin-bottom: 6px; justify-content: flex-start; gap: 2px; }
.sbBrand { gap: 9px; font-size: 14px; font-weight: 600; letter-spacing: -0.01em; color: var(--ink); }
.sbBrandMark { width: 20px; height: 20px; }
.sbIconButton { width: 30px; height: 30px; border-radius: var(--radius-sm); color: var(--ink-3); }
.sbIconButton:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--ink); }
.sbTheme { margin-left: 2px; }
.sbNewSession {
  height: 36px; margin: 2px 0 8px; padding: 0 12px; gap: 8px;
  border: 1px solid var(--line-2); border-radius: var(--radius-md);
  background: var(--surface); color: var(--ink); font-size: 13.5px; font-weight: 500;
  box-shadow: var(--shadow-sm); justify-content: flex-start;
}
.sbNewSession:hover { background: var(--surface-2); border-color: var(--line-2); }
.sbNewSession .icon { color: var(--ink-2); }
.wbSearch { position: relative; margin: 0 0 6px; }
.wbSearch .icon {
  position: absolute; left: 10px; top: 50%; transform: translateY(-50%);
  color: var(--ink-3); pointer-events: none; width: 15px; height: 15px;
}
.wbSearch input {
  height: 34px; padding: 0 10px 0 32px; border-radius: var(--radius-md);
  background: var(--surface); border-color: var(--line);
  font-size: 13px; color: var(--ink);
}
.wbSearch input::placeholder { color: var(--ink-3); }
.wbSearch input:focus { border-color: var(--ink-3); box-shadow: none; outline: none; }
.wbSearch kbd {
  position: absolute; top: 50%; right: 10px; transform: translateY(-50%);
  font: 11px var(--font-sans); color: var(--ink-3); pointer-events: none;
}
.wbSearch input:focus + kbd, .wbSearch input:not(:placeholder-shown) + kbd { display: none; }
.wbSearch { container-type: inline-size; flex: none; }
@container (max-width: 185px) { .wbSearch kbd { display: none; } }
.wbList .wbSessionRow.searchHit { height: auto; min-height: 34px; padding-block: 5px; }
.wbList .searchHit .title {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
  white-space: normal; overflow-wrap: anywhere;
}
.wbList .searchHit .time { display: none; }
.wbList mark { color: var(--ink); background: var(--warn-bg); font-weight: 600; border-radius: 3px; }
.wbList .wbEmpty { overflow-wrap: anywhere; }
.searchScope { margin-top: 6px; font-size: 11.5px; }
.wbRoot > [hidden] { display: none; }
.wbList { padding: 0 2px 16px 0; }
.wbGroupLabel {
  padding: 16px 10px 6px; font-size: 11px; line-height: 16px; font-weight: 600;
  letter-spacing: 0.02em; color: var(--ink-3);
}
.wbGroupHead { padding: 8px 2px 0; }
.wbGroupHead .wbGroupLabel { padding: 0 8px 4px; }
.wbGroupHead .wbAddProj { width: 26px; height: 26px; border-radius: var(--radius-sm); color: var(--ink-3); }
.wbProjectRow, .wbSessionRow, .wbStudioRow { border-radius: var(--radius-sm); padding: 0 10px; }
.wbProjectRow { height: 34px; font-size: 13.5px; font-weight: 500; }
.wbProjectRow .arrow { width: 14px; color: var(--ink-3); }
.wbProjectRow .count { font-size: 11.5px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.wbProjectRow .pname { font-weight: 500; }
.wbSessionRow { height: 34px; }
.wbSessionRow .title { font-size: 13.5px; line-height: 20px; margin: 0 8px 0 6px; }
.wbSessionRow .time { font-size: 11.5px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.wbSessionRow.selected { background: var(--dsw-specific-sidebar-nav-item-active); }
.wbSessionRow.selected .title { font-weight: 500; }
.wbStudioRow { height: 34px; font-size: 13.5px; color: var(--ink-2); }
.wbStudioRow .glyph { width: 18px; color: var(--ink-3); }
.wbStudioRow.selected { color: var(--ink); }
.wbStudioRow.selected .glyph { color: var(--ink); }
.wbEmpty { padding: 20px 12px; font-size: 12.5px; line-height: 20px; color: var(--ink-3); }
.wbHint { font-size: 12px; color: var(--ink-3); }
.sbFoot { padding: 10px 8px 2px; font-size: 11px; color: var(--ink-3); letter-spacing: 0.01em; }
/* 行内动作降级为悬停出现：常态只留对象，动作贴手 */
.wbRunAct, .wbProjActs { opacity: 0; transition: opacity var(--ds-transition-duration-fast) ease; }
.wbRunRowWrap:hover .wbRunAct,
.wbRunRowWrap:focus-within .wbRunAct,
.wbProjectRow:hover .wbProjActs,
.wbProjectRow:focus-within .wbProjActs { opacity: 1; }
.wbRunAct {
  height: 24px; min-width: 24px; padding: 0 6px; border-radius: var(--radius-xs);
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 12px; color: var(--ink-3);
}
.wbRunAct .icon { color: inherit; }
.wbRunAct:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--ink); }
.wbProjAct {
  height: 24px; min-width: 24px; padding: 0 5px; border-radius: var(--radius-xs);
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 12px; color: var(--ink-3);
}
.wbMoreRuns, .wbArchToggle { font-size: 12.5px; color: var(--ink-3); border-radius: var(--radius-sm); }
.wbMoreRuns:hover, .wbArchToggle:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--ink-2); }
.dot { width: 7px; height: 7px; background: var(--ink-3); }
.dot.dot-run { background: var(--info); animation: dot-pulse 2.4s ease-in-out infinite; }
.dot.dot-gate { background: var(--warn); }
.dot.dot-ok { background: var(--ok); }
.dot.dot-fail { background: var(--danger); border-radius: 1.5px; }

/* ---- 内容头与滚动区 ---- */
.contentHead {
  position: sticky; top: 0; z-index: 5;
  min-height: 56px; padding: 10px 28px;
  background: var(--dsw-alias-bg-base);
  border-bottom: 1px solid var(--line);
  gap: 12px;
}
.contentHead h1 { font-size: 17px; font-weight: 600; letter-spacing: -0.01em; }
.headTask { font-size: 13px; color: var(--ink-2); }
.headStatus { gap: 6px; }
.headActions { gap: 4px; min-width: 0; max-width: 100%; }
.headActions > button { max-width: min(380px, 50vw); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.headActions button { height: 32px; padding: 0 14px; font-size: 13px; font-weight: 500; }
.contentScroll { padding: 24px 32px 72px; }
.contentScroll > * + * { margin-top: 18px; }
.contentScroll h2 {
  font-size: 12px; font-weight: 600; letter-spacing: 0.02em; text-transform: none;
  color: var(--ink-3); margin: 0;
}
.kv { gap: 8px 14px; }

/* ---- 徽标 / 按钮 / 反馈 ---- */
.badge {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 9px; border-radius: 999px;
  font-size: 12px; line-height: 18px; font-weight: 500; white-space: nowrap;
  background: var(--surface-3); color: var(--ink-2);
}
.badge.b-green { background: var(--ok-bg); color: var(--ok); }
.badge.b-red { background: var(--danger-bg); color: var(--danger); }
.badge.b-amber { background: var(--warn-bg); color: var(--warn); }
.badge.b-blue { background: var(--info-bg); color: var(--info); }
.badge::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; opacity: 0.85; }
.badge:not(.b-green):not(.b-red):not(.b-amber):not(.b-blue)::before { display: none; }
button { height: 32px; padding: 0 14px; font-size: 13px; }
button.primary { font-weight: 500; }
.error {
  border: none; background: var(--danger-bg); color: var(--danger);
  border-radius: var(--radius-md); padding: 10px 14px; font-size: 13px;
}
.exitNote { padding: 8px 12px; border-radius: var(--radius-sm); background: var(--surface-2); }

/* ---- 卡片与表格 ---- */
.meta-block, details.fold, .gsvg-wrap, .instCard, .nodeInfoCard, .nodeParamCard, .dvView {
  border: 1px solid var(--line); border-radius: var(--radius-lg);
  background: var(--surface); box-shadow: none;
}
.meta-block, details.fold { padding: 14px 18px; }
details.fold > summary { font-size: 13px; font-weight: 500; color: var(--ink-2); }
details.fold > summary .muted { margin-left: 8px; font-weight: 400; }
.planningNote {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px;
  margin-top: 12px; font-size: 13px; line-height: 1.65; color: var(--ink-2); overflow-wrap: anywhere;
}
.planningNote details { flex: 1 1 14em; min-width: 0; }
.runDiagnostics { margin-top: 12px; font-size: 13px; line-height: 1.65; }
.planningNote summary, .runDiagnostics summary { cursor: pointer; width: fit-content; color: var(--ink-2); }
.planningNote summary:hover, .runDiagnostics summary:hover { color: var(--ink); }
.planningNote .muted { margin-top: 6px; font-size: 12px; }
.planningNote dl { max-width: 68ch; margin: 0; }
.planningNote dt { margin-top: 12px; font-weight: 500; color: var(--ink); }
.planningNote dd { margin: 2px 0 0; white-space: pre-wrap; }
table { font-size: 13px; }
th {
  padding: 8px 12px; font-size: 11.5px; font-weight: 600; letter-spacing: 0.01em;
  color: var(--ink-3); border-bottom: 1px solid var(--line); white-space: nowrap;
}
td { padding: 9px 12px; border-bottom: 1px solid var(--line); }
tbody tr:hover td { background: var(--surface-2); }
pre {
  border: 1px solid var(--line); border-radius: var(--radius-md);
  background: var(--dsw-alias-markdown-code-block); padding: 12px 16px;
  font-family: var(--font-mono); font-size: 12.5px; line-height: 1.6;
}
.taskBlock { margin: 0; }
.taskBlock summary { width: fit-content; cursor: pointer; color: var(--ink-2); font-size: 13px; }
.taskBlock summary + .task-quote { margin-top: 8px; }
.taskBlockLabel { font-size: 11px; font-weight: 600; letter-spacing: 0.03em; color: var(--ink-3); padding: 0; margin-bottom: 4px; }
.task-quote {
  overflow-wrap: anywhere; font-size: 15px; line-height: 1.65;
  color: var(--ink); white-space: pre-wrap;
}

/* ---- 工作台：composer-first ---- */
.contentScroll.dashScroll { padding: 0 32px 72px; }
.dashCol { max-width: 768px; margin: 0 auto; padding-top: clamp(40px, 9vh, 104px); }
.dashCol > * + * { margin-top: 20px; }
.dashGreeting { margin: 0 0 4px; }
.dashGreeting h1 { margin: 0; font-size: 28px; line-height: 1.25; font-weight: 600; letter-spacing: -0.02em; color: var(--ink); }
.dashGreeting p { margin: 8px 0 0; font-size: 14px; color: var(--ink-3); }
.dashLaunch { max-width: none; }
.dashLaunch .launchCard {
  width: auto; max-width: none; padding: 14px 14px 10px;
  border: 1px solid var(--line-2); border-radius: var(--radius-2xl);
  background: var(--surface); box-shadow: var(--shadow-sm);
  transition: border-color var(--ds-transition-duration-fast) ease, box-shadow var(--ds-transition-duration-fast) ease;
}
.dashLaunch .launchCard:focus-within { border-color: var(--ink-3); box-shadow: 0 0 0 3px var(--focus-ring); }
.dashLaunch .launchCard textarea {
  border: none; background: transparent; box-shadow: none !important;
  padding: 6px 6px 4px; min-height: 92px; resize: vertical;
  font-size: 15px; line-height: 1.6; color: var(--ink);
}
.dashLaunch .launchCard textarea::placeholder { color: var(--ink-3); }
.launchChips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 4px 0; }
.lchip {
  display: inline-flex; align-items: center; gap: 4px;
  height: 28px; padding: 0 10px; border-radius: 999px;
  background: var(--surface-2); border: 1px solid var(--line);
  font-size: 12px; color: var(--ink-2);
}
.lchipTag { color: var(--ink-3); font-size: 11.5px; }
.lchip select {
  width: auto; max-width: 220px; border: none; background: transparent;
  padding: 0 16px 0 0; font-size: 12px; color: var(--ink);
  appearance: none; -webkit-appearance: none; cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%238a8a86' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 2px center;
}
.lchip select:focus { box-shadow: none; }
.lchip:focus-within { border-color: var(--ink-3); }
.lchip select { field-sizing: content; }
.launchChips .lchip:nth-child(2) select { flex: 0 1 auto; }
.lchip select option { background: var(--surface); color: var(--ink); }
.dashFoot { margin-top: 8px; padding: 0 4px; }
.dashFoot .grow { flex: 1; }
.dashFoot summary { font-size: 12px; color: var(--ink-3); cursor: pointer; user-select: none; }
.dashFoot button.primary { height: 34px; padding: 0 18px; border-radius: var(--radius-md); font-size: 13.5px; }
.launchGraphFold { margin-top: 8px; border-top: 1px solid var(--line); padding-top: 8px; }
.launchGraphFold > summary { font-size: 12px; color: var(--ink-3); }
.launchStatus { font-size: 12.5px; }
.dashSection { margin-top: 0; }
.dashSection h2 {
  font-size: 11.5px; font-weight: 600; letter-spacing: 0.03em;
  color: var(--ink-3); margin: 0 0 6px; padding: 0 4px;
}
.dashRow {
  height: 46px; padding: 0 12px; gap: 10px; border-radius: var(--radius-md);
  border: 1px solid transparent;
}
.dashRow:hover { background: var(--surface-2); border-color: var(--line); }
.dashRow .slot { width: 14px; }
.dashRowMain { gap: 8px; }
.dashRowMain .title { font-size: 14px; color: var(--ink); }
.dashRowMain .meta { font-size: 12px; color: var(--ink-3); }
.dashRow .time { font-size: 12px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.dashRowActions { gap: 6px; }
.dashRowActions button { height: 28px; padding: 0 12px; font-size: 12.5px; }
.dashMore { height: 32px; font-size: 12.5px; color: var(--ink-3); }
.dashHint { max-width: none; margin-top: 0; font-size: 12.5px; }
.welcome { max-width: 560px; margin: 12vh auto 0; }
.welcome h1 { font-size: 26px; letter-spacing: -0.02em; }
.welcome p { font-size: 14px; line-height: 1.65; }

/* ---- run 详情 ---- */
.runBody { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
.runBody > :empty { display: none; }
.runBody > .runArchBar, .runBody .exitNote { margin-bottom: 0; }
.runBody > .runHistory { background: none; border: 0; border-top: 1px solid var(--line); border-radius: 0; padding: 16px 0; }
.runBody > .runHistory > summary { color: var(--ink-2); width: fit-content; }
.headTask[hidden] + .sep { display: none; }
.contentHead .headMain { min-width: 0; max-width: min(100%, 62ch); display: flex; flex-direction: column; gap: 1px; }
.contentHead .headMain h1 { font-family: var(--font-mono); font-size: 15px; letter-spacing: 0; }
.contentHead .headMain .headMeta { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--ink-3); }
.contentHead .headMain .headMeta .mono { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; }
.contentHead .headMain .headMeta .headRuntime { flex: 0 0 auto; white-space: nowrap; }
.headStatus .badge { font-size: 11.5px; }
.runConclusion {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 9px 14px; border-radius: var(--radius-md);
  background: var(--warn-bg); border-left: 3px solid var(--warn);
  font-size: 13px; line-height: 20px; color: var(--ink-2);
}
.runConclusion:has(.b-red) { background: var(--danger-bg); border-left-color: var(--danger); }
.runConclusion .badge { flex: none; background: transparent; padding-left: 0; }
.integrationChips { font-size: 13px; }
.integrationChips a.badge:hover { filter: none; background: var(--surface-3); color: var(--ink); }
.gsvg-wrap { padding: 12px 16px 14px; background: var(--surface-2); }
.glegend { gap: 8px 18px; }
.instCard { padding: 14px 16px; }
.instCard + .instCard { margin-top: 8px; }
.nodeInfoCard { padding: 14px 18px; display: flex; flex-direction: column; gap: 6px; }
.nodeInfoCard .kv {
  margin: 0; display: grid; grid-template-columns: 40px minmax(0, 1fr);
  gap: 0 10px; align-items: baseline;
}
.nodeInfoCard .kv > .muted:first-child { font-size: 12px; font-weight: 500; color: var(--ink-3); }
.nodeInfoCard .kv > :nth-child(2) { min-width: 0; font-size: 13px; line-height: 20px; color: var(--ink); }
.nodeInfoCard .kv > .muted:nth-child(2) { color: var(--ink-3); }
.nodeInfoCard .nodeInfoHead { display: flex; flex-wrap: wrap; gap: 6px 8px; margin-bottom: 2px; }
.nodeInfoCard .nodeInfoHead .mono { font-weight: 600; font-size: 13px; color: var(--ink); }
.nodeInfoCard .nodeInfoDesc { display: block; font-size: 13.5px; line-height: 1.65; color: var(--ink); margin: 0 0 4px; }
.nodeInfoCard .nodeInfoLines div { line-height: 20px; }
.nodeInfoCard .nodeInfoCompletion { margin-top: 4px; }
.nodeInfoCard .nodeInfoCompletion summary { font-size: 12px; color: var(--ink-3); cursor: pointer; user-select: none; }
.nodeInfoCard .nodeInfoCompletion pre { margin-top: 6px; }

/* ---- 正文小节标题 + 制品卡 ---- */
.secHead { display: flex; align-items: baseline; gap: 12px; min-width: 0; }
.secHead h2 { flex: none; }
.secHead .artsRef { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.art-tree { display: flex; flex-direction: column; gap: 10px; }
.artGroup {
  border: 1px solid var(--line); border-radius: var(--radius-lg);
  background: var(--surface); overflow: hidden;
}
.artGroupHead { display: flex; align-items: center; gap: 8px; padding: 10px 14px 4px; }
.artGroupHead .artInst { font-size: 13px; font-weight: 600; color: var(--ink); }
.artGroupHead .badge { font-size: 11px; }
.artGroupHead .artCount { margin-left: auto; font-size: 11.5px; }
.artInputs { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; padding: 2px 14px 8px; border-bottom: 1px solid var(--line); }
.artInputsLabel { font-size: 11px; font-weight: 600; letter-spacing: 0.02em; color: var(--ink-3); margin-right: 2px; }
.artInput { font-size: 11.5px; padding: 1px 7px; border-radius: var(--radius-xs); background: var(--surface-2); color: var(--ink-2); }
.artFiles { display: flex; flex-direction: column; }
.art-item {
  display: flex; align-items: center; gap: 8px; padding: 6px 14px;
  cursor: pointer; color: var(--ink-2); font-size: 12.5px; line-height: 18px;
}
.art-item .icon { color: var(--ink-3); }
.art-item::before { content: none; }
.statusRow .smain { display: inline-flex; align-items: center; gap: 4px; }
.art-item:hover { background: var(--surface-2); color: var(--ink); }
.art-item.open { background: var(--surface-2); color: var(--ink); font-weight: 500; }
.art-item.open .icon { color: var(--ink); }
.artFileName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.artView { border-top: 1px solid var(--line); padding: 10px 14px 14px; background: var(--surface-2); }
.artView pre { background: var(--surface); }
.artView .kv { margin: 0 0 8px !important; }

/* ---- run 元信息：任务 → 摘要栅格 → 状态卡 ---- */
.runMeta > * + * { margin-top: 12px; }
.statusPanel {
  border: 1px solid var(--line); border-radius: var(--radius-lg);
  background: var(--surface); overflow: hidden;
}
.statusRow { display: flex; align-items: flex-start; gap: 14px; padding: 10px 16px; border-top: 1px solid var(--line); font-size: 13px; }
.statusRow:first-child { border-top: none; }
.statusRow .slabel {
  flex: none; width: 36px; padding-top: 2px;
  font-size: 11.5px; font-weight: 600; letter-spacing: 0.02em; color: var(--ink-3);
}
.statusRow .sbody { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; min-width: 0; color: var(--ink-2); line-height: 20px; }
.statusRow .swhy { min-width: 0; }
.statusRow .smain { font-size: 12px; color: var(--ink-3); }
.statusRow button { height: 26px; padding: 0 10px; font-size: 12px; }

.statusRow .revisionHistory[open] { flex-basis: 100%; }

/* ---- 节点参数「人话单位」控件（paramControls）：token 档位 + 自定义（tokens，右侧即时缩写）、时限数字 + 单位；
   只管结构，尺寸 / 边框跟随所在面（run 页设置行 / 发起面板单元格）；窄格放不下时自定义行自动换行 ---- */
.pField { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; min-width: 0; }
.pField > select { flex: 1 1 88px; min-width: 0; }
.pToken > input { flex: 0 0 96px; width: 96px; }
.pToken > input[hidden] { display: none; }
.pTime > input { flex: 1 1 56px; min-width: 0; width: auto; }
.pTime > select { flex: 0 0 80px; width: auto; }

/* ---- 节点抽屉「参数」卡（ADR-038）：点节点即改本节点参数——紧凑设置行（左标签右控件，与契约卡 kv 同节奏，28px 行高）；
   控件常态无边框、悬停 / 聚焦才显形；有覆盖的控件转信息色（与图上 .gparam、「已调整」徽标同一语言）；默认值写进占位符 ---- */
.nodeParamCard { padding: 12px 16px; margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.nodeDrawer > .nodeParamCard { margin-top: 12px; }
.nodeParamCard .npHead { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 20px; }
.nodeParamCard .npHead .mono { font-weight: 600; font-size: 13px; color: var(--ink); }
.nodeParamCard .npHead .badge { font-size: 11px; line-height: 16px; padding: 0 7px; }
.nodeParamCard .npHead .npHint { font-size: 12px; color: var(--ink-3); }
.nodeParamCard .npRows { display: flex; flex-direction: column; gap: 2px; }
.nodeParamCard .npRow { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 8px; align-items: center; min-height: 28px; }
.nodeParamCard .npLabel { font-size: 12px; font-weight: 500; color: var(--ink-3); transition: color var(--ds-transition-duration-fast) ease; }
.nodeParamCard .npRow:hover .npLabel { color: var(--ink-2); }
.nodeParamCard .npRow:focus-within .npLabel { color: var(--ink); }
.nodeParamCard .npRow select,
.nodeParamCard .npRow input {
  height: 28px; padding: 0 8px; font-size: 13px;
  background-color: transparent; border: 1px solid transparent; border-radius: var(--radius-xs);
  transition: background-color var(--ds-transition-duration-fast) ease, border-color var(--ds-transition-duration-fast) ease;
}
.nodeParamCard .npRow :is(select, input):hover { background-color: var(--surface-2); border-color: var(--line-2); }
.nodeParamCard .npRow :is(select, input):focus { background-color: var(--surface); }
.nodeParamCard .npRow .npOver { background-color: var(--info-bg); border-radius: var(--radius-xs); }
.nodeParamCard .npRow .npOver,
.nodeParamCard .npRow .npOver :is(select, input) { color: var(--info); font-weight: 500; }
.nodeParamCard .npRow :is(select.npDefault, .pDefault > select) { color: var(--ink-2); }
.nodeParamCard .npRow :is(select.npDefault, .pDefault > select):is(:hover, :focus) { color: var(--ink); }
.nodeParamCard .npRow input::placeholder { color: var(--ink-2); opacity: 1; }
.nodeParamCard .npRow input[type='number'] { appearance: textfield; -moz-appearance: textfield; }
.nodeParamCard .npRow input[type='number']::-webkit-inner-spin-button,
.nodeParamCard .npRow input[type='number']::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
.nodeParamCard .npRow select {
  appearance: none; -webkit-appearance: none; padding-right: 22px; cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%238a8a86' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 6px center;
}
.nodeParamCard .npFoot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; }
.nodeParamCard .npFoot button { flex: none; height: 28px; padding: 0 14px; font-size: 12.5px; border-radius: var(--radius-xs); }
/* 无改动时「应用」退成灰字（不是半透明框）：有事才亮 */
.nodeParamCard .npFoot button:disabled { border-color: transparent; background: transparent; color: var(--ink-3); opacity: 1; }
.nodeParamCard .npNote { flex: 1 1 180px; min-width: 0; font-size: 11.5px; line-height: 18px; color: var(--ink-3); }
.nodeParamCard .npNote.p-ok { color: var(--ok); }
.nodeParamCard .npNote.p-bad { color: var(--danger); }
.nodeParamCard .npNote.p-wait { color: var(--warn); }
.nodeParamCard.npBlocked { gap: 4px; }
/* ---- 触屏：无 hover，行内动作常态可见 ---- */
@media (hover: none) {
  .wbRunAct, .wbProjActs { opacity: 1; }
}

/* ---- 图库 ---- */
.contentScroll > div:empty { display: none; }
.contentScroll.libraryScroll { container-type: inline-size; padding-bottom: 24px; }
.gLib {
  max-width: 1180px; margin: 0 auto; display: grid; align-items: start; gap: 20px;
  /* 常用三步图原宽 696px，先给画布留出容纳整张图的空间。 */
  grid-template-columns: clamp(228px, 100% - 718px, 310px) minmax(0, 1fr);
}
.gLibList, .gLibPreview { min-width: 0; max-height: calc(100dvh - 112px); overflow-y: auto; }
.gLibList { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 2px; }
.gLibList .wbArchToggle { position: sticky; top: 0; z-index: 1; background: var(--surface); }
.gLibRow {
  min-width: 0; display: flex; align-items: center; padding-right: 6px;
  border-radius: var(--radius-lg); border: 1px solid transparent;
}
.gLibRow:hover { background: var(--surface-2); }
.gLibRow:has([aria-pressed="true"]) { background: var(--surface-2); border-color: var(--line-2); }
.gLibPick {
  flex: 1; min-width: 0; height: auto; padding: 10px 6px 10px 12px;
  text-align: left; background: transparent; border: none; color: var(--ink);
}
.gLibPick:focus-visible { outline-offset: -2px; }
.gLibPick:hover:not(:disabled) { background: transparent; }
.gLibPurpose {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  overflow-wrap: anywhere; font-size: 13.5px; line-height: 20px; white-space: normal;
}
.gLibIdentity { white-space: nowrap; display: flex; gap: 8px; align-items: center; line-height: 17px; font-size: 12px; }
.gLibIdentity .mono { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gLibPurpose + .gLibIdentity { margin-top: 5px; color: var(--ink-2); }
.gLibRow .wbProjAct { flex: none; }
.gLibPreview { padding: 8px 0 12px; overflow-wrap: anywhere; }
.gLibHead { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.gLibHead h2 { color: var(--ink-2); font-size: 13px; letter-spacing: 0; }
.gLibHead button { border-radius: 999px; }
.gLibDesc { color: var(--ink); font-size: 16px; font-weight: 500; line-height: 1.6; margin: 14px 0; white-space: pre-wrap; }
.gLibPreview .gsvg-wrap { margin-top: 16px; padding: 24px 0; }
.gLibPreview .gNodeHint { text-align: center; margin-top: 12px; color: var(--ink-2); }
@container (max-width: 660px) {
  .gLib { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .gLibList { max-height: 32dvh; }
  .gLibPreview { max-height: none; }
}

/* ---- 图工坊 ---- */
.studioHome { max-width: 720px; margin: 0 auto; padding-top: clamp(24px, 6vh, 64px); }
.studioIntro h1 { font-size: 26px; letter-spacing: -0.02em; margin: 0; }
.studioIntro p { font-size: 14px; line-height: 1.65; color: var(--ink-3); }
.studioCreate {
  border: 1px solid var(--line-2); border-radius: var(--radius-2xl);
  background: var(--surface); padding: 14px 14px 10px; box-shadow: var(--shadow-sm);
}
.studioCreate:focus-within { border-color: var(--ink-3); box-shadow: 0 0 0 3px var(--focus-ring); }
.studioCreate textarea {
  border: none; background: transparent; box-shadow: none !important;
  padding: 6px; min-height: 96px; resize: vertical; font-size: 15px; line-height: 1.6;
}
.studioCreate textarea::placeholder { color: var(--ink-3); }
.studioCreateFoot { display: flex; align-items: center; justify-content: flex-end; padding: 8px 4px 2px; }
.studioChat { border-left: 1px solid var(--line); }
.studioChatMeta { font-size: 11.5px; color: var(--ink-3); }
.composerBar textarea { border: 1px solid var(--line-2); border-radius: var(--radius-xl); background: var(--surface); font-size: 14px; }
.composerBar button.primary { border-radius: 999px; }
.studioRow { border-radius: var(--radius-md); }
.studioRow:hover { background: var(--surface-2); }

/* ---- 添加项目弹层：与发起弹层同一视觉语言 ---- */
.apMask { background: rgba(13, 13, 13, 0.32); }
:root[data-theme='dark'] .apMask { background: rgba(0, 0, 0, 0.5); }
.apCard {
  border: 1px solid var(--line); border-radius: var(--radius-2xl);
  background: var(--surface); box-shadow: var(--shadow-lg);
}
.apCard h2 { font-size: 18px; font-weight: 600; color: var(--ink); margin: 22px 24px 6px; }
.apSub { margin: 0 24px 12px; font-size: 13px; line-height: 20px; color: var(--ink-3); }
.apMode { gap: 4px; margin: 12px 24px 10px; }
button.apModeBtn { height: 30px; padding: 0 12px; border-radius: var(--radius-md); border: none; background: transparent; color: var(--ink-3); font-size: 12.5px; font-weight: 500; }
button.apModeBtn:hover:not(:disabled) { background: var(--surface-2); color: var(--ink); }
button.apModeBtn.cur { background: var(--surface-2); color: var(--ink); box-shadow: inset 0 0 0 1px var(--line-2); }
.apDrives { padding: 0 24px; }
button.apDrive { border-radius: var(--radius-md); }
button.apDrive.cur { border-color: var(--line-2); color: var(--ink); background: var(--surface-2); }
.apCrumb { font-size: 13px; }
button.apCrumb { border-radius: var(--radius-sm); }
.apRow { border-radius: var(--radius-sm); font-size: 13px; }
.apRow.selected { background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line-2); }
.apRow.selected svg { color: var(--ink); }
.apRepo { background: var(--surface-3); color: var(--ink-2); border-radius: 999px; padding: 0 7px; font-size: 10.5px; }
.apUrlInput { border-radius: var(--radius-md); background: var(--surface); border-color: var(--line-2); }
.apFoot { padding: 8px 24px 18px; }
.apOpt { border-radius: var(--radius-sm); font-size: 12.5px; }

/* ---- 发起弹层 ---- */
.retryDialog { border: none; border-radius: var(--radius-2xl); padding: 0; background: var(--surface); color: var(--ink); }
.retryDialog::backdrop { background: rgba(0, 0, 0, 0.34); }
.baseHint:not(:empty) { margin-top: 8px; font-size: 13px; color: var(--warn); }
.launchNotice:not(:empty) {
  margin: 10px 4px 0; padding-top: 10px; border-top: 1px solid var(--line);
  color: var(--ink-2); font-size: 13px; line-height: 1.6;
}
.setupLine { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
.isBlock .setupLine span { color: var(--warn); font-weight: 500; }
.setupLine button.setupRetry {
  margin-left: auto; background: none; color: var(--ink-2); border: 0; box-shadow: none;
  padding: 0 2px; height: auto; font-size: 12px; text-decoration: underline; text-underline-offset: 3px;
}
.launchNotice .setupDetails { margin: 4px 0 0; }
.launchNotice, .setupDetails, .launchStatus { overflow-wrap: anywhere; }
.launchStatus .setupError { white-space: pre-wrap; }
.setupDetails[open] { width: 100%; }
.setupDetails > summary, .launchCard .setupDetails > summary {
  cursor: pointer; color: var(--ink-2); font-size: 13px; font-weight: 500; width: fit-content;
}
.setupDetails p { margin: 8px 0; max-width: 64ch; }
.setupCommand { display: flex; align-items: center; gap: 10px; max-width: 560px; background: var(--surface-2); padding: 6px 10px; border-radius: var(--radius-md); }
.setupCommand code { user-select: all; color: var(--ink); }
.setupCommand button { flex: none; margin-left: auto; height: 26px; font-size: 12px; padding: 0 8px; }
.launchMask { background: rgba(13, 13, 13, 0.32); }
:root[data-theme='dark'] .launchMask { background: rgba(0, 0, 0, 0.5); }
.launchCard {
  width: 680px; max-width: calc(100vw - 48px); max-height: 85vh; overflow-y: auto;
  padding: 24px; border: 1px solid var(--line); border-radius: var(--radius-2xl);
  background: var(--surface); box-shadow: var(--shadow-lg);
}
.launchCard h2 { font-size: 18px; font-weight: 600; color: var(--ink); margin: 0 0 12px; }
.launchCard .row textarea { min-height: 110px; font-size: 15px; line-height: 1.6; }
.launchCard .foot { margin-top: 14px; }

/* ---- 节点会话 ---- */
.sessionChat { max-width: 780px; margin: 0 auto; }
.msg.user .mbody { background: var(--dsw-specific-bubble); border-radius: 16px; padding: 10px 14px; }
.msg.assistant .mbody { font-size: 14.5px; line-height: 1.7; }
.msg .meta { font-size: 11.5px; color: var(--ink-3); }

/* ---- 空态 ---- */
.empty, .wbEmpty { color: var(--ink-3); }
.empty { padding: 48px 16px; text-align: center; font-size: 13px; line-height: 1.7; }

/* ---- 多模态输入与附件（ADR-039） ---- */
.composer {
  border: 1px solid var(--line-2); border-radius: 20px; padding: 8px 10px 7px;
  background: var(--surface); box-shadow: 0 1px 2px rgb(0 0 0 / 3%);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.composer:focus-within { border-color: var(--brand-node); box-shadow: 0 0 0 3px color-mix(in srgb, var(--brand-node) 12%, transparent); }
.composer.isDragging { border-style: dashed; border-color: var(--brand-node); background: var(--surface-2); }
.composerText { position: relative; }
.composerInput, .launchCard .row textarea.composerInput {
  display: block; width: 100%; min-height: 76px; max-height: 380px; padding: 9px 6px 7px;
  border: 0; outline: 0; box-shadow: none; background: transparent; resize: none;
  color: var(--ink); font-size: 15px; line-height: 1.65; overflow-y: auto;
}
.composer.isCompact .composerInput { min-height: 64px; max-height: 240px; }
.composer .composerInput.isExpanded, .composer.isCompact .composerInput.isExpanded,
.launchCard .row textarea.composerInput.isExpanded { max-height: none; }
.composerInput::placeholder { color: var(--ink-3); }
.composerInput:disabled { opacity: 0.72; }
.composerExpand { position: absolute; right: 4px; bottom: 2px; height: 22px; padding: 0 8px; font-size: 11px; border-radius: 999px; background: var(--surface); }
.composerFoot { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 2px 2px 0; }
.composerFoot .grow { flex: 1; }
.attachmentAdd { width: 32px; height: 32px; padding: 0; display: inline-grid; place-items: center; border-radius: 50%; }
.attachmentAdd .icon { width: 18px; height: 18px; }
.attachmentAdd:hover:not(:disabled) { background: var(--surface-2); }
.composerSend { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: 72px; height: 34px; padding: 0 15px; border-radius: 999px; }
.composerSend:disabled { opacity: 0.48; }
.attachmentSummary { color: var(--ink-3); font-size: 11.5px; overflow-wrap: anywhere; }
.attachments { min-width: 0; }
.attachmentList[hidden], .attachmentUploadProgress[hidden], .attachmentNotice[hidden] { display: none; }
.attachmentList { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 8px; padding: 4px 2px 9px; max-height: 300px; overflow-y: auto; }
.attachmentCard {
  position: relative; display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 9px;
  min-width: 0; padding: 9px; border: 1px solid var(--line); border-radius: 14px;
  background: var(--surface-2); overflow: hidden;
}
.attachmentCard.isReused { border-left: 3px solid var(--brand-node); }
.attachmentCard.isMissing { border-color: var(--danger); }
.attachmentList > .attachmentCard > img, .attachmentList > .attachmentCard > .attachmentType {
  width: 52px; height: 52px; border-radius: 10px; object-fit: cover; background: var(--surface);
}
.attachmentType { display: inline-grid; place-items: center; color: var(--ink-2); font-size: 10px; font-weight: 700; letter-spacing: 0.03em; }
.attachmentContent { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.attachmentName, .launchCard .attachmentName {
  width: 100%; min-width: 0; height: 23px; padding: 1px 3px; border: 0; border-radius: 5px;
  box-shadow: none; background: transparent; color: var(--ink); font-size: 12.5px; font-weight: 600;
  text-overflow: ellipsis;
}
.attachmentName:hover:not(:disabled), .attachmentNote:hover:not(:disabled) { background: var(--surface); }
.attachmentMeta { display: flex; flex-wrap: wrap; gap: 2px 8px; color: var(--ink-3); font-size: 10px; overflow-wrap: anywhere; }
.attachmentNote, .launchCard .attachmentNote {
  width: 100%; min-width: 0; height: 23px; padding: 1px 3px; border: 0; border-radius: 5px;
  box-shadow: none; background: transparent; color: var(--ink-2); font-size: 11px; text-overflow: ellipsis;
}
.attachmentControls { grid-column: 1 / -1; display: flex; align-items: center; gap: 1px; min-width: 0; padding-top: 4px; border-top: 1px solid var(--line); }
.attachmentState { margin-right: auto; color: var(--ink-3); font-size: 10px; overflow-wrap: anywhere; }
.isMissing .attachmentState { color: var(--danger); }
.attachmentAction {
  flex: none; width: 26px; height: 26px; padding: 0; display: inline-grid; place-items: center;
  border: 0; border-radius: 7px; box-shadow: none; background: transparent; color: var(--ink-2); text-decoration: none;
}
.attachmentAction:hover { background: var(--surface); color: var(--ink); }
.attachmentUploadProgress { display: grid; grid-template-columns: minmax(80px, 1fr) auto; align-items: center; gap: 10px; padding: 5px 3px 9px; }
.attachmentProgress { width: 100%; height: 4px; accent-color: var(--brand-node); }
.attachmentProgressLabel { color: var(--ink-3); font-size: 10.5px; white-space: nowrap; }
.attachmentNotice { display: grid; gap: 3px; padding: 3px 3px 8px; font-size: 11.5px; }
.attachmentStorageWarning { color: var(--warn); }
.inputVisionNote { flex-basis: 100%; color: var(--ink-2); }
.launchNotice.isBlock .inputVisionNote { color: var(--warn); font-weight: 500; }
.attachmentPreview { width: min(900px, calc(100vw - 28px)); max-height: 90vh; padding: 0; border: 1px solid var(--line); border-radius: 18px; background: var(--surface); color: var(--ink); box-shadow: var(--shadow-lg); overflow: hidden; }
.attachmentPreview::backdrop { background: rgb(0 0 0 / 48%); }
.attachmentPreviewHead { display: flex; align-items: flex-start; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.attachmentPreviewHead > div { min-width: 0; flex: 1; }
.attachmentPreviewHead strong { display: block; font-size: 14px; }
.attachmentPreviewClose { flex: none; width: 30px; height: 30px; padding: 0; display: grid; place-items: center; border: 0; box-shadow: none; background: transparent; color: var(--ink-2); }
.attachmentPreviewBody { padding: 18px; overflow-y: auto; max-height: calc(90vh - 135px); background: var(--surface-2); }
.attachmentPreviewBody > img { display: block; max-width: 100%; max-height: 65vh; margin: 0 auto; object-fit: contain; }
.attachmentTextPreview { margin: 0; padding: 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.65 var(--font-mono, monospace); }
.attachmentNoPreview { display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 150px; color: var(--ink-2); }
.attachmentFilePreview { width: 32px; height: 32px; }
.attachmentPreviewNote { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--line); color: var(--ink-2); white-space: pre-wrap; }
.attachmentPreviewActions { display: flex; justify-content: flex-end; padding: 10px 14px; border-top: 1px solid var(--line); }
.attachmentPreviewActions:empty { display: none; }
.runAttachments { margin: 16px 0; padding: 14px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); }
.runAttachmentsHead { display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px; }
.runAttachmentsHead h3 { margin: 0; font-size: 13px; font-weight: 600; }
.runAttachmentsHead .muted { margin-left: auto; font-size: 11px; }
.runAttachments .attachmentList { max-height: none; overflow: visible; padding: 0; }
.attachmentCard.isStored { grid-template-columns: auto 52px minmax(0, 1fr); }
.attachmentOrder { align-self: center; color: var(--ink-3); font-size: 10px; font-variant-numeric: tabular-nums; }
.attachmentStoredName { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
.attachmentStoredNote { color: var(--ink-2); font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; }
.retryDialog { width: min(760px, calc(100vw - 24px)); max-width: none; max-height: 90vh; }
.retryDialog .launchCard { width: 100%; max-width: none; max-height: 88vh; border: 0; box-shadow: none; padding: 20px; }
@media (max-width: 620px) {
  .launchCard { max-width: calc(100vw - 20px); padding: 16px; border-radius: 18px; }
  .composer { padding: 6px 7px 6px; border-radius: 17px; }
  .attachmentSummary { max-width: 150px; }
  .attachmentList { grid-template-columns: 1fr; max-height: 250px; }
  .attachmentCard.isStored { grid-template-columns: auto 46px minmax(0, 1fr); }
  .attachmentList > .attachmentCard > img, .attachmentList > .attachmentCard > .attachmentType { width: 46px; height: 46px; }
  .composerSend { min-width: 64px; padding: 0 12px; }
  .attachmentPreviewBody { padding: 10px; }
  .attachmentPreviewHead { padding: 12px; }
  .runAttachments { padding: 10px; }
}
@media (pointer: coarse) {
  .attachmentAction { width: 34px; height: 34px; }
  .attachmentAdd { width: 38px; height: 38px; }
  .attachmentName, .attachmentNote { font-size: 16px; }
}
.attachmentAction:focus-visible, .attachmentAdd:focus-visible, .composerExpand:focus-visible, .attachmentPreviewClose:focus-visible { outline: 2px solid var(--brand-node); outline-offset: 2px; }

/* ---- 动效 ---- */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
}
`;
