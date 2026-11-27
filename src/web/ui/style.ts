/**
 * 全量样式（TS 注入 <style>，零额外 loader）。
 * 设计 token 与壳层结构移植自 deepseek-harness（MIT，Copyright (c) 2026 DeepSeek）：
 * ui-theme/styles/design-platform.css（静态色板 + 暗色别名层）、ui-layout/AppFrame.module.css、
 * ui-sidebar/SidebarRoot.module.css、ui-workspace/{WorkspaceBrowser,rows/Rows}.module.css。
 * 「一致」= 结构与交互级（主题走 html[data-theme] 别名层：启动缺省亮色、暗色仅随存储偏好；
 * 无 data-theme 时下方 :root 基座为暗色别名 = 纯兜底，运行期首帧预置即落 data-theme；
 * 主题态由 ui/theme.ts + index.html 首帧预置脚本驱动，见文末亮色微调块）。
 */

export const CSS = `
/* ---- dsw 静态色板（design-platform.css 摘录） ---- */
:root {
  --dsw-static-amber-400: rgb(247, 173, 49);
  --dsw-static-amber-500: rgb(245, 158, 11);
  --dsw-static-amber-600: rgb(221, 134, 41);
  --dsw-static-blue-400: rgb(96, 165, 250);
  --dsw-static-deepseek-400: rgb(103, 158, 254);
  --dsw-static-deepseek-450: rgb(86, 134, 254);
  --dsw-static-green-400: rgb(78, 209, 126);
  --dsw-static-green-500: rgb(34, 197, 94);
  --dsw-static-red-400: rgb(242, 90, 90);
  --dsw-static-neutral-550: rgb(101, 103, 107);
  --dsw-static-neutral-600: rgb(84, 85, 87);
  --dsw-static-neutral-700: rgb(60, 60, 61);
  --dsw-static-neutral-bluish-00: rgb(255, 255, 255);
  --dsw-static-neutral-bluish-50: rgb(249, 250, 251);
  --dsw-static-neutral-bluish-100: rgb(235, 238, 242);
  --dsw-static-neutral-bluish-300: rgb(207, 211, 214);
  --dsw-static-neutral-bluish-400: rgb(173, 178, 184);
  --dsw-static-neutral-bluish-600: rgb(129, 133, 140);
  --dsw-static-neutral-bluish-750: rgb(67, 69, 74);
  --dsw-static-neutral-bluish-800: rgb(53, 54, 56);
  --dsw-static-neutral-bluish-850: rgb(44, 44, 46);
  --dsw-static-neutral-bluish-875: rgb(35, 35, 36);
  --dsw-static-neutral-bluish-900: rgb(27, 27, 28);
  --dsw-static-neutral-bluish-950: rgb(21, 21, 23);
  --dsw-static-neutral-bluish-1000: rgb(15, 17, 21);
  /* 品牌微 logo 取色（三色语义：绿=已交付 · 蓝=运行中的单元 · 钢蓝=结构边）。
     硬编码而非引用别名 token：商标配色不应随界面按钮色漂移；
     此处暗色档与 brand/svg/mark.svg、亮色档与 brand/svg/mark-light.svg 同值，由 test/brand.test.ts 守。 */
  --brand-track: #4a6ba8;
  --brand-node: #58a6ff;
  --brand-deliver: #3fb950;
}

/* ---- dsw 暗色别名层（body[data-ds-dark-theme] 取值内联；:root 基座 = 无 data-theme 时的兜底，运行期恒被下方 data-theme 层覆盖） ---- */
:root {
  color-scheme: dark;
  --dsw-alias-bg-base: var(--dsw-static-neutral-bluish-950);
  --dsw-alias-bg-layer-2: var(--dsw-static-neutral-bluish-850);
  --dsw-alias-bg-layer-3: var(--dsw-static-neutral-bluish-800);
  --dsw-alias-border-l1: rgba(255, 255, 255, 0.06);
  --dsw-alias-border-l2: rgba(255, 255, 255, 0.12);
  --dsw-alias-border-l3: rgba(255, 255, 255, 0.16);
  --dsw-alias-brand-text: var(--dsw-static-neutral-bluish-50);
  --dsw-alias-button-elevated-fill: var(--dsw-static-neutral-bluish-750);
  --dsw-alias-button-floating-fill: var(--dsw-static-neutral-bluish-850);
  --dsw-alias-button-floating-hover: var(--dsw-static-neutral-bluish-800);
  --dsw-alias-button-info-fill: var(--dsw-static-deepseek-400);
  --dsw-alias-button-info-hover: var(--dsw-static-deepseek-450);
  --dsw-alias-interactive-bg-hover: rgba(255, 255, 255, 0.08);
  --dsw-alias-interactive-bg-active: rgba(255, 255, 255, 0.14);
  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-50);
  --dsw-alias-label-primary-inverted: var(--dsw-static-neutral-bluish-800);
  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-300);
  --dsw-alias-label-tertiary: var(--dsw-static-neutral-bluish-400);
  --dsw-alias-markdown-code-block: var(--dsw-static-neutral-bluish-900);
  --dsw-alias-state-error-primary: var(--dsw-static-red-400);
  --dsw-alias-state-success-primary: var(--dsw-static-green-500);
  --dsw-alias-state-warn-primary: var(--dsw-static-amber-500);
  --dsw-specific-bubble: var(--dsw-static-neutral-bluish-850);
  --dsw-specific-input-major: var(--dsw-static-neutral-bluish-850);
  --dsw-specific-sidebar-fill: var(--dsw-static-neutral-bluish-900);
  --dsw-specific-sidebar-nav-item-active: var(--dsw-static-neutral-bluish-750);
  --ds-ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);
  --ds-transition-duration-slow: 300ms;
  --ds-transition-duration-fast: 120ms;
}

/* ---- dsw 亮色别名层（浅底深字，深浅阶梯相对暗色倒置；启动缺省亮色：首帧预置脚本无暗色偏好即落 data-theme='light' 激活此层） ---- */
:root[data-theme='light'] {
  color-scheme: light;
  --dsw-alias-bg-base: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-bg-layer-2: var(--dsw-static-neutral-bluish-50);
  --dsw-alias-bg-layer-3: var(--dsw-static-neutral-bluish-100);
  --dsw-alias-border-l1: rgba(27, 27, 28, 0.12);
  --dsw-alias-border-l2: rgba(27, 27, 28, 0.2);
  --dsw-alias-border-l3: rgba(27, 27, 28, 0.32);
  --dsw-alias-brand-text: var(--dsw-static-neutral-bluish-900);
  --dsw-alias-button-elevated-fill: var(--dsw-static-neutral-bluish-50);
  --dsw-alias-button-floating-fill: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-button-floating-hover: var(--dsw-static-neutral-bluish-100);
  /* 主操作蓝在浅底换深一档（白字），与暗色高亮蓝+深字的形态互补 */
  --dsw-alias-button-info-fill: rgb(37, 99, 235);
  --dsw-alias-button-info-hover: rgb(29, 78, 216);
  --dsw-alias-interactive-bg-hover: rgba(27, 27, 28, 0.06);
  --dsw-alias-interactive-bg-active: rgba(27, 27, 28, 0.12);
  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-900);
  --dsw-alias-label-primary-inverted: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-750);
  --dsw-alias-label-tertiary: var(--dsw-static-neutral-550);
  --dsw-alias-markdown-code-block: var(--dsw-static-neutral-bluish-50);
  /* 状态色在浅底取深一档保可读（暗色版为亮色 400/500 档） */
  --dsw-alias-state-error-primary: rgb(207, 34, 46);
  --dsw-alias-state-success-primary: rgb(22, 163, 74);
  --dsw-alias-state-warn-primary: rgb(217, 119, 6);
  --dsw-specific-bubble: var(--dsw-static-neutral-bluish-50);
  --dsw-specific-input-major: var(--dsw-static-neutral-bluish-00);
  --dsw-specific-sidebar-fill: var(--dsw-static-neutral-bluish-50);
  --dsw-specific-sidebar-nav-item-active: var(--dsw-static-neutral-bluish-100);
  /* 品牌微 logo 浅色档：浅底深一档（与状态色同一条取色原则） */
  --brand-track: #3b568c;
  --brand-node: #2563eb;
  --brand-deliver: #16a34a;
}

/* ---- 基座 ---- */
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
/* 滚动条全域隐藏（滚动能力保留：滚轮/触控板/键盘均可滚；本机暗色工具视觉优先，用户明示去除） */
* { scrollbar-width: none; }
*::-webkit-scrollbar { display: none; width: 0; height: 0; }
/* 高度链关键环：#app 断链则 .frame 的 100% 退化为 auto，内部滚动失效、整页滚动把侧栏带跑 */
#app { height: 100%; }
body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial,
    'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
}
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; }
.muted { color: var(--dsw-alias-label-tertiary); }
button {
  font: inherit; color: inherit; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px;
  background: var(--dsw-alias-button-elevated-fill); padding: 5px 14px;
}
button:hover:not(:disabled) { background: var(--dsw-alias-button-floating-hover); }
button:disabled { opacity: 0.5; cursor: default; }
button.primary { border: none; background: var(--dsw-alias-button-info-fill); color: rgb(15, 17, 21); }
button.primary:hover:not(:disabled) { background: var(--dsw-alias-button-info-hover); }
button.danger { color: var(--dsw-alias-state-error-primary); }
input, textarea, select {
  font: inherit; color: var(--dsw-alias-label-primary);
  background: var(--dsw-specific-input-major);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px;
  padding: 6px 10px; outline: none; width: 100%;
}
input:focus, textarea:focus, select:focus { border-color: var(--dsw-alias-border-l3); }
a { color: var(--dsw-alias-label-secondary); text-decoration: none; }
a:hover { color: var(--dsw-alias-label-primary); }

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
/* run 页任务引言块（正文 meta 打头常显：run 的意图是用户关注的第一事实；全文展示，不折叠不截断。
   标签在框外打头、正文只留左右边线不封口——不做整盒包裹的「文本框」观感） */
.taskBlock { margin-bottom: 4px; }
.taskBlockLabel { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); padding: 0 15px; margin-bottom: 2px; user-select: none; }
.task-quote { white-space: pre-wrap; word-break: break-word; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; border-left: 1px solid var(--dsw-alias-border-l1); border-right: 1px solid var(--dsw-alias-border-l1); padding: 2px 14px 4px; }
/* run 头部任务旁注（id 锚点后常显单行；定长截断在 renderHead 做（26 字同侧栏会话标题），ellipsis 只是窄口兜底） */
.headTask { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.error { border: 1px solid rgba(242, 90, 90, 0.4); background: rgba(242, 90, 90, 0.1); color: var(--dsw-alias-state-error-primary); border-radius: 8px; padding: 8px 12px; }
/* 失败终态死因块（layout 置顶：失败时它是唯一对象） */
.outcomeFailed {
  border: 1px solid rgba(242, 90, 90, 0.4); background: rgba(242, 90, 90, 0.08);
  border-radius: 10px; padding: 10px 14px;
}
/* run 详情页已归档提示条：状态徽标 + 说明 + 就地恢复（归档后列表不再出现，详情页是找回入口之一） */
.runArchBar { display: flex; align-items: center; gap: 10px; border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px; padding: 8px 14px; margin-bottom: 14px; font-size: 13px; }
.runArchBar.off { display: none; }
.outcomeFailed .kv { align-items: flex-start; }
/* 节点自报错误（失败实例的会话档原文）：与 runtime 归因同块但分行——死因原文不埋在折叠里 */
.outcomeFailed .nodeErrHead { margin-top: 8px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.outcomeFailed .nodeErr .errText, .instCard .nodeErr .errText { color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
/* 参考细节折叠组（决策记录/人工门禁/路由） */
details.fold { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 8px 14px 10px; }
details.fold > summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.foldLabel { font-size: 12px; margin-top: 10px; }
.foldLabel:first-child { margin-top: 8px; }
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
/* 交付出口（ADR-015）：动作常驻内容头三钮；结果以轻量反馈条落正文顶部——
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
/* 合并拆分钮：主体 + ▾ 展开目标分支清单（渐进披露；清单浮层用 layer-2 实底防透字） */
.exitSplit { display: inline-flex; align-items: center; position: relative; }
.exitCaret { padding-left: 6px; padding-right: 6px; }
.exitList { position: absolute; top: calc(100% + 4px); left: 0; z-index: 30; display: flex; flex-direction: column; gap: 2px; min-width: 180px; max-height: 240px; overflow: auto; padding: 6px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); }
.exitBranch { text-align: left; font-size: 12px; padding: 4px 8px; }
.exitBranch.cur { color: var(--dsw-static-green-400); }
.exitBranchEmpty { font-size: 12px; padding: 4px 8px; }

/* 图视图（M19 刀 3 遗产，类名不动、重着色到暗色 token；光晕改底色防边线穿字） */
#graph-view { overflow-x: auto; }
/* 图可视化居中展示：svg 独立成块，比容器窄时左右留白对称（宽过容器回落贴边 + 容器内滚动） */
.gsvg { display: block; margin: 0 auto; max-width: 100%; height: auto; }
.gsvg text { paint-order: stroke; stroke: var(--dsw-static-neutral-bluish-950); stroke-width: 3px; stroke-linejoin: round; }
.glegend { margin: 2px 0 6px; font-size: 12px; }
.lgspan { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.lg { display: inline-block; width: 10px; height: 10px; border-radius: 3px; border: 1.5px solid var(--dsw-static-neutral-bluish-600); }
.lg-ok { border-color: var(--dsw-static-green-500); background: rgba(34, 197, 94, 0.15); }
.lg-run { border-color: var(--dsw-static-deepseek-450); background: rgba(86, 134, 254, 0.15); }
.lg-ready { border-color: var(--dsw-static-blue-400); background: rgba(96, 165, 250, 0.12); }
.lg-fail { border-color: var(--dsw-static-red-400); background: rgba(242, 90, 90, 0.12); }
/* 验证结论角标（D-14）：节点右上角实心圆 + 图例圆点——red 是路由事实，与相位色（attempt 失败）语义分离 */
.lg-vgreen, .lg-vred { width: 10px; height: 10px; border-radius: 50%; border: none; }
.lg-vgreen { background: var(--dsw-static-green-500); }
.lg-vred { background: var(--dsw-static-red-400); }
.gsvg .gv { stroke: var(--dsw-alias-bg-base); stroke-width: 1.5; }
.gsvg .gv-green { fill: var(--dsw-static-green-500); }
.gsvg .gv-red { fill: var(--dsw-static-red-400); }
.gvbadge { display: inline-flex; align-items: center; border-radius: 999px; padding: 1px 8px; font-size: 12px; }
.gvbadge.bv-green { background: rgba(34, 197, 94, 0.16); color: var(--dsw-static-green-400); }
.gvbadge.bv-red { background: rgba(242, 90, 90, 0.16); color: var(--dsw-static-red-400); }
.gsvg-wrap { width: fit-content; min-width: 100%; overflow: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-base); padding: 8px; }
.gsvg .gnode rect { fill: var(--dsw-alias-bg-layer-2); stroke: var(--dsw-alias-border-l3); stroke-width: 1.2; }
.gsvg .gnode.gn-ok rect { stroke: var(--dsw-static-green-500); stroke-width: 1.8; }
.gsvg .gnode.gn-ok .gname { fill: var(--dsw-static-green-400); }
.gsvg .gnode.gn-run rect { stroke: var(--dsw-static-deepseek-450); stroke-width: 1.8; animation: gn-breathe 2.2s ease-in-out infinite; }
/* 运行中节点边框呼吸（相位连续由 view-run 渲染后按固定纪元回拨 animation-delay——run 详情整树重绘不归零重放） */
@keyframes gn-breathe { 0%, 100% { stroke-opacity: 1; } 50% { stroke-opacity: 0.4; } }
.gsvg .gnode.gn-run .gname { fill: var(--dsw-static-deepseek-400); }
.gsvg .gnode.gn-ready rect { stroke: var(--dsw-static-blue-400); stroke-width: 1.8; }
.gsvg .gnode.gn-ready .gname { fill: var(--dsw-static-blue-400); }
.gsvg .gnode.gn-fail rect { stroke: var(--dsw-static-red-400); stroke-width: 1.8; }
.gsvg .gnode.gn-fail .gname { fill: var(--dsw-static-red-400); }
/* orphan（呈现对账相位：进程组确死待收敛）= 中性灰虚线边框，无呼吸——与 run 级 stopped 同视觉语言 */
.gsvg .gnode.gn-idle rect { stroke: var(--dsw-static-neutral-bluish-600); stroke-width: 1.4; stroke-dasharray: 4 3; }
.gsvg .gnode.gn-idle .gname { fill: var(--dsw-alias-label-secondary); }
.gsvg .gname { font: 600 12.5px ui-monospace, Consolas, monospace; fill: var(--dsw-alias-label-primary); }
.gsvg .gpreset { font: 10px system-ui, sans-serif; fill: var(--dsw-alias-label-tertiary); }
/* run 图节点实际工作模型标注（.gmodel）：与 token 叠加行（.goverlay mono）区分字形，同 preset 行的比例字形但高一级色阶 */
.gsvg .gmodel { font: 500 10px system-ui, sans-serif; fill: var(--dsw-alias-label-secondary); }
.gsvg .goverlay { font: 10px ui-monospace, Consolas, monospace; fill: var(--dsw-alias-label-secondary); }
.gsvg .gedge { stroke: var(--dsw-static-neutral-bluish-600); stroke-width: 1.1; fill: none; marker-end: url(#arr); }
.gsvg .gwhen { font: 10px ui-monospace, Consolas, monospace; fill: var(--dsw-static-blue-400); }
.gsvg .ggate { font: 10px system-ui, sans-serif; fill: var(--dsw-alias-label-tertiary); }
.gsvg .ggate-on { font: 600 10px system-ui, sans-serif; fill: var(--dsw-static-amber-400); }
.gsvg .groute { stroke: var(--dsw-static-neutral-bluish-600); stroke-width: 1.1; stroke-dasharray: 5 4; fill: none; marker-end: url(#arr); }
/* 箭头 marker（#arr）fill=context-stroke：色随边 stroke——触发回边红边红箭头零配置跟随 */
.gsvg .groute-on { stroke: var(--dsw-static-red-400); stroke-width: 1.6; fill: none; marker-end: url(#arr); }
.gsvg .groute-label { font: 10px ui-monospace, Consolas, monospace; fill: var(--dsw-alias-label-tertiary); }
.gsvg .groute-label-on { font: 600 10px ui-monospace, Consolas, monospace; fill: var(--dsw-static-red-400); }

/* 节点交互（刀 2b）：指针 + 选中态（蓝描边加粗 + 光晕，与 ready 的细蓝边可区分） */
.gsvg .gnode { cursor: pointer; }
.gsvg .gnode:hover rect { stroke: var(--dsw-alias-label-secondary); }
.gsvg .gnode.gsel rect { stroke: var(--dsw-static-blue-400); stroke-width: 2.4; filter: drop-shadow(0 0 6px rgba(96, 165, 250, 0.55)); }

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

/* ---- 图库（M21 T21.2） ---- */
.gLib { display: flex; gap: 16px; align-items: flex-start; }
/* 列表是滚动区、不是页面的长度来源：图越攒越多时页高不再跟着涨（否则整页一条长列表 +
   右侧粘顶预览留出大片空白），列表自己内滚并与预览列同高同起止；图少时高度自适应，观感不变 */
.gLibList {
  width: 340px; flex: none; display: flex; flex-direction: column; gap: 4px;
  position: sticky; top: 0; align-self: flex-start;
  max-height: calc(100vh - 132px); overflow-y: auto;
  scrollbar-gutter: stable; /* 内滚条出现/消失不挤动行宽 */
}
/* 内滚时「已归档（N）」切换行留在列表顶（归档恢复路径不随滚动跑掉）；
   flex:none——列表有了 max-height 后切换行也是会被压缩的 flex 项，缺它会从 30px 缩到 22px */
.gLibList .wbArchToggle { position: sticky; top: 0; z-index: 1; flex: none; background: var(--dsw-alias-bg-base); }
.gLibRow {
  display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border-radius: 10px;
  border: 1px solid transparent; cursor: pointer; color: inherit;
}
.gLibRowMain { display: flex; align-items: center; gap: 10px; }
/* 描述行（图根字段 description，可选）：单行截断、悬停 title 看全文；缺省整行不出现 */
.gLibRowDesc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gLibRow:hover { background: var(--dsw-alias-bg-layer-2); }
.gLibRow.selected { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.gLibRow .title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gLibRow .badge { flex: none; font-size: 11px; }
.gLibRow .muted { flex: none; font-size: 12px; }
/* 工件列粘顶：聊天滚动时验证徽标/定稿按钮始终在视口内 */
.gLibPreview {
  flex: 1; min-width: 0; overflow: auto;
  position: sticky; top: 0; align-self: flex-start;
  max-height: calc(100vh - 132px);
}
.gLibPreview .gsvg-wrap { margin-top: 10px; }
/* 预览头部描述全文（清单行是截断单行）：缺省不出现 */
.gLibPreview .gLibDesc { margin-top: 6px; color: var(--dsw-alias-label-tertiary); }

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
.launchNodeCfg { margin-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 10px; }
.launchNodeCfgHead { display: flex; gap: 10px; align-items: baseline; font-size: 13px; margin-bottom: 8px; }
.launchNodeCfgRow { display: grid; grid-template-columns: minmax(0, 1fr) 110px 140px 130px; gap: 10px; }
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
/* 紧凑形态（工作台内嵌）：chip 行 + 任务 + 图配置折叠 + 单行底部（高级 + 发起） */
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
/* 图视图文字光晕改纸底色（防边线穿字，与暗色近黑光晕同构） */
:root[data-theme='light'] .gsvg text { stroke: var(--dsw-static-neutral-bluish-00); }
/* 边线在浅底加深一档；相位名/门禁/路由标注 400 档亮色过淡，取深档（描边保持粗色块指示） */
:root[data-theme='light'] .gsvg .gedge,
:root[data-theme='light'] .gsvg .groute { stroke: var(--dsw-static-neutral-550); }
:root[data-theme='light'] .gsvg .gnode.gn-ok .gname { fill: rgb(22, 163, 74); }
:root[data-theme='light'] .gsvg .gnode.gn-run .gname { fill: rgb(37, 99, 235); }
:root[data-theme='light'] .gsvg .gnode.gn-ready .gname { fill: rgb(29, 78, 216); }
:root[data-theme='light'] .gsvg .gnode.gn-fail .gname { fill: rgb(207, 34, 46); }
:root[data-theme='light'] .gsvg .gnode.gn-idle .gname { fill: rgb(100, 116, 139); }
:root[data-theme='light'] .gsvg .gnode.gsel rect { stroke: rgb(29, 78, 216); }
:root[data-theme='light'] .gsvg .gwhen { fill: rgb(29, 78, 216); }
:root[data-theme='light'] .gsvg .ggate-on { fill: rgb(180, 83, 9); }
:root[data-theme='light'] .gsvg .groute-on { stroke: rgb(207, 34, 46); }
:root[data-theme='light'] .gsvg .groute-label-on { fill: rgb(207, 34, 46); }
/* 图例色块描边跟随节点描边深一档 */
:root[data-theme='light'] .lg-ok { border-color: rgb(22, 163, 74); }
:root[data-theme='light'] .lg-run { border-color: rgb(37, 99, 235); }
:root[data-theme='light'] .lg-ready { border-color: rgb(29, 78, 216); }
:root[data-theme='light'] .lg-fail { border-color: rgb(207, 34, 46); }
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
`;
