var Zt=`
/* ---- dsw \u9759\u6001\u8272\u677F\uFF08design-platform.css \u6458\u5F55\uFF09 ---- */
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
}

/* ---- dsw \u6697\u8272\u522B\u540D\u5C42\uFF08body[data-ds-dark-theme] \u53D6\u503C\u5185\u8054\uFF1B:root \u57FA\u5EA7 = \u65E0 data-theme \u65F6\u7684\u515C\u5E95\uFF0C\u8FD0\u884C\u671F\u6052\u88AB\u4E0B\u65B9 data-theme \u5C42\u8986\u76D6\uFF09 ---- */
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
}

/* ---- dsw \u4EAE\u8272\u522B\u540D\u5C42\uFF08\u6D45\u5E95\u6DF1\u5B57\uFF0C\u6DF1\u6D45\u9636\u68AF\u76F8\u5BF9\u6697\u8272\u5012\u7F6E\uFF1B\u542F\u52A8\u7F3A\u7701\u4EAE\u8272\uFF1A\u9996\u5E27\u9884\u7F6E\u811A\u672C\u65E0\u6697\u8272\u504F\u597D\u5373\u843D data-theme='light' \u6FC0\u6D3B\u6B64\u5C42\uFF09 ---- */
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
  /* \u4E3B\u64CD\u4F5C\u84DD\u5728\u6D45\u5E95\u6362\u6DF1\u4E00\u6863\uFF08\u767D\u5B57\uFF09\uFF0C\u4E0E\u6697\u8272\u9AD8\u4EAE\u84DD+\u6DF1\u5B57\u7684\u5F62\u6001\u4E92\u8865 */
  --dsw-alias-button-info-fill: rgb(37, 99, 235);
  --dsw-alias-button-info-hover: rgb(29, 78, 216);
  --dsw-alias-interactive-bg-hover: rgba(27, 27, 28, 0.06);
  --dsw-alias-interactive-bg-active: rgba(27, 27, 28, 0.12);
  --dsw-alias-label-primary: var(--dsw-static-neutral-bluish-900);
  --dsw-alias-label-primary-inverted: var(--dsw-static-neutral-bluish-00);
  --dsw-alias-label-secondary: var(--dsw-static-neutral-bluish-750);
  --dsw-alias-label-tertiary: var(--dsw-static-neutral-550);
  --dsw-alias-markdown-code-block: var(--dsw-static-neutral-bluish-50);
  /* \u72B6\u6001\u8272\u5728\u6D45\u5E95\u53D6\u6DF1\u4E00\u6863\u4FDD\u53EF\u8BFB\uFF08\u6697\u8272\u7248\u4E3A\u4EAE\u8272 400/500 \u6863\uFF09 */
  --dsw-alias-state-error-primary: rgb(207, 34, 46);
  --dsw-alias-state-success-primary: rgb(22, 163, 74);
  --dsw-alias-state-warn-primary: rgb(217, 119, 6);
  --dsw-specific-bubble: var(--dsw-static-neutral-bluish-50);
  --dsw-specific-input-major: var(--dsw-static-neutral-bluish-00);
  --dsw-specific-sidebar-fill: var(--dsw-static-neutral-bluish-50);
  --dsw-specific-sidebar-nav-item-active: var(--dsw-static-neutral-bluish-100);
}

/* ---- \u57FA\u5EA7 ---- */
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
/* \u6EDA\u52A8\u6761\u5168\u57DF\u9690\u85CF\uFF08\u6EDA\u52A8\u80FD\u529B\u4FDD\u7559\uFF1A\u6EDA\u8F6E/\u89E6\u63A7\u677F/\u952E\u76D8\u5747\u53EF\u6EDA\uFF1B\u672C\u673A\u6697\u8272\u5DE5\u5177\u89C6\u89C9\u4F18\u5148\uFF0C\u7528\u6237\u660E\u793A\u53BB\u9664\uFF09 */
* { scrollbar-width: none; }
*::-webkit-scrollbar { display: none; width: 0; height: 0; }
/* \u9AD8\u5EA6\u94FE\u5173\u952E\u73AF\uFF1A#app \u65AD\u94FE\u5219 .frame \u7684 100% \u9000\u5316\u4E3A auto\uFF0C\u5185\u90E8\u6EDA\u52A8\u5931\u6548\u3001\u6574\u9875\u6EDA\u52A8\u628A\u4FA7\u680F\u5E26\u8DD1 */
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

/* ---- AppFrame\uFF08ui-layout\uFF09\uFF1A\u4FA7\u680F\u5217 + \u5185\u5BB9\u5217\uFF0C\u6536\u8D77 = \u7F51\u683C\u8F68\u8FC7\u6E21 ---- */
.frame {
  display: grid;
  /* 280\uFF1A\u9879\u76EE\u884C\u5E38\u9A7B\u300C\u65B0\u5EFA\u4EFB\u52A1/\u5F52\u6863\u300D\u64CD\u4F5C\uFF0812px \u5C0F\u5B57\u6309\u94AE\uFF09\u540E\uFF0C260 \u4F1A\u6324\u65AD\u8D85 9 \u5B57\u7B26\u7684\u9879\u76EE\u540D */
  grid-template-columns: 280px 1fr;
  height: 100%;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  transition: grid-template-columns var(--ds-transition-duration-slow) var(--ds-ease-in-out);
}
.frame[data-collapsed] { grid-template-columns: 56px 1fr; }
.sidebarCol {
  min-width: 0; overflow: hidden;
  background: var(--dsw-specific-sidebar-fill);
  border-right: 1px solid var(--dsw-alias-border-l1);
}
.centerCol { min-width: 0; display: flex; flex-direction: column; overflow: hidden; }

/* ---- \u4FA7\u680F\uFF08ui-sidebar SidebarRoot\uFF09---- */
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
.sbBrandMark { color: var(--dsw-alias-brand-text); font-size: 16px; line-height: 1; }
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

/* \u6536\u8D77\u6001\uFF08rail\uFF09\uFF1A\u63A7\u4EF6\u53D8 36px\u3001\u6587\u672C\u5185\u5BB9\u9690\u85CF */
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
/* \u6536\u8D77\u6001\u5BFC\u822A\uFF1A\u56FE\u5DE5\u574A/\u56FE\u5E93\u56FE\u6807\uFF08\u5C55\u5F00\u6001\u9690\u85CF\uFF0C\u5165\u53E3\u5728\u4FA7\u680F\u6E05\u5355\u91CC\uFF09 */
.sbRailLinks { display: none; }
.frame[data-collapsed] .sbRailLinks {
  display: flex; flex-direction: column; gap: 4px; margin: 0 0 12px;
}
.sbRailLinks a {
  width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center;
  border-radius: 8px; color: var(--dsw-alias-label-secondary); font-size: 15px;
}
.sbRailLinks a:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }

/* ---- \u5DE5\u4F5C\u533A\u6D4F\u89C8\u5668\uFF08ui-workspace WorkspaceBrowser + rows\uFF09---- */
/* \u9AD8\u5EA6\u94FE\u4E2D\u95F4\u73AF\uFF1AsbRegion(flex) \u2192 wbRoot(flex \u5217\uFF0C\u53EF\u6536\u7F29) \u2192 wbList(flex:1 \u5185\u90E8\u6EDA\u52A8) */
.wbRoot { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.wbSearch { margin: 2px 2px 8px; }
.wbSearch input { border-radius: 16px; height: 30px; padding: 0 12px; font-size: 13px; }
.wbList { flex: 1; min-height: 0; overflow-y: auto; padding: 0 4px 16px 0; }
.wbSection + .wbSection { margin-top: 4px; }
.wbSection > * + * { margin-top: 2px; }
/* \u5217\u8868\u8282\u7684 flex \u5217\u5F62\u6001\uFF1AwbList \u7684 flex:1/\u5185\u90E8\u6EDA\u52A8\u4EE5\u6B64\u4E3A\u76F4\u63A5\u7236\u5C42\uFF08\u89C1 sidebar.ts \u6CE8\uFF09 */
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
/* \u9879\u76EE\u884C\u64CD\u4F5C\uFF08\u65B0\u5EFA\u4EFB\u52A1/\u5F52\u6863/\u6062\u590D\uFF09\uFF1A\u5C0F\u5B57\u8D34\u884C\u53F3\uFF0C\u60AC\u505C\u4E0A\u6D6E\uFF1B\u70B9\u51FB\u4E0D\u5192\u6CE1\uFF08\u884C\u70B9\u51FB\u4ECD\u662F\u6298\u53E0\u5207\u6362\uFF09 */
.wbProjectRow .wbProjActs { flex: none; display: inline-flex; align-items: center; gap: 2px; }
.wbProjAct {
  height: 22px; padding: 0 7px; border: none; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 22px; white-space: nowrap;
}
.wbProjAct:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.wbProjAct:active { color: var(--dsw-alias-label-primary); }
/* \u9879\u76EE\u7EC4\u300C\u5DF2\u5F52\u6863\uFF08N\uFF09\u300D\u5207\u6362\u884C\uFF1A\u7EC4\u6807\u7B7E\u4E0B\u6574\u884C\u6309\u94AE\uFF08\u5C55\u5F00 = \u5F52\u6863\u9879\u76EE\u89C6\u56FE\uFF0C\u884C\u4E0A\u300C\u6062\u590D\u300D\u56DE\u5217\uFF09 */
.wbArchToggle {
  display: flex; align-items: center; width: 100%; height: 30px; margin: 2px 0;
  padding: 0 10px; border: none; border-radius: 8px; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 12.5px; text-align: left;
}
.wbArchToggle:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.wbSessionRow { height: 32px; gap: 0; animation: row-in 150ms var(--ds-ease-in-out); }
/* \u5DF2\u4E0A\u5C4F\u8FC7\u7684\u4F1A\u8BDD\u884C\uFF08\u4FA7\u680F 5s \u8F6E\u8BE2\u4F1A\u6574\u6811\u91CD\u5EFA\u5E76\u628A\u884C\u8282\u70B9\u79FB\u6302\u65B0\u5BB9\u5668\uFF09\uFF1ACSS \u52A8\u753B\u5728\u8282\u70B9\u91CD\u65B0\u6302\u8F7D\u65F6
   \u4F1A\u4ECE\u5934\u91CD\u653E\u2014\u2014\u82E5\u4E0D\u52A0\u6291\u5236\uFF0C\u6BCF\u6B21\u8F6E\u8BE2\u6574\u5217\u90FD\u4F1A\u4ECE\u900F\u660E\u6DE1\u5165\u4E00\u6B21\uFF08\u53EF\u89C1\u95EA\u70C1\uFF09\u3002seen \u884C\u8DF3\u8FC7\u5165\u573A\u52A8\u753B\uFF0C
   \u53EA\u6709\u771F\u6B63\u65B0\u51FA\u73B0\u7684\u884C\u4ECD\u505A\u4E00\u6B21 row-in\u3002 */
.wbSessionRow.seen { animation: none; }
@keyframes row-in { from { opacity: 0; } }
.wbSessionRow .slot { flex: none; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; }
.wbSessionRow .title { margin: 0 6px 0 4px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 20px; }
.wbSessionRow .time { margin-left: auto; flex: none; font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-tertiary); }
/* \u4EFB\u52A1\u884C = \u94FE\u63A5 + \u8D34\u884C\u53F3\u52A8\u4F5C\u6309\u94AE\uFF08\u5F52\u6863/\u6062\u590D\uFF09\uFF1A\u6309\u94AE\u4E0D\u5728 <a> \u5185\uFF08\u5D4C\u5957\u4EA4\u4E92\u5143\u7D20\u975E\u6CD5\uFF09\uFF0C\u60AC\u505C\u6574\u884C\u4ECD\u9AD8\u4EAE */
.wbRunRowWrap { display: flex; align-items: center; border-radius: 8px; }
.wbRunRowWrap .wbSessionRow { flex: 1; min-width: 0; }
.wbRunRowWrap:hover .wbSessionRow { background: var(--dsw-alias-interactive-bg-hover); }
.wbRunAct {
  flex: none; height: 22px; padding: 0 7px; border: none; border-radius: 6px; background: transparent;
  color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 22px; white-space: nowrap;
}
.wbRunAct:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.wbRunAct:active { color: var(--dsw-alias-label-primary); }
/* \u8FC7\u957F\u4EFB\u52A1\u5217\u8868\u7684\u300C\u663E\u793A\u66F4\u591A\u300D\u884C\uFF1A\u6BCF\u70B9\u4E00\u6B21\u591A\u653E 8 \u6761\uFF08runArchive.ts RUN_PAGE_SIZE\uFF09 */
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
/* \u5931\u8D25\u70B9 = \u83F1\u5F62\uFF1A\u7EA2\u7EFF\u8272\u76F2\u9760\u5F62\u72B6\u800C\u975E\u989C\u8272\u533A\u5206\u72B6\u6001 */
.dot.dot-fail { background: var(--dsw-alias-state-error-primary); border-radius: 2px; transform: rotate(45deg) scale(0.9); }
@keyframes dot-pulse { 50% { opacity: 0.35; } }
.wbStudioRow { height: 34px; color: var(--dsw-alias-label-secondary); }
.wbStudioRow.selected { background: var(--dsw-specific-sidebar-nav-item-active); color: var(--dsw-alias-label-primary); }
.wbStudioRow .glyph { flex: none; width: 16px; text-align: center; color: var(--dsw-alias-brand-text); }
.wbStudioRow .title { margin-left: 4px; }
.wbEmpty { padding: 16px 12px; color: var(--dsw-alias-label-tertiary); font-size: 13px; }
.wbHint { padding: 2px 10px 6px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
/* \u4FA7\u680F\u7EC4\u6807\u7B7E\uFF08\u6784\u56FE / \u8FDB\u884C\u4E2D / \u9879\u76EE\uFF09\uFF1A\u4F4E\u9971\u548C\u5C0F\u8282\u6807\uFF0C\u7ED9\u4E3B\u6D41\u7A0B\u8BA9\u4F4D */
.wbGroupLabel { padding: 10px 8px 2px; font-size: 11.5px; letter-spacing: 0.5px; color: var(--dsw-alias-label-tertiary); user-select: none; }
/* \u9879\u76EE\u7EC4\u5934\u884C\uFF1A\u7EC4\u6807\u7B7E\u5DE6\u5360\u6EE1 + \u53F3\u7AEF\u300C\uFF0B \u6DFB\u52A0\u9879\u76EE\u300D\u5C0F\u5706\u94AE\uFF08\u8D34\u7EC4\u9876\u3001\u4E0D\u5192\u6CE1\uFF09 */
.wbGroupHead { display: flex; align-items: flex-end; padding: 8px 4px 0; }
.wbGroupHead .wbGroupLabel { flex: 1; min-width: 0; padding: 0 8px 3px; line-height: 16px; }
.wbGroupHead .wbAddProj {
  flex: none; width: 24px; height: 24px; margin: 0 2px 0 0; border: none; border-radius: 7px;
  background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 15px; line-height: 24px;
}
.wbGroupHead .wbAddProj:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }

/* ---- \u5DE5\u4F5C\u53F0\uFF08#/ \u843D\u5730\u9875\uFF09---- */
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
/* \u300C\u6700\u8FD1\u300D\u8FC7\u957F\u65F6\u7684\u300C\u663E\u793A\u66F4\u591A\u300D\u884C\uFF08\u6BCF\u70B9\u4E00\u6B21\u591A\u653E 12 \u6761\uFF0C\u4E0E\u4FA7\u680F\u4EFB\u52A1\u884C\u540C\u4E00\u6E10\u8FDB\u62AB\u9732\u8BED\u4E49\uFF09 */
.dashMore {
  display: block; width: 100%; max-width: 820px; height: 34px; margin-top: 2px; padding: 0 10px;
  border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-tertiary);
  font-size: 12.5px; text-align: left;
}
.dashMore:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
/* \u5DE5\u4F5C\u53F0\u5185\u5BB9\u6574\u4F53\u6536\u7A84\u4E3A\u5C45\u4E2D\u5217\uFF08\u9605\u8BFB\u5BBD 820\uFF0Cmargin auto\uFF09\uFF1A\u5BBD\u5C4F\u53F3\u7F18\u7A7A\u767D\u4E0E\u5DE6\u4FA7\u5BF9\u79F0\uFF0C\u4E0D\u518D\u504F\u7F6E */
.dashCol { max-width: 820px; margin: 0 auto; }
.dashCol > * + * { margin-top: 14px; }

/* ---- \u5185\u5BB9\u533A ---- */
.contentScroll { flex: 1; min-height: 0; overflow-y: auto; padding: 20px 28px 48px; }
.contentScroll > * + * { margin-top: 14px; }
.contentHead { flex: none; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 14px 28px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.contentHead h1 { font-size: 16px; font-weight: 600; margin: 0; }
/* \u52A8\u4F5C\u5E38\u9A7B\u5185\u5BB9\u5934\uFF1A\u72B6\u6001\u5FBD\u6807\u8D34\u6807\u9898\uFF0C\u64CD\u4F5C\u6309\u94AE\u9760\u53F3\uFF08\u7B49\u95E8\u7981\u4E0D\u7528\u6EDA\u5C31\u80FD\u62CD\u677F\uFF09 */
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
/* \u96C6\u6210\u72B6\u6001\u884C\uFF1APR \u5FBD\u7AE0\u5373\u94FE\u63A5\u2014\u2014\u94FE\u63A5\u4E0B\u5212\u7EBF/\u9ED8\u8BA4\u8272\u4E0D\u8FDB\u5FBD\u7AE0\u89C2\u611F */
.integrationChips a.badge { text-decoration: none; }
.integrationChips a.badge:hover { filter: brightness(1.15); }
/* run \u9875\u4EFB\u52A1\u5F15\u8A00\u5757\uFF08\u6B63\u6587 meta \u6253\u5934\u5E38\u663E\uFF1Arun \u7684\u610F\u56FE\u662F\u7528\u6237\u5173\u6CE8\u7684\u7B2C\u4E00\u4E8B\u5B9E\uFF1B\u5168\u6587\u5C55\u793A\uFF0C\u4E0D\u6298\u53E0\u4E0D\u622A\u65AD\u3002
   \u6807\u7B7E\u5728\u6846\u5916\u6253\u5934\u3001\u6B63\u6587\u53EA\u7559\u5DE6\u53F3\u8FB9\u7EBF\u4E0D\u5C01\u53E3\u2014\u2014\u4E0D\u505A\u6574\u76D2\u5305\u88F9\u7684\u300C\u6587\u672C\u6846\u300D\u89C2\u611F\uFF09 */
.taskBlock { margin-bottom: 4px; }
.taskBlockLabel { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); padding: 0 15px; margin-bottom: 2px; user-select: none; }
.task-quote { white-space: pre-wrap; word-break: break-word; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; border-left: 1px solid var(--dsw-alias-border-l1); border-right: 1px solid var(--dsw-alias-border-l1); padding: 2px 14px 4px; }
/* run \u5934\u90E8\u4EFB\u52A1\u65C1\u6CE8\uFF08id \u951A\u70B9\u540E\u5E38\u663E\u5355\u884C\uFF1B\u5B9A\u957F\u622A\u65AD\u5728 renderHead \u505A\uFF0826 \u5B57\u540C\u4FA7\u680F\u4F1A\u8BDD\u6807\u9898\uFF09\uFF0Cellipsis \u53EA\u662F\u7A84\u53E3\u515C\u5E95\uFF09 */
.headTask { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.error { border: 1px solid rgba(242, 90, 90, 0.4); background: rgba(242, 90, 90, 0.1); color: var(--dsw-alias-state-error-primary); border-radius: 8px; padding: 8px 12px; }
/* \u5931\u8D25\u7EC8\u6001\u6B7B\u56E0\u5757\uFF08layout \u7F6E\u9876\uFF1A\u5931\u8D25\u65F6\u5B83\u662F\u552F\u4E00\u5BF9\u8C61\uFF09 */
.outcomeFailed {
  border: 1px solid rgba(242, 90, 90, 0.4); background: rgba(242, 90, 90, 0.08);
  border-radius: 10px; padding: 10px 14px;
}
.outcomeFailed .kv { align-items: flex-start; }
/* \u8282\u70B9\u81EA\u62A5\u9519\u8BEF\uFF08\u5931\u8D25\u5B9E\u4F8B\u7684\u4F1A\u8BDD\u6863\u539F\u6587\uFF09\uFF1A\u4E0E runtime \u5F52\u56E0\u540C\u5757\u4F46\u5206\u884C\u2014\u2014\u6B7B\u56E0\u539F\u6587\u4E0D\u57CB\u5728\u6298\u53E0\u91CC */
.outcomeFailed .nodeErrHead { margin-top: 8px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.outcomeFailed .nodeErr .errText, .instCard .nodeErr .errText { color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
/* \u53C2\u8003\u7EC6\u8282\u6298\u53E0\u7EC4\uFF08\u51B3\u7B56\u8BB0\u5F55/\u4EBA\u5DE5\u95E8\u7981/\u8DEF\u7531\uFF09 */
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

/* \u5236\u54C1\u6811 */
.art-tree { font-size: 13px; }
.art-inst { margin-top: 8px; font-weight: 500; }
.art-item { padding: 2px 0 2px 18px; cursor: pointer; color: var(--dsw-alias-label-secondary); }
.art-item:hover { color: var(--dsw-alias-label-primary); }
.art-item.open { color: var(--dsw-alias-label-primary); }
.art-item::before { content: '\xB7 '; }
/* \u5236\u54C1\u67E5\u770B\u5668\u6EDA\u5165\u89C6\u53E3\u65F6\u4E0E\u5185\u5BB9\u5934\u4FDD\u6301\u95F4\u8DDD */
.artView { scroll-margin-top: 16px; }
/* \u56FE\u7247\u5236\u54C1\u67E5\u770B\u5668\uFF08ADR-014 \u8BFB\u9762\u8865\u9F50\uFF09 */
.artImg { display: block; max-width: 100%; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; margin-top: 4px; }
/* \u4EA4\u4ED8\u51FA\u53E3\uFF08ADR-015\uFF09\uFF1A\u52A8\u4F5C\u5E38\u9A7B\u5185\u5BB9\u5934\u4E09\u94AE\uFF1B\u7ED3\u679C\u4EE5\u8F7B\u91CF\u53CD\u9988\u6761\u843D\u6B63\u6587\u9876\u90E8\u2014\u2014
   \u6210\u529F\u8F7B\u58F0\uFF08\u7EFF\u70B9 muted \u4E00\u884C\uFF09\u3001\u505C\u6446/\u5931\u8D25\u624D\u63D0\u9AD8\u5B58\u5728\u611F\uFF08\u7425\u73C0/\u7EA2\u5DE6\u8FB9\u7EBF\uFF09\u3001CLI \u539F\u6587\u9ED8\u8BA4\u6298\u53E0\u3001\u53EF\u5173\u95ED */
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
/* \u5408\u5E76\u62C6\u5206\u94AE\uFF1A\u4E3B\u4F53 + \u25BE \u5C55\u5F00\u76EE\u6807\u5206\u652F\u6E05\u5355\uFF08\u6E10\u8FDB\u62AB\u9732\uFF1B\u6E05\u5355\u6D6E\u5C42\u7528 layer-2 \u5B9E\u5E95\u9632\u900F\u5B57\uFF09 */
.exitSplit { display: inline-flex; align-items: center; position: relative; }
.exitCaret { padding-left: 6px; padding-right: 6px; }
.exitList { position: absolute; top: calc(100% + 4px); left: 0; z-index: 30; display: flex; flex-direction: column; gap: 2px; min-width: 180px; max-height: 240px; overflow: auto; padding: 6px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); }
.exitBranch { text-align: left; font-size: 12px; padding: 4px 8px; }
.exitBranch.cur { color: var(--dsw-static-green-400); }
.exitBranchEmpty { font-size: 12px; padding: 4px 8px; }

/* \u56FE\u89C6\u56FE\uFF08M19 \u5200 3 \u9057\u4EA7\uFF0C\u7C7B\u540D\u4E0D\u52A8\u3001\u91CD\u7740\u8272\u5230\u6697\u8272 token\uFF1B\u5149\u6655\u6539\u5E95\u8272\u9632\u8FB9\u7EBF\u7A7F\u5B57\uFF09 */
#graph-view { overflow-x: auto; }
/* \u56FE\u53EF\u89C6\u5316\u5C45\u4E2D\u5C55\u793A\uFF1Asvg \u72EC\u7ACB\u6210\u5757\uFF0C\u6BD4\u5BB9\u5668\u7A84\u65F6\u5DE6\u53F3\u7559\u767D\u5BF9\u79F0\uFF08\u5BBD\u8FC7\u5BB9\u5668\u56DE\u843D\u8D34\u8FB9 + \u5BB9\u5668\u5185\u6EDA\u52A8\uFF09 */
.gsvg { display: block; margin: 0 auto; max-width: 100%; height: auto; }
.gsvg text { paint-order: stroke; stroke: var(--dsw-static-neutral-bluish-950); stroke-width: 3px; stroke-linejoin: round; }
.glegend { margin: 2px 0 6px; font-size: 12px; }
.lgspan { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.lg { display: inline-block; width: 10px; height: 10px; border-radius: 3px; border: 1.5px solid var(--dsw-static-neutral-bluish-600); }
.lg-ok { border-color: var(--dsw-static-green-500); background: rgba(34, 197, 94, 0.15); }
.lg-run { border-color: var(--dsw-static-deepseek-450); background: rgba(86, 134, 254, 0.15); }
.lg-ready { border-color: var(--dsw-static-blue-400); background: rgba(96, 165, 250, 0.12); }
.lg-fail { border-color: var(--dsw-static-red-400); background: rgba(242, 90, 90, 0.12); }
/* \u9A8C\u8BC1\u7ED3\u8BBA\u89D2\u6807\uFF08D-14\uFF09\uFF1A\u8282\u70B9\u53F3\u4E0A\u89D2\u5B9E\u5FC3\u5706 + \u56FE\u4F8B\u5706\u70B9\u2014\u2014red \u662F\u8DEF\u7531\u4E8B\u5B9E\uFF0C\u4E0E\u76F8\u4F4D\u8272\uFF08attempt \u5931\u8D25\uFF09\u8BED\u4E49\u5206\u79BB */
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
/* \u8FD0\u884C\u4E2D\u8282\u70B9\u8FB9\u6846\u547C\u5438\uFF08\u76F8\u4F4D\u8FDE\u7EED\u7531 view-run \u6E32\u67D3\u540E\u6309\u56FA\u5B9A\u7EAA\u5143\u56DE\u62E8 animation-delay\u2014\u2014run \u8BE6\u60C5\u6574\u6811\u91CD\u7ED8\u4E0D\u5F52\u96F6\u91CD\u653E\uFF09 */
@keyframes gn-breathe { 0%, 100% { stroke-opacity: 1; } 50% { stroke-opacity: 0.4; } }
.gsvg .gnode.gn-run .gname { fill: var(--dsw-static-deepseek-400); }
.gsvg .gnode.gn-ready rect { stroke: var(--dsw-static-blue-400); stroke-width: 1.8; }
.gsvg .gnode.gn-ready .gname { fill: var(--dsw-static-blue-400); }
.gsvg .gnode.gn-fail rect { stroke: var(--dsw-static-red-400); stroke-width: 1.8; }
.gsvg .gnode.gn-fail .gname { fill: var(--dsw-static-red-400); }
/* orphan\uFF08\u5448\u73B0\u5BF9\u8D26\u76F8\u4F4D\uFF1A\u8FDB\u7A0B\u7EC4\u786E\u6B7B\u5F85\u6536\u655B\uFF09= \u4E2D\u6027\u7070\u865A\u7EBF\u8FB9\u6846\uFF0C\u65E0\u547C\u5438\u2014\u2014\u4E0E run \u7EA7 stopped \u540C\u89C6\u89C9\u8BED\u8A00 */
.gsvg .gnode.gn-idle rect { stroke: var(--dsw-static-neutral-bluish-600); stroke-width: 1.4; stroke-dasharray: 4 3; }
.gsvg .gnode.gn-idle .gname { fill: var(--dsw-alias-label-secondary); }
.gsvg .gname { font: 600 12.5px ui-monospace, Consolas, monospace; fill: var(--dsw-alias-label-primary); }
.gsvg .gpreset { font: 10px system-ui, sans-serif; fill: var(--dsw-alias-label-tertiary); }
/* run \u56FE\u8282\u70B9\u5B9E\u9645\u5DE5\u4F5C\u6A21\u578B\u6807\u6CE8\uFF08.gmodel\uFF09\uFF1A\u4E0E token \u53E0\u52A0\u884C\uFF08.goverlay mono\uFF09\u533A\u5206\u5B57\u5F62\uFF0C\u540C preset \u884C\u7684\u6BD4\u4F8B\u5B57\u5F62\u4F46\u9AD8\u4E00\u7EA7\u8272\u9636 */
.gsvg .gmodel { font: 500 10px system-ui, sans-serif; fill: var(--dsw-alias-label-secondary); }
.gsvg .goverlay { font: 10px ui-monospace, Consolas, monospace; fill: var(--dsw-alias-label-secondary); }
.gsvg .gedge { stroke: var(--dsw-static-neutral-bluish-600); stroke-width: 1.1; fill: none; marker-end: url(#arr); }
.gsvg .gwhen { font: 10px ui-monospace, Consolas, monospace; fill: var(--dsw-static-blue-400); }
.gsvg .ggate { font: 10px system-ui, sans-serif; fill: var(--dsw-alias-label-tertiary); }
.gsvg .ggate-on { font: 600 10px system-ui, sans-serif; fill: var(--dsw-static-amber-400); }
.gsvg .groute { stroke: var(--dsw-static-neutral-bluish-600); stroke-width: 1.1; stroke-dasharray: 5 4; fill: none; marker-end: url(#arr); }
.gsvg .groute-on { stroke: var(--dsw-static-red-400); stroke-width: 1.6; fill: none; marker-end: url(#arrR); }
.gsvg .groute-label { font: 10px ui-monospace, Consolas, monospace; fill: var(--dsw-alias-label-tertiary); }
.gsvg .groute-label-on { font: 600 10px ui-monospace, Consolas, monospace; fill: var(--dsw-static-red-400); }

/* \u8282\u70B9\u4EA4\u4E92\uFF08\u5200 2b\uFF09\uFF1A\u6307\u9488 + \u9009\u4E2D\u6001\uFF08\u84DD\u63CF\u8FB9\u52A0\u7C97 + \u5149\u6655\uFF0C\u4E0E ready \u7684\u7EC6\u84DD\u8FB9\u53EF\u533A\u5206\uFF09 */
.gsvg .gnode { cursor: pointer; }
.gsvg .gnode:hover rect { stroke: var(--dsw-alias-label-secondary); }
.gsvg .gnode.gsel rect { stroke: var(--dsw-static-blue-400); stroke-width: 2.4; filter: drop-shadow(0 0 6px rgba(96, 165, 250, 0.55)); }

/* ---- \u8282\u70B9\u8BE6\u60C5\u62BD\u5C49\uFF08\u5200 2b\uFF09 ---- */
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
/* \u6CE8\u610F\u529B\u5361\u7ED3\u8BBA\u533A\uFF08D-14\uFF09\uFF1Averdict \u5FBD\u6807 + summary \u539F\u6587\u540C\u884C\uFF0C\u8BC1\u636E\u6309\u94AE\u8DDF\u6392 */
.verdictLine { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 6px 0; }
.verdictLine button { margin-top: 0; }
.drawerArts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.drawerArts .artJump { margin-top: 0; padding: 1px 8px; font-size: 12px; }
/* \u62BD\u5C49\u5185\u8054\u67E5\u770B\u533A\uFF08D-14 \u89C6\u89C9\u5B9E\u6D4B\u4FEE\u6B63\uFF09\uFF1A\u70B9\u5F00\u7684\u5236\u54C1\u5728\u5361\u5185\u5C31\u5730\u5C55\u5F00\uFF0C\u5185\u5BB9\u4E0D\u51FA\u53F3\u680F */
.dvView { margin-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 8px; }
.dvView .dvHead { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.dvView .dvHead button { margin-top: 0; }
.dvView .dvLoad { margin: 4px 0; }
.dvView pre { max-height: 45vh; overflow: auto; margin: 4px 0 0; }
.dvView .artImg { max-width: 100%; margin-top: 4px; }

/* ---- \u8282\u70B9\u5951\u7EA6\u5361\uFF08\u56FE\u8282\u70B9\u8BE6\u60C5\uFF1Apreset \u5951\u7EA6 join\uFF0C\u56FE\u5E93/\u56FE\u5DE5\u574A/run \u62BD\u5C49\u5171\u7528\uFF09 ---- */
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
/* \u56FE\u5E93/\u56FE\u5DE5\u574A\u9884\u89C8\uFF1A\u672A\u9009\u8282\u70B9\u65F6\u7684\u5360\u4F4D\u63D0\u793A */
.gNodeHint { margin-top: 8px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }

/* ---- \u8282\u70B9\u4F1A\u8BDD\u89C6\u56FE\uFF08\u5200 2c\uFF09\uFF1A\u4E09\u4E8B\u4EF6\u6C14\u6CE1 ---- */
.chat { display: flex; flex-direction: column; gap: 10px; max-width: 880px; margin-top: 10px; }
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
/* \u5757\u7EA7\u6784\u9020\uFF08\u6807\u9898/\u8868\u683C/\u5F15\u7528/\u5206\u9694\u7EBF\uFF09\uFF1A\u5B57\u53F7\u6536\u5728\u6C14\u6CE1\u5185\uFF0C\u6807\u9898\u53EA\u4F5C\u5206\u6BB5\u4E0D\u55A7\u5BBE\u593A\u4E3B */
.msg .mbody h1, .msg .mbody h2, .msg .mbody h3, .msg .mbody h4, .msg .mbody h5, .msg .mbody h6 { margin: 10px 0 5px; font-weight: 600; line-height: 1.45; color: var(--dsw-alias-label-primary); }
.msg .mbody h1 { font-size: 15.5px; }
.msg .mbody h2 { font-size: 14.5px; }
.msg .mbody h3 { font-size: 13.5px; }
.msg .mbody h4, .msg .mbody h5, .msg .mbody h6 { font-size: 13px; }
.msg .mbody > :first-child { margin-top: 0; }
.msg .mbody > :last-child { margin-bottom: 0; }
/* \u8868\u683C\u5BBD\u5EA6\u7531\u5217\u5185\u5BB9\u51B3\u5B9A\uFF0C\u5BBD\u8FC7\u6C14\u6CE1\u65F6\u5BB9\u5668\u5185\u6EDA\uFF08\u9875\u5BBD\u4E0D\u968F\u8868\u683C\u53D8\u5BBD\uFF09 */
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
/* \u8282\u70B9\u81EA\u62A5\u9519\u8BEF\uFF08\u4F1A\u8BDD\u6863 turn/end reason=error\uFF09\uFF1A\u6B7B\u56E0\u4E8B\u5B9E\u884C\u2014\u2014\u7EA2\u5DE6\u8FB9\u7EBF\u63D0\u9AD8\u5B58\u5728\u611F\uFF0C\u539F\u6587\u6362\u884C\u4E0D\u622A\u65AD */
.msg.err { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; border-left: 3px solid var(--dsw-static-red-400); border-radius: 0; background: rgba(242, 90, 90, 0.08); padding: 8px 12px; }
.msg.err .ebadge { flex: none; font-size: 11px; font-weight: 600; color: var(--dsw-static-red-400); }
.msg.err .ecode { flex: none; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.msg.err .etext { min-width: 0; color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; overflow-wrap: anywhere; }

/* ---- \u56FE\u5E93\uFF08M21 T21.2\uFF09 ---- */
.gLib { display: flex; gap: 16px; align-items: flex-start; }
/* \u5217\u8868\u662F\u6EDA\u52A8\u533A\u3001\u4E0D\u662F\u9875\u9762\u7684\u957F\u5EA6\u6765\u6E90\uFF1A\u56FE\u8D8A\u6512\u8D8A\u591A\u65F6\u9875\u9AD8\u4E0D\u518D\u8DDF\u7740\u6DA8\uFF08\u5426\u5219\u6574\u9875\u4E00\u6761\u957F\u5217\u8868 +
   \u53F3\u4FA7\u7C98\u9876\u9884\u89C8\u7559\u51FA\u5927\u7247\u7A7A\u767D\uFF09\uFF0C\u5217\u8868\u81EA\u5DF1\u5185\u6EDA\u5E76\u4E0E\u9884\u89C8\u5217\u540C\u9AD8\u540C\u8D77\u6B62\uFF1B\u56FE\u5C11\u65F6\u9AD8\u5EA6\u81EA\u9002\u5E94\uFF0C\u89C2\u611F\u4E0D\u53D8 */
.gLibList {
  width: 340px; flex: none; display: flex; flex-direction: column; gap: 4px;
  position: sticky; top: 0; align-self: flex-start;
  max-height: calc(100vh - 132px); overflow-y: auto;
  scrollbar-gutter: stable; /* \u5185\u6EDA\u6761\u51FA\u73B0/\u6D88\u5931\u4E0D\u6324\u52A8\u884C\u5BBD */
}
/* \u5185\u6EDA\u65F6\u300C\u5DF2\u5F52\u6863\uFF08N\uFF09\u300D\u5207\u6362\u884C\u7559\u5728\u5217\u8868\u9876\uFF08\u5F52\u6863\u6062\u590D\u8DEF\u5F84\u4E0D\u968F\u6EDA\u52A8\u8DD1\u6389\uFF09\uFF1B
   flex:none\u2014\u2014\u5217\u8868\u6709\u4E86 max-height \u540E\u5207\u6362\u884C\u4E5F\u662F\u4F1A\u88AB\u538B\u7F29\u7684 flex \u9879\uFF0C\u7F3A\u5B83\u4F1A\u4ECE 30px \u7F29\u5230 22px */
.gLibList .wbArchToggle { position: sticky; top: 0; z-index: 1; flex: none; background: var(--dsw-alias-bg-base); }
.gLibRow {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px;
  border: 1px solid transparent; cursor: pointer; color: inherit;
}
.gLibRow:hover { background: var(--dsw-alias-bg-layer-2); }
.gLibRow.selected { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.gLibRow .title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gLibRow .badge { flex: none; font-size: 11px; }
.gLibRow .muted { flex: none; font-size: 12px; }
/* \u5DE5\u4EF6\u5217\u7C98\u9876\uFF1A\u804A\u5929\u6EDA\u52A8\u65F6\u9A8C\u8BC1\u5FBD\u6807/\u5B9A\u7A3F\u6309\u94AE\u59CB\u7EC8\u5728\u89C6\u53E3\u5185 */
.gLibPreview {
  flex: 1; min-width: 0; overflow: auto;
  position: sticky; top: 0; align-self: flex-start;
  max-height: calc(100vh - 132px);
}
.gLibPreview .gsvg-wrap { margin-top: 10px; }

/* ---- \u56FE\u5DE5\u574A\uFF08M22\uFF09 ---- */
.studioList { display: flex; flex-direction: column; gap: 4px; max-width: 720px; }
/* \u9996\u9875\u4ECB\u7ECD\u6587\u6848\u4E0E\u65B0\u5EFA\u9762\u677F\u540C\u5217\u5BBD\uFF08720\uFF0C\u907F\u514D\u6587\u672C\u6A2A\u8D2F\u6574\u5C4F\u7684\u6563\u67B6\u89C2\u611F\uFF09 */
.studioIntro { margin: 2px 0 4px; max-width: 720px; }
/* \u65B0\u5EFA\u6784\u56FE\u4F1A\u8BDD\u9762\u677F\uFF1A\u4E0E\u53D1\u8D77 run \u9762\u677F\u540C\u8BBE\u8BA1\u8BED\u6CD5\uFF08layer-2 \u9762\u677F + border-l2 + \u5706\u89D2 16 + \u5E95\u90E8\u52A8\u4F5C\u884C\uFF09\uFF0C
   \u66FF\u6362\u65E9\u524D\u5C0F\u53F7\u62BD\u5C49\u5361\uFF08instCard\uFF09\u9020\u6210\u7684\u300C\u6F14\u793A\u6846\u300D\u611F\uFF1B\u8F93\u5165\u6846\u662F\u9996\u8981\u521B\u4F5C\u9762\uFF0C\u52A0\u9AD8\u52A0\u5185\u886C */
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
/* \u5360\u4F4D\u63D0\u793A\u7EDF\u4E00\u6B21\u7EA7\u6587\u5B57\u8272\uFF08\u6D4F\u89C8\u5668\u9ED8\u8BA4\u5360\u4F4D\u7070\u6DF1\u6D45\u4E0D\u4E00\uFF0C\u843D\u8BBE\u8BA1 token\uFF09 */
.studioCreate textarea::placeholder,
.studioChat .composerBar textarea::placeholder { color: var(--dsw-alias-label-tertiary); opacity: 1; }
/* \u56FE\u5DE5\u574A\u6784\u5EFA\u6309\u94AE\uFF08\u5F00\u59CB\u6784\u56FE\u4F1A\u8BDD / \u53D1\u9001 / \u5B9A\u7A3F\u5165\u56FE\u5E93\uFF09\uFF1A\u4E3B\u64CD\u4F5C\u84DD\u5347\u6863\u4EA7\u54C1\u5316\u2014\u2014\u53BB\u6389\u9ED8\u8BA4\u5C0F\u94AE\u89C2\u611F\uFF0C
   \u63D0\u9AD8\u5B57\u91CD\u4E0E\u5706\u89D2\uFF1Bhover/disabled \u8BED\u4E49\u6CBF\u7528\u5168\u5C40 primary */
.studioCreate button.primary,
.studioChat .composerBar button.primary,
.studioCanvasHead button.primary {
  min-height: 38px; padding: 7px 18px; border-radius: 10px;
  font-size: 14px; font-weight: 500;
}
/* \u56FE\u5DE5\u574A\u5B57\u6BB5\u7126\u70B9\u6001\uFF1A\u4E3B\u64CD\u4F5C\u84DD\u63CF\u8FB9 + \u67D4\u5149\u6655\uFF08\u4EAE\u8272\u4E3B\u9898\u6362\u6DF1\u84DD\u6863\u89C1\u6587\u672B\u5FAE\u8C03\u5757\uFF09 */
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
/* 0 \u8F6E\u6B7B\u4F1A\u8BDD\u884C\uFF1A\u53EF\u8FBE\u4F46\u5F31\u5316\uFF08\u4E0D\u4E0E\u6B63\u5E38\u4F1A\u8BDD\u5E73\u8D77\u5E73\u5750\uFF09 */
.studioRowDead { opacity: 0.55; }
.studioRowDead:hover { opacity: 1; }
/* \u4F1A\u8BDD\u89C6\u56FE\uFF1A\u753B\u5E03\u4E3B\u5217\uFF08\u8349\u7A3F\u56FE = \u5BF9\u8C61\uFF09+ \u804A\u5929\u7A84\u5217\uFF08\u53D1\u9001\u6846\u8D34\u804A\u5929\u5217\u5E95\uFF0C\u4E0D\u968F\u804A\u5929\u6EDA\u52A8\uFF09 */
.studioShell { flex: 1; min-height: 0; display: flex; }
.studioCanvas { flex: 1; min-width: 0; overflow-y: auto; padding: 16px 24px 40px; }
.studioCanvasHead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-height: 32px; }
.studioCanvasBody { margin-top: 10px; }
.studioCanvasEmpty { border: 1px dashed var(--dsw-alias-border-l2); border-radius: 10px; padding: 40px 20px; text-align: center; }
.studioChat {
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
/* \u591A\u8F6E\u5BF9\u8BDD\u89C2\u611F\uFF08\u6784\u56FE\u4F1A\u8BDD\u6309\u8F6E\u7EC4\u7EC7\uFF09\uFF1A\u8F6E\u6807\u663E\u5F0F\u540C\u4E00\u4F1A\u8BDD\u7684\u63A8\u8FDB\uFF1B\u6BCF\u8F6E\u5185\u90E8\u8FC7\u7A0B\uFF08\u7EC4\u88C5\u4E0A\u4E0B\u6587/
   \u73AF\u5883\u6CE8\u5165/\u5DE5\u5177\u8C03\u7528\uFF09\u6298\u53E0\u4E3A\u5BA1\u8BA1\u8DEF\u5F84\uFF0C\u6B63\u6587\u56DE\u590D\u7559\u5728\u4E3B\u6D41 */
.studioTurnNo { margin: 10px 0 2px; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.studioTurnNo:first-child { margin-top: 0; }
.studioFold { margin: 2px 0; }
.studioFold summary { cursor: pointer; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); padding: 2px 0; }
.studioFold summary:hover { color: var(--dsw-alias-label-secondary); }
.studioFold .studioErrors { max-height: 180px; margin-top: 6px; }
.studioFold .msg.tool { margin: 2px 0 0; }
.studioPending { font-size: 12px; }
.studioTask .studioTaskYou { font-weight: 600; white-space: pre-wrap; }

/* ---- \u53D1\u8D77 run\uFF08M26 hero \u5F62\u6001\uFF0Cdsh \u65B0\u5EFA\u4F1A\u8BDD\u84DD\u672C\uFF1A\u524D\u7F6E\u6761\u4EF6 chip \u5316 + \u8F93\u5165\u5361\u4E3B\u89D2\uFF09 ---- */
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
/* \u524D\u7F6E\u6761\u4EF6 chip \u884C\uFF08\u9879\u76EE/\u56FE/\u8D77\u70B9\u5206\u652F\uFF09\uFF1A\u4E00\u884C\u4E09\u5217\u6392\u5B9A\u4E0D\u6362\u884C\u2014\u2014\u9879\u76EE/\u8D77\u70B9\u5B9A\u5BBD\u3001\u56FE\u5360\u4F59\u5BBD\uFF1B
 * flex-wrap \u7684\u81EA\u7136\u6362\u884C\u4F1A\u628A\u7B2C\u4E09\u4E2A chip \u6324\u5230\u7B2C\u4E8C\u884C\uFF08\u6D4F\u89C8\u5668\u9A8C\u6536\u5B9E\u9524\uFF09\uFF0Cgrid \u5217\u6A21\u677F\u6D88\u6B67 */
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
/* \u56FE\u914D\u7F6E\u9762\u677F\uFF08M26\uFF09\uFF1A\u53EF\u89C6\u5316 + \u8282\u70B9\u8986\u76D6\u7F16\u8F91 */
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
/* \u7D27\u51D1\u5F62\u6001\uFF08\u5DE5\u4F5C\u53F0\u5185\u5D4C\uFF09\uFF1Achip \u884C + \u4EFB\u52A1 + \u56FE\u914D\u7F6E\u6298\u53E0 + \u5355\u884C\u5E95\u90E8\uFF08\u9AD8\u7EA7 + \u53D1\u8D77\uFF09 */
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

/* ---- \u6DFB\u52A0\u9879\u76EE\u5F39\u5C42\uFF08\u76EE\u5F55\u6D4F\u89C8\u5668\uFF1B\u7ED3\u6784\u4E0E dsh web \u6DFB\u52A0\u5DE5\u4F5C\u533A DirectoryBrowser \u540C\u6784\uFF09 ---- */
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
/* \u300C\u4F4D\u7F6E\u300D\u884C\uFF1A\u4E3B\u76EE\u5F55 + \u53EF\u8FBE\u76D8\u7B26\uFF08Windows \u591A\u76D8\u7B26\u624D\u5360\u4F4D\uFF1BPOSIX \u65E0\u76D8\u7B26 \u2192 apDrivesEmpty \u6574\u884C\u9690\u85CF\uFF09 */
.apDrives {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  padding: 0 24px 10px;
}
.apDrives.apDrivesEmpty { display: none; }
/* \u526F\u6807\u9898\u91CC\u7684\u76D8\u7B26\u63D0\u793A\uFF1A\u5355\u72EC\u4E00\u884C\uFF08\u7A7A = \u65E0\u76D8\u7B26\u5E73\u53F0\uFF0C\u4E0D\u5360\u884C\uFF09 */
.apDrivesHint:not(:empty) { display: block; margin-top: 2px; }
.apDrivesLabel { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin-right: 2px; }
button.apDrive {
  height: 24px; padding: 0 9px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px;
  background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12.5px;
}
button.apDrive:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
button.apDrive.cur { border-color: var(--dsw-static-deepseek-450); color: var(--dsw-static-deepseek-450); background: rgba(103, 158, 254, 0.12); }
button.apDrive:disabled { opacity: 0.55; cursor: default; }
/* \u8DEF\u5F84\u9762\u5305\u5C51\uFF1A\u5F53\u524D\u76EE\u5F55\u94FE\uFF08\u70B9\u51FB\u56DE\u8DF3\uFF1B\u672B\u4F4D\u7981\u70B9\u53EA\u662F\u5B9A\u4F4D\uFF09 */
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
/* Miller \u53CC\u680F\uFF1A\u9009\u4E2D\u76EE\u5F55\u53F3\u5217\u51FA\u5B50\u76EE\u5F55\uFF1Bhairline \u5206\u9694 */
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
/* \u300C\u5DF2\u6DFB\u52A0/\u9700\u6062\u590D\u300D\u8BF4\u660E\u6761\uFF08\u91CD\u590D\u6DFB\u52A0\u4E0D\u662F\u9519\u8BEF\u2014\u2014\u7EFF\u8FB9\u63D0\u793A\uFF0C\u5F52\u6863\u6001\u6307\u5411\u300C\u6062\u590D\u300D\u52A8\u4F5C\uFF0C\u4E0D\u590D\u7528\u7EA2 error\uFF09 */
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

/* ---- \u6B22\u8FCE\u9875 / \u56FE\u5DE5\u574A\u5360\u4F4D ---- */
.welcome { max-width: 620px; margin: 8vh auto 0; text-align: center; color: var(--dsw-alias-label-secondary); }
.welcome .glyph { font-size: 40px; color: var(--dsw-alias-brand-text); }
.welcome h1 { font-size: 20px; font-weight: 600; color: var(--dsw-alias-label-primary); margin: 12px 0 6px; }
.welcome p { margin: 4px 0; }
.welcome code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 5px; padding: 1px 6px; }
.studio-note { max-width: 680px; }

/* ---- \u4EAE\u8272\u4E3B\u9898\u5FAE\u8C03\uFF08token \u6362\u503C\u5728\u4E0A\u5C42\u522B\u540D\u5757\uFF0C\u6B64\u5904\u53EA\u8865\u786C\u7F16\u7801 400 \u6863/\u6295\u5F71\u7684\u6D45\u5E95\u53EF\u8BFB\u6027\uFF09 ---- */
:root[data-theme='light'] button.primary { color: #fff; }
:root[data-theme='light'] .badge.b-green { color: rgb(22, 163, 74); }
:root[data-theme='light'] .badge.b-amber { color: rgb(180, 83, 9); }
:root[data-theme='light'] .badge.b-blue { color: rgb(29, 78, 216); }
:root[data-theme='light'] .dot.dot-run { background: rgb(37, 99, 235); }
/* \u56FE\u89C6\u56FE\u6587\u5B57\u5149\u6655\u6539\u7EB8\u5E95\u8272\uFF08\u9632\u8FB9\u7EBF\u7A7F\u5B57\uFF0C\u4E0E\u6697\u8272\u8FD1\u9ED1\u5149\u6655\u540C\u6784\uFF09 */
:root[data-theme='light'] .gsvg text { stroke: var(--dsw-static-neutral-bluish-00); }
/* \u8FB9\u7EBF\u5728\u6D45\u5E95\u52A0\u6DF1\u4E00\u6863\uFF1B\u76F8\u4F4D\u540D/\u95E8\u7981/\u8DEF\u7531\u6807\u6CE8 400 \u6863\u4EAE\u8272\u8FC7\u6DE1\uFF0C\u53D6\u6DF1\u6863\uFF08\u63CF\u8FB9\u4FDD\u6301\u7C97\u8272\u5757\u6307\u793A\uFF09 */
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
/* \u56FE\u4F8B\u8272\u5757\u63CF\u8FB9\u8DDF\u968F\u8282\u70B9\u63CF\u8FB9\u6DF1\u4E00\u6863 */
:root[data-theme='light'] .lg-ok { border-color: rgb(22, 163, 74); }
:root[data-theme='light'] .lg-run { border-color: rgb(37, 99, 235); }
:root[data-theme='light'] .lg-ready { border-color: rgb(29, 78, 216); }
:root[data-theme='light'] .lg-fail { border-color: rgb(207, 34, 46); }
/* \u5DE5\u5177\u6D88\u606F\u9519\u8BEF\u6001\uFF08tool \u884C\u5DE6\u7F18 + \u72B6\u6001\u5B57\uFF09 */
:root[data-theme='light'] .msg.tool.terr { border-left-color: rgb(207, 34, 46); }
:root[data-theme='light'] .msg.tool.terr .tstate { color: rgb(207, 34, 46); }
/* \u62BD\u5C49\u6295\u5F71\uFF1A\u767D\u7EB8\u5E95\u9ED1\u5F71\u592A\u91CD\uFF0C\u51CF\u6DE1 */
:root[data-theme='light'] .nodeDrawer { box-shadow: -12px 0 24px rgba(27, 27, 28, 0.12); }
/* \u56FE\u5DE5\u574A\u5B57\u6BB5/\u6309\u94AE\u7126\u70B9\u5149\u6655\uFF1A\u6D45\u5E95\u6362\u6DF1\u4E00\u6863\u4E3B\u64CD\u4F5C\u84DD */
:root[data-theme='light'] .studioCreate textarea:focus,
:root[data-theme='light'] .studioChat .composerBar textarea:focus {
  border-color: rgb(37, 99, 235); box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
}
:root[data-theme='light'] .studioCreate button.primary:focus-visible,
:root[data-theme='light'] .studioChat .composerBar button.primary:focus-visible,
:root[data-theme='light'] .studioCanvasHead button.primary:focus-visible {
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.3);
}

/* ---- \u4E3B\u9898\u5F00\u5173\u6309\u94AE ---- */
.sbTheme { flex: none; }
/* \u6536\u8D77\u6001\uFF08rail\uFF0956px \u53EA\u5BB9\u7EB3\u5355\u94AE\uFF0C\u4E3B\u9898\u94AE\u8BA9\u4F4D\uFF08\u5C55\u5F00\u6001\u968F\u65F6\u53EF\u5207\uFF09 */
.frame[data-collapsed] .sbTheme { display: none; }
`;function bt(t){let n=/^#\/p\/([^/]+)\/r\/([^/]+)\/n\/([^/]+)$/.exec(t);if(n)return{view:"session",slug:decodeURIComponent(n[1]),runId:decodeURIComponent(n[2]),inst:decodeURIComponent(n[3])};let r=/^#\/p\/([^/]+)\/r\/([^/]+)$/.exec(t);if(r)return{view:"run",slug:decodeURIComponent(r[1]),runId:decodeURIComponent(r[2])};let s=/^#\/studio\/([^/]+)$/.exec(t);if(s)return{view:"studioSession",id:decodeURIComponent(s[1])};let a=/^#\/graphs\/([^/]+)$/.exec(t);return a?{view:"graphs",id:decodeURIComponent(a[1])}:/^#\/graphs$/.test(t)?{view:"graphs"}:/^#\/studio$/.test(t)?{view:"studio"}:{view:"dashboard"}}function be(t,n){return`#/p/${encodeURIComponent(t)}/r/${encodeURIComponent(n)}`}function vt(t,n,r){return`#/p/${encodeURIComponent(t)}/r/${encodeURIComponent(n)}/n/${encodeURIComponent(r)}`}var Be="#/graphs",Qt=t=>`#/graphs/${encodeURIComponent(t)}`,Se="#/studio",xt=t=>`#/studio/${encodeURIComponent(t)}`;function ue(t){return t.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;")}function fe(t,n){return t.length>n?`${t.slice(0,n)}\u2026`:t}function e(t,n={},r=[]){let s=document.createElement(t);for(let[a,o]of Object.entries(n))o===!0?s.setAttribute(a,""):typeof o=="string"&&o.length>0&&s.setAttribute(a,o);for(let a of r)a!=null&&s.append(typeof a=="string"?document.createTextNode(a):a);return s}function Je(t){return t==="succeeded"||t==="delivered"?"b-green":t==="failed"?"b-red":t==="running"?"b-amber":t==="ready"?"b-blue":""}function ze(t,n){return n?"dot-gate":t==="delivered"||t==="succeeded"?"dot-ok":t==="failed"||t==="aborted"?"dot-fail":t==="stopped"||t==="stopped-unknown"?"":t==="running"||t==="interrupted"?"dot-run":""}function rr(t,n){let o=Math.max(0,n-t);return o<6e4?{unit:"now",n:0}:o<36e5?{unit:"minutes",n:Math.floor(o/6e4)}:o<864e5?{unit:"hours",n:Math.floor(o/36e5)}:o<30*864e5?{unit:"days",n:Math.floor(o/864e5)}:o<365*864e5?{unit:"months",n:Math.floor(o/(30*864e5))}:{unit:"years",n:Math.floor(o/(365*864e5))}}function ye(t,n=Date.now()){let{unit:r,n:s}=rr(t,n);return r==="now"?"\u521A\u521A":r==="minutes"?`${s}\u5206\u949F`:r==="hours"?`${s}\u5C0F\u65F6`:r==="days"?`${s}\u5929`:r==="months"?`${s}\u4E2A\u6708`:`${s}\u5E74`}function se(t){return e("div",{class:"error"},[t])}function en(t,n=40){let r=t.split(`
`).map(o=>o.trim()),s=r.filter(o=>o.startsWith("\u7528\u6237\u6D88\u606F\uFF1A")).at(-1),a=s!==void 0?s.slice(5):r.find(o=>o.length>0)??"";return fe(a,n)}function Ye(t){let n=/^([\d.]+[kM]?) tok（in (.+?) \/ out (.+?) \/ cacheR (.+?) \/ cacheW (.+?)）$/.exec(t.trim());if(n===null)return{total:t,parts:[]};let r=[["\u8F93\u5165",n[2]],["\u8F93\u51FA",n[3]],["\u7F13\u5B58\u8BFB",n[4]],["\u7F13\u5B58\u5199",n[5]]];return{total:n[1],parts:r.filter(([,s])=>s!=="0").map(([s,a])=>({label:s,value:a}))}}function ke(t){if(t<60)return`${t}s`;let n=Math.floor(t/60),r=t%60;if(t<3600)return r===0?`${n}m`:`${n}m${r}s`;let s=Math.floor(t/3600),a=Math.floor(t%3600/60);return a===0?`${s}h`:`${s}h${a}m`}function wt(t){let r={"budget-exhausted":"\u9884\u7B97\u8017\u5C3D",crash:"\u8FDB\u7A0B\u5D29\u6E83",timeout:"\u8D85\u65F6",contract:"\u4EA7\u7269\u5951\u7EA6\u4E0D\u7B26"}[t];return r!==void 0?`${r}\uFF08${t}\uFF09`:t}async function ne(t,n){let r=await fetch(t,n),s=await r.text(),a=null;try{a=s.length>0?JSON.parse(s):null}catch{a=null}if(!r.ok){let o=a!==null&&typeof a=="object"&&"error"in a?String(a.error):`${r.status} ${r.statusText}`;throw new Error(o)}return a}var de=(t,n)=>`/api/projects/${encodeURIComponent(t)}/runs/${encodeURIComponent(n)}`,at=(t,n,r)=>`${de(t,n)}/artifacts/${r.split("/").map(encodeURIComponent).join("/")}`,j={projects:()=>ne("/api/projects"),graphs:()=>ne("/api/graphs"),presets:()=>ne("/api/presets"),models:()=>ne("/api/models"),runs:t=>ne(`/api/projects/${encodeURIComponent(t)}/runs`),postRun:(t,n)=>ne(`/api/projects/${encodeURIComponent(t)}/runs`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(n)}),spawnStatus:t=>ne(`/api/spawns/${t}`),branches:t=>ne(`/api/projects/${encodeURIComponent(t)}/branches`),source:t=>ne(`/api/projects/${encodeURIComponent(t)}/source`),exitMode:(t,n)=>ne(`/api/projects/${encodeURIComponent(t)}/exit-mode?into=${encodeURIComponent(n)}`),fsList:t=>ne(`/api/fs/list${t!==void 0?`?path=${encodeURIComponent(t)}`:""}`),addProject:t=>ne("/api/projects",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({path:t})}),report:(t,n)=>ne(`${de(t,n)}/report`),fetchInto:(t,n,r)=>ne(`${de(t,n)}/fetch`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({into:r})}),mergeInto:(t,n,r,s)=>ne(`${de(t,n)}/merge`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({into:r,...s!==void 0?{branch:s}:{}})}),prInto:(t,n,r,s)=>ne(`${de(t,n)}/pr`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({into:r,...s!==void 0?{base:s}:{}})}),detail:(t,n)=>ne(de(t,n)),integration:(t,n,r,s)=>{let a=[];r!==void 0&&r.length>0&&a.push(`into=${encodeURIComponent(r)}`),s!==void 0&&s.length>0&&a.push(`branch=${encodeURIComponent(s)}`);let o=a.length>0?`?${a.join("&")}`:"";return ne(`${de(t,n)}/integration${o}`)},graph:(t,n)=>ne(`${de(t,n)}/graph`),graphById:t=>ne(`/api/graphs/${encodeURIComponent(t)}`),artifacts:(t,n)=>ne(`${de(t,n)}/artifacts`),artifactText:async(t,n,r)=>{let s=await fetch(at(t,n,r));if(!s.ok)throw new Error(`\u5236\u54C1\u8BFB\u53D6\u5931\u8D25\uFF1A${s.status}`);return s.text()},confirm:(t,n,r)=>ne(`${de(t,n)}/confirm`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(r?{abort:!0}:{})}),resume:(t,n)=>ne(`${de(t,n)}/resume`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}),stop:(t,n)=>ne(`${de(t,n)}/stop`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}),saveGraph:(t,n)=>ne(`${de(t,n)}/save-graph`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}),session:(t,n,r)=>ne(`${de(t,n)}/insts/${encodeURIComponent(r)}/session`),studioSessions:()=>ne("/api/studio/sessions"),studioCreate:t=>ne("/api/studio/sessions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(t)}),studioSnapshot:t=>ne(`/api/studio/sessions/${encodeURIComponent(t)}`),studioSend:(t,n)=>ne(`/api/studio/sessions/${encodeURIComponent(t)}/messages`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:n})}),studioFinalize:t=>ne(`/api/studio/sessions/${encodeURIComponent(t)}/finalize`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})},tn=(t,n)=>`${de(t,n)}/events`,nn=(t,n,r)=>`${de(t,n)}/insts/${encodeURIComponent(r)}/session/stream`,rn=t=>`/api/studio/sessions/${encodeURIComponent(t)}/stream`;var sn="dsh-orchestra:archivedProjects",yt="dsh-orchestra:archived-changed";function kt(t){if(t===null)return[];try{let n=JSON.parse(t);return Array.isArray(n)?n.filter(r=>typeof r=="string"):[]}catch{return[]}}function Ae(t,n){return t.filter(r=>!n.has(r.slug))}function ve(){if(typeof localStorage>"u")return new Set;try{return new Set(kt(localStorage.getItem(sn)))}catch{return new Set}}function sr(t){if(!(typeof localStorage>"u"))try{localStorage.setItem(sn,JSON.stringify([...t]))}catch{}}function ar(){typeof window>"u"||window.dispatchEvent(new CustomEvent(yt))}function Xe(t,n){let r=ve();n?r.add(t):r.delete(t),sr(r),ar()}function Fe(t){return typeof window>"u"?()=>{}:(window.addEventListener(yt,t),()=>window.removeEventListener(yt,t))}var an="dsh-orchestra:archivedGraphs",Rt="dsh-orchestra:archived-graphs-changed";function Ze(t,n){return t.filter(r=>!n.has(r.id))}function Le(){if(typeof localStorage>"u")return new Set;try{return new Set(kt(localStorage.getItem(an)))}catch{return new Set}}function ir(t){if(!(typeof localStorage>"u"))try{localStorage.setItem(an,JSON.stringify([...t]))}catch{}}function or(){typeof window>"u"||window.dispatchEvent(new CustomEvent(Rt))}function $t(t,n){let r=Le();n?r.add(t):r.delete(t),ir(r),or()}function on(t){return typeof window>"u"?()=>{}:(window.addEventListener(Rt,t),()=>window.removeEventListener(Rt,t))}var lr=["failed","running","orphan","ready","succeeded","cancelled"];function ln(t){return lr.find(n=>t.includes(n))}var it=150,dr=50,Ct=72,dn=24,ot=16,Te=44;function cr(t){let n=new Map,r=new Set,s=l=>{let d=n.get(l);if(d!==void 0)return d;if(r.has(l))return 0;r.add(l);let p=0;for(let h of t.edges)if(h.to===l)for(let b of h.from)p=Math.max(p,s(b)+1);return r.delete(l),n.set(l,p),p},a=new Map;for(let l of Object.keys(t.nodes)){let d=s(l),p=a.get(d)??[];p.push(l),a.set(d,p)}let o={};for(let[l,d]of a)d.forEach((p,h)=>{o[p]={layer:l,row:h}});return o}function cn(t,n){let r=new Map;for(let a of t){let o=r.get(a.node);o===void 0&&(o={phases:[],tracks:0,attempt:0,tokens:[]},r.set(a.node,o)),o.tracks+=1,o.attempt=Math.max(o.attempt,a.attempt),o.phases.push(a.phase),a.usage!==void 0&&a.usage.length>0&&o.tokens.push(a.usage)}let s=new Map;for(let[a,o]of r){let l=ln(o.phases),d=new Map(t.filter($=>$.node===a).map($=>[$.inst,$.attempt])),p=d.size>0?Math.max(...d.values()):0,h=(n??[]).filter($=>d.get($.inst)===p),b=h.some($=>$.verdict==="red")?"red":h.some($=>$.verdict==="green")?"green":void 0;s.set(a,{tracks:o.tracks,attempt:o.attempt,...l!==void 0?{phase:l}:{},...b!==void 0?{verdict:b}:{},...o.tokens.length>0?{token:ur(o.tokens),tokenDetail:o.tokens.join(" | ")}:{}})}return s}function ur(t){return`${t.map(n=>Ye(n).total).join("/")} tok`}var J=t=>Math.round(t);function pr(t){return t==="failed"?"gn-fail":t==="running"?"gn-run":t==="orphan"?"gn-idle":t==="ready"?"gn-ready":t==="succeeded"||t==="delivered"?"gn-ok":""}function Me(t,n,r,s,a){let o=a??{},l=Object.values(o).some(f=>f.length>0),d=l?64:dr,p=19,h=l?32:34,b=45,$=l?57:46,C=Object.keys(t.nodes).reduce((f,F)=>Math.max(f,F.length),0),M=l?Math.max(...Object.values(o).map(f=>f.length)):0,R=Math.min(Math.max(it,C*7.5+18,M*6+18),it+Ct-24),E=Math.floor((R-18)/6),L=Math.floor((R-18)/7.5),y=cr(t),x=Object.values(y).map(f=>f.layer),T=Object.values(y).map(f=>f.row),D=Math.max(0,...x),V=Math.max(0,...T),v=f=>{let F=f.scope.kind==="edge"?f.scope.to:f.scope.node,G=y[f.goto]!==void 0&&y[F]!==void 0?y[f.goto].layer<y[F].layer:!0;return{trigger:F,goto:f.goto,backward:G}},U=t.failureRoutes.some(f=>v(f).backward),W=t.failureRoutes.some(f=>!v(f).backward)?Te+12:0,X=U?Te+26:0,A=f=>ot+(y[f]?.layer??0)*(it+Ct),c=f=>ot+W+(y[f]?.row??0)*(d+dn),m=ot*2+D*(it+Ct)+R,H=ot*2+W+V*(d+dn)+d+X,k=[`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${m} ${H}" width="${m}" height="${H}" role="img" class="gsvg">`,"<defs>",'<marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#57606a"/></marker>','<marker id="arrR" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#cf222e"/></marker>',"</defs>"],Y=[];for(let f of t.edges){for(let F of f.from){let G=A(F)+R,ee=c(F)+d/2,B=A(f.to),S=c(f.to)+d/2,q=(y[f.to]?.layer??0)-(y[F]?.layer??0)>1?`M ${J(G)} ${J(ee)} Q ${J((G+B)/2)} ${J((ee+S)/2+60*((y[F]?.row??0)<=(y[f.to]?.row??0)?1:-1))}, ${J(B)} ${J(S)}`:`M ${J(G)} ${J(ee)} L ${J(B)} ${J(S)}`;k.push(`<path class="gedge" d="${q}" />`)}if(f.when!==void 0){let F=f.from.reduce((S,K)=>S+A(K)+R,0)/f.from.length,ee=(f.from.reduce((S,K)=>S+c(K)+d/2,0)/f.from.length+c(f.to)+d/2)/2,B=J((F+A(f.to))/2);Y.push(`<text class="gwhen" text-anchor="middle" x="${B}" y="${J(ee-20)}"><tspan x="${B}" dy="0">when</tspan><tspan x="${B}" dy="11">${ue(f.when)}</tspan></text>`)}}for(let[f,F]of Object.entries(t.nodes)){let G=n.get(f),ee=G===void 0?"":pr(G.phase),B=F.preset.raw+(F.fanout!==void 0?" \xB7 fanout":""),S=fe(B,E),K=o[f]??"",q=[];G!==void 0&&G.tracks>1&&q.push(`\xD7${G.tracks}`),G!==void 0&&G.attempt>1&&q.push(`att${G.attempt}`),G?.token!==void 0&&q.push(G.token);let Z=q.join(" \xB7 "),w=Z.length>0?fe(Z,E):"",P=fe(f,L),I=G?.tokenDetail??Z,te=G?.verdict!==void 0?`<circle class="gv gv-${G.verdict}" cx="${J(A(f)+R-9)}" cy="${J(c(f)+10)}" r="5"><title>\u9A8C\u8BC1 ${G.verdict}</title></circle>`:"";k.push(`<g class="gnode${ee.length>0?` ${ee}`:""}${s===f?" gsel":""}" data-node="${ue(f)}">`,`<rect x="${J(A(f))}" y="${J(c(f))}" width="${R}" height="${d}" rx="7" />`,`<text class="gname" x="${J(A(f)+9)}" y="${J(c(f)+p)}"><title>${ue(f)}</title>${ue(P)}</text>`,`<text class="gpreset" x="${J(A(f)+9)}" y="${J(c(f)+h)}"><title>${ue(B)}</title>${ue(S)}</text>`,K.length>0?`<text class="gmodel" x="${J(A(f)+9)}" y="${J(c(f)+b)}"><title>${ue(K)}</title>${ue(K)}</text>`:"",w.length>0?`<text class="goverlay" x="${J(A(f)+9)}" y="${J(c(f)+$)}"><title>${ue(I)}</title>${ue(w)}</text>`:"",te,"</g>")}k.push(...Y);for(let f of t.interrupts){if(t.edges.find(w=>w.to===f.edge.to&&w.from.includes(f.edge.from))===void 0)continue;let G=A(f.edge.from)+R,ee=c(f.edge.from)+d/2,B=A(f.edge.to),S=c(f.edge.to)+d/2,K=r.gates.some(w=>w.from===f.edge.from&&w.to===f.edge.to),q=J((G+B)/2),Z=J((ee+S)/2)+16;k.push(`<text class="${K?"ggate-on":"ggate"}" text-anchor="middle" x="${q}" y="${Z}"><tspan x="${q}" dy="0">\u95E8\u7981</tspan><tspan x="${q}" dy="11">${ue(`${f.on.raw}${K?"\uFF08\u5DF2\u89E6\u53D1\uFF09":""}`)}</tspan></text>`)}return t.failureRoutes.forEach((f,F)=>{let{trigger:G,goto:ee,backward:B}=v(f);if(y[G]===void 0||y[ee]===void 0)return;let S=r.routes.some(I=>I.from===G&&I.to===ee&&I.on===f.on.raw),K=(F%3-1)*20,q=`on ${f.on.raw} \u2192 ${ee}`+(f.max!==void 0?` \xD7max${f.max}`:"")+(f.with.length>0?` \xB7 with: ${f.with.join(", ")}`:""),Z,w,P;if(B){let I=A(G)+R/2+K,te=c(G)+d,ae=A(ee)+R/2,ie=c(ee)+d;Z=`M ${J(I)} ${J(te)} C ${J(I)} ${J(te+Te)}, ${J(ae)} ${J(ie+Te)}, ${J(ae)} ${J(ie)}`,w=(I+ae)/2,P=Math.max(te,ie)+Te*.78+F*11}else{let I=A(G)+R/2+K,te=c(G),ae=A(ee)+R/2,ie=c(ee);Z=`M ${J(I)} ${J(te)} C ${J(I)} ${J(te-Te)}, ${J(ae)} ${J(ie-Te)}, ${J(ae)} ${J(ie)}`,w=(I+ae)/2,P=Math.min(te,ie)-Te*.78-F*11}k.push(`<path class="${S?"groute-on":"groute"}" d="${Z}" />`),k.push(`<text class="${S?"groute-label-on":"groute-label"}" text-anchor="middle" x="${J(w)}" y="${J(P)}">${ue(q)}</text>`)}),k.push("</svg>"),k.filter(f=>f.length>0).join("")}function gr(t,n){if(t===null)return!0;if(/^\d+\.\d+\.\d+$/.test(t))return t===n;let r=/^(\d+)(?:\.(\d+))?\.x$/.exec(t);if(r===null)return!1;let[s,a]=n.split(".").map(Number);return Number(r[1])!==s?!1:r[2]===void 0||Number(r[2])===a}function lt(t,n){let r=n.find(s=>s.id===t.preset.id)??null;return{spec:r,rangeMiss:r!==null&&!gr(t.preset.range,r.version)}}function fr(t,n){return n.channel==="git"?`${t} = \u5B9E\u4F8B\u5206\u652F\u4E0A\u7684\u63D0\u4EA4\uFF08git \u4FE1\u9053\uFF0C\u4EE3\u7801\u6539\u52A8\u5373\u5236\u54C1\uFF09`:`${t} = \u6587\u4EF6 ${n.path??"?"}\uFF08file \u4FE1\u9053\uFF09`}function hr(t){if(t===null)return null;let n=[t.name,t.description].filter(r=>typeof r=="string"&&r.length>0);return n.length===0?null:n.length===1?n[0]:`${n[0]}\uFF1A${n[1]}`}function He(t){return t>=1e6?`${(t/1e6).toFixed(t%1e6===0?0:1)}M`:t>=1e3?`${Math.round(t/1e3)}k`:String(t)}var Et=null;function Ie(){return Et===null&&(Et=j.presets().then(t=>t.presets).catch(()=>null)),Et}var St=null;function dt(){return St===null&&(St=j.models().catch(()=>null)),St}function Ne(t,n,r){let s=e("div",{class:"nodeInfoCard"}),a=t.nodes[n];if(a===void 0)return s.append(e("div",{class:"muted"},["\u56FE\u6570\u636E\u4E2D\u65E0\u6B64\u8282\u70B9\u58F0\u660E"])),s;let o=r===null?null:lt(a,r),l=o?.spec??null,d=e("div",{class:"kv nodeInfoHead"},[e("span",{class:"mono"},[a.preset.raw]),l!==null?e("span",{class:"muted mono"},[`\u6CE8\u518C\u8868 ${l.id}@${l.version}`]):r===null?e("span",{class:"muted"},["\u5951\u7EA6\u6E05\u5355\u8BFB\u53D6\u4E2D/\u4E0D\u53EF\u5F97\u2014\u2014\u4EE5\u4E0B\u6309\u56FE\u5185\u58F0\u660E\u5C55\u793A"]):e("span",{class:"muted"},["\u6CE8\u518C\u8868\u65E0\u6B64 preset\u2014\u2014\u4EE5\u4E0B\u6309\u56FE\u5185\u58F0\u660E\u5C55\u793A"]),...o?.rangeMiss===!0?[e("span",{class:"badge b-amber"},["\u7248\u672C\u4E0D\u5728\u5F15\u7528\u8303\u56F4"])]:[]]),p=l!==null?Object.entries(l.outputs):[],h=p.length>0?e("div",{class:"kv"},[e("span",{class:"muted"},["\u4EA7\u51FA\uFF1A"]),e("div",{class:"nodeInfoLines"},p.map(([v,U])=>e("div",{},[fr(v,U)])))]):e("div",{class:"kv"},[e("span",{class:"muted"},["\u4EA7\u51FA\uFF1A"]),e("span",{},[a.produces.join("\u3001")||"\uFF08\u56FE\u58F0\u660E\u4E3A\u7A7A\uFF09"])]),b=l?.consumes??a.consumes,$=e("div",{class:"kv"},[e("span",{class:"muted"},["\u5403\u8FDB\uFF1A"]),e("span",{},[b.length>0?b.join("\u3001"):"\u65E0\uFF08\u6E90\u5934\u8282\u70B9\uFF09"])]),C=l!==null?Object.entries(l.evidence):[],M=C.length>0?[e("div",{class:"kv"},[e("span",{class:"muted"},["\u8BC1\u636E\u4F34\u968F\uFF1A"]),e("span",{},[C.map(([v,U])=>`${v} \u2190 ${U.requires}`).join("\uFF0C")])])]:[],R=l?.budget,E=R!==void 0?[`\u65F6\u9650 \u2264${ke(R.wall_clock_s)}`,...R.max_attempts!==void 0?[`\u5C1D\u8BD5 \u2264${R.max_attempts}`]:[],...R.max_tokens!==void 0?[`token \u2264${He(R.max_tokens)}`]:[]].join(" \xB7 "):null,L=[];a.fanout!==void 0&&L.push(`fanout\uFF1A\u5B9E\u4F8B\u6570 N \u53D6\u81EA ${a.fanout.source} \u5236\u54C1\u7684 ${a.fanout.count} \u5B57\u6BB5`);let y=t.retry[n];y!==void 0&&L.push(`\u56FE\u58F0\u660E\u91CD\u8BD5\uFF1A\u6700\u591A ${y.max} \u6B21`);let x=hr(l),T=x!==null?[e("div",{class:"kv nodeInfoDesc"},[x])]:[],D=l?.completion,V=D!==void 0?[e("details",{class:"nodeInfoCompletion"},[e("summary",{},["\u5B8C\u6210\u6807\u51C6 / \u6307\u4EE4\u539F\u6587"]),e("pre",{},[D])])]:[];return s.append(d,...T,$,h,...M,...E!==null?[e("div",{class:"kv muted"},[`\u9884\u7B97\uFF1A${E}`])]:[],...l?.modelRequires?.includes("vision")?[e("div",{class:"kv"},[e("span",{class:"muted"},["\u6A21\u578B\uFF1A"]),e("span",{},["\u9700\u8981 vision\uFF08\u53D1\u8D77\u671F\u5BF9\u6709\u6548\u578B\u53F7\u505A image \u58F0\u660E\u786C\u62E6\u622A\uFF0CADR-016 \u4FEE\u8BA2\u56DB\uFF09"])])]:[],...L.length>0?[e("div",{class:"kv muted"},L.map((v,U)=>U>0?` \xB7 ${v}`:v))]:[],...V),s}function mr(t,n,r){return r?.model!==void 0?r.model:n?.model??null}function br(t){let n=t.indexOf("/");return(n>=0?t.slice(n+1):t).replace(/^deepseek-v4-/,"")}function vr(t){let n=t.indexOf("/");return n>=0?t.slice(n+1):t}function un(t,n,r,s){let a={};if(n===null||r===null)return a;for(let[o,l]of Object.entries(t.nodes)){let d=lt(l,n).spec,h=mr(l,d,s[o])??r.default??"";h.length>0&&(a[o]=vr(h))}return a}function pn(t,n,r,s){let a={};for(let[o,l]of Object.entries(s??{}))a[o]={model:l};return un(t,n,r,a)}function xr(t,n,r){if(!t?.modelRequires?.includes("vision")||n?.model===void 0||r===null)return null;let s=n.model.indexOf("/");if(s<=0)return null;let a=r.groups.find(o=>o.provider===n.model.slice(0,s))?.models.find(o=>o.id===n.model.slice(s+1));return a===void 0?"\u6240\u9009\u578B\u53F7\u4E0D\u5728\u76EE\u5F55\u5185\u2014\u2014\u53D1\u8D77\u65F6\u65E0\u80FD\u529B\u58F0\u660E\u4E8B\u5B9E\uFF0C\u5C06\u653E\u884C\u5E76\u7531 dsh \u8BF7\u6C42\u671F\u515C\u5E95":a.inputModalities?.includes("image")?null:"\u8BE5\u8282\u70B9\u9700\u8981 vision\uFF08model_requires\uFF09\uFF0C\u6240\u9009\u578B\u53F7\u65E0 image \u8F93\u5165\u58F0\u660E\u2014\u2014\u53D1\u8D77\u5C06\u88AB\u62D2\u7EDD\uFF08CLI \u786C\u62E6\u622A\uFF09"}function gn(t){let n={},r={},s={},a={};for(let[o,l]of Object.entries(t))l.model!==void 0&&(n[o]=l.model),l.effort!==void 0&&(r[o]=l.effort),l.budget!==void 0&&(s[o]=l.budget),l.time!==void 0&&(a[o]=l.time);return{...Object.keys(n).length>0?{nodeModels:n}:{},...Object.keys(r).length>0?{nodeEfforts:r}:{},...Object.keys(s).length>0?{nodeBudgets:s}:{},...Object.keys(a).length>0?{nodeTimes:a}:{}}}function fn(){let t=e("div",{class:"launchGraphPanel","aria-label":"\u56FE\u4E0E\u8282\u70B9\u914D\u7F6E"}),n=e("div",{class:"gsvg-wrap launchGraphSvg"}),r=e("div",{class:"launchNodeCfg"}),s=e("div",{class:"launchOvChips"}),a=e("div",{class:"launchGraphTitle muted"},["\u70B9\u51FB\u8282\u70B9\u914D\u7F6E\u6A21\u578B\u3001\u601D\u8003\u6DF1\u5EA6\u3001token \u4E0A\u9650\u4E0E\u65F6\u9650\uFF08\u4E0D\u6539\u52A8 = \u8DDF\u968F\u8282\u70B9\u9ED8\u8BA4 / \u5168\u5C40\u57FA\u7EBF\uFF09"]);t.append(a,n,r,s),t.style.display="none";let o=null,l=null,d=null,p=null,h=null,b={};Ie().then(E=>{d=E,C(),R()}),dt().then(E=>{p=E,C(),R()}),n.addEventListener("click",E=>{let y=E.target.closest("g.gnode")?.getAttribute("data-node")??null;y!==null&&y!==h&&(h=y,C(),R())});let $=()=>l?.available===!0&&l.graph!==void 0?l.graph:null;function C(){let E=$();if(E===null){n.replaceChildren(e("div",{class:"muted launchGraphFallback"},["\u56FE\u5185\u5BB9\u4E0D\u53EF\u8BFB\uFF08",l?.reason??"\u672A\u77E5\u539F\u56E0","\uFF09"]));return}let L=new Map;for(let[y,x]of Object.entries(b)){let T=[];x.budget!==void 0&&T.push(`\u2264${He(x.budget)}`),x.time!==void 0&&T.push(`\u23F1${ke(x.time)}`),T.length>0&&L.set(y,{tracks:0,attempt:0,token:T.join(" \xB7 ")})}n.innerHTML=Me(E,L,{gates:[],routes:[]},h,un(E,d,p,b)),M()}function M(){let E=Object.entries(b);if(E.length===0){s.replaceChildren(),s.style.display="none";return}s.style.display="";let L=y=>{let x=b[y],T=[];x.model!==void 0&&T.push(br(x.model)),x.effort!==void 0&&T.push(`\u6DF1\u5EA6 ${x.effort}`),x.budget!==void 0&&T.push(`\u2264${He(x.budget)}`),x.time!==void 0&&T.push(`\u23F1${ke(x.time)}`);let D=e("button",{class:"launchOvX",title:"\u6E05\u9664\u8BE5\u8282\u70B9\u8986\u76D6"},["\xD7"]);return D.addEventListener("click",()=>{delete b[y],C(),R()}),e("span",{class:"launchOvChip"},[e("span",{class:"mono"},[y]),` ${T.join(" \xB7 ")}`,D])};s.replaceChildren(e("span",{class:"muted launchOvChipsLabel"},["\u5DF2\u8986\u76D6\uFF1A"]),...E.map(([y])=>L(y)))}function R(){let E=$();if(E===null||h===null||E.nodes[h]===void 0){r.replaceChildren(),r.style.display="none";return}r.style.display="";let L=h,y=E.nodes[L],x=d!==null?lt(y,d).spec:null,T=b[L],D=e("select"),V=x?.model??p?.default,v=e("option",{},[V!==void 0?`default (${V})`:"default"]);v.value="",D.append(v);for(let k of p?.groups??[]){let Y=e("optgroup",{label:k.provider});for(let f of k.models){let F=f.inputModalities?.includes("image")?`${f.id} \xB7 vision`:f.id,G=e("option",{},[F]);G.value=`${k.provider}/${f.id}`,Y.append(G)}D.append(Y)}D.value=T?.model??"";let U=e("div",{class:"muted launchVisionWarn"}),_=()=>{let k=xr(x,b[L],p);U.textContent=k??"",U.style.display=k!==null?"":"none"};D.addEventListener("change",()=>{let k=b[L]??{};D.value===""?delete k.model:k.model=D.value,Object.keys(k).length===0?delete b[L]:b[L]=k,_(),C(),M()}),_();let W=e("select"),X=e("option",{},[`default (${p?.reasoningEffort??"high"})`]);X.value="",W.append(X);for(let k of["off","high","max"]){let Y=e("option",{},[k]);Y.value=k,W.append(Y)}W.value=T?.effort??"",W.addEventListener("change",()=>{let k=b[L]??{};W.value===""?delete k.effort:k.effort=W.value,Object.keys(k).length===0?delete b[L]:b[L]=k,M()});let A=e("input",{type:"number",min:"1"}),c=x?.budget.max_tokens;A.placeholder=c!==void 0?`${He(c)}\uFF08preset \u5951\u7EA6\uFF09`:"preset \u672A\u8BBE\u4E0A\u9650\uFF08\u6E05\u7A7A = \u4E0D\u8BBE\uFF09",A.value=T?.budget!==void 0?String(T.budget):"",A.addEventListener("input",()=>{let k=b[L]??{},Y=A.value.trim(),f=Y.length>0?Number(Y):NaN;Number.isInteger(f)&&f>0?k.budget=f:delete k.budget,Object.keys(k).length===0?delete b[L]:b[L]=k,A.setCustomValidity(Number.isInteger(f)||Y.length===0?"":"\u987B\u4E3A\u6B63\u6574\u6570"),C()});let m=e("input",{type:"number",min:"1",title:"\u5899\u949F\u65F6\u9650\uFF08\u79D2\uFF09"}),H=x?.budget.wall_clock_s;m.placeholder=H!==void 0?`${H}\uFF08preset \u5951\u7EA6 ${ke(H)}\uFF09`:"\u79D2",m.value=T?.time!==void 0?String(T.time):"",m.addEventListener("input",()=>{let k=b[L]??{},Y=m.value.trim(),f=Y.length>0?Number(Y):NaN;Number.isInteger(f)&&f>0?k.time=f:delete k.time,Object.keys(k).length===0?delete b[L]:b[L]=k,m.setCustomValidity(Number.isInteger(f)||Y.length===0?"":"\u987B\u4E3A\u6B63\u6574\u6570\uFF08\u79D2\uFF09"),C()}),r.replaceChildren(e("div",{class:"launchNodeCfgHead"},[e("span",{class:"mono"},[L]),e("span",{class:"muted mono"},[y.preset.raw])]),e("div",{class:"launchNodeCfgRow"},[e("div",{class:"cell"},[e("label",{},["\u6A21\u578B"]),D]),e("div",{class:"cell"},[e("label",{},["\u601D\u8003\u6DF1\u5EA6"]),W]),e("div",{class:"cell"},[e("label",{},["token \u4E0A\u9650"]),A]),e("div",{class:"cell"},[e("label",{},["\u65F6\u9650\uFF08\u79D2\uFF09"]),m])]),U)}return{node:t,setGraph(E){let L=E!==null&&E.length>0?E:null;if(L!==o){if(o=L,l=null,h=null,b={},L===null){t.style.display="none",C(),R();return}t.style.display="",n.replaceChildren(e("div",{class:"muted"},["\u56FE\u8BFB\u53D6\u4E2D\u2026"])),j.graphById(L).then(y=>{o===L&&(l=y,C(),R())}).catch(y=>{o===L&&(l={available:!1,graphId:L,reason:y.message},C())})}},overrides:()=>b,dispose(){}}}var Lt="dsh-orchestra:launchDraft",wr=["task","slug","graph","base","budget","jobs"];function yr(t){if(t===null)return null;try{let n=JSON.parse(t);if(n===null||typeof n!="object")return null;let r=n,s={};for(let a of wr){if(typeof r[a]!="string")return null;s[a]=r[a]}return s}catch{return null}}function Tt(){try{let t=globalThis.localStorage;return t!==null&&typeof t=="object"?t:null}catch{return null}}function hn(){let t=Tt();if(t===null)return null;try{return yr(t.getItem(Lt))}catch{return null}}function mn(t){let n=Tt();if(n!==null)try{n.setItem(Lt,JSON.stringify(t))}catch{}}function bn(){let t=Tt();if(t!==null)try{t.removeItem(Lt)}catch{}}function ct(t={}){let{prefillSlug:n,prefillGraphId:r,heading:s,onCancel:a,onNavigate:o,compact:l}=t,d=hn(),p=d!==null&&d.base!==""?d.base:null,h=e("select"),b=e("textarea",{placeholder:"\u8981\u4EA4\u4ED8\u4EC0\u4E48\uFF1F\uFF08\u4EFB\u52A1\u6587\u672C\uFF0C\u5FC5\u586B\uFF09"}),$=e("select"),C=e("select"),M=e("input",{type:"number",min:"1",placeholder:"\u6E05\u7A7A = CLI \u9ED8\u8BA4\uFF08\u4E0D\u8BBE\u9884\u7B97\uFF09"});M.value="800000";let R=e("input",{type:"number",min:"1",placeholder:"\u7559\u7A7A = \u9ED8\u8BA4\u6863\u4F4D"}),E=e("div",{class:"launchStatus"},[]),L=e("button",{class:"primary"},["\u53D1\u8D77"]),y=e("button",{},["\u53D6\u6D88"]);a!==void 0&&y.addEventListener("click",a),d!==null&&(b.value=d.task,M.value=d.budget,R.value=d.jobs);let x=()=>{mn({task:b.value,slug:h.value,graph:$.value,base:C.value,budget:M.value,jobs:R.value})};for(let[B,S]of[[b,"input"],[h,"change"],[$,"change"],[C,"change"],[M,"input"],[R,"input"]])B.addEventListener(S,x);let T=e("details",{},[e("summary",{},["\u9AD8\u7EA7"]),e("div",{class:"row"},[e("label",{},["run \u7EA7 token \u9884\u7B97\uFF08\u9ED8\u8BA4 0.8M\uFF0Ccomposer \u51B3\u7B56\u8F93\u5165\uFF09"]),M]),e("div",{class:"row"},[e("label",{},["\u5E76\u53D1\u69FD"]),R])]),D=(B,S)=>e("span",{class:"lchip"},[e("span",{class:"lchipTag"},[B]),S]),V=e("div",{class:"launchChips"},[D("\u9879\u76EE",h),D("\u56FE",$),D("\u8D77\u70B9\u5206\u652F",C)]),v=fn(),U=l?e("details",{class:"launchGraphFold"},[e("summary",{},["\u8282\u70B9\u914D\u7F6E\uFF08\u9009\u56FE\u540E\u53EF\u914D\u6A21\u578B\u6863 / token \u4E0A\u9650\uFF09"]),v.node]):v.node,_=()=>{l&&(U.open=!0)},W=()=>{l&&(U.hidden=$.value==="")};W(),$.addEventListener("change",()=>{v.setGraph($.value),W(),$.value!==""&&_()});let X=e("div",{class:`launchCard${l?" dashCompact":""}`,...s!==void 0?{role:"dialog","aria-label":s}:{}},l?[...s!==void 0?[e("h2",{},[s])]:[],V,e("div",{class:"row"},[b]),U,e("div",{class:"foot dashFoot"},[T,e("span",{class:"grow"}),L]),E]:[...s!==void 0?[e("h2",{},[s])]:[],V,e("div",{class:"row"},[b]),U,T,E,e("div",{class:"foot"},[...a!==void 0?[y]:[],L])]),A=()=>{E.querySelector(".error")?.remove()};b.addEventListener("input",A),h.addEventListener("change",A);let c=()=>{let B=e("option",{},["\uFF08\u6E90\u4ED3\u5E93\u9ED8\u8BA4\u5206\u652F\uFF09"]);return B.value="",B},m=B=>{B!==""&&j.branches(B).then(({branches:S})=>{let K=C.value;C.replaceChildren(c());for(let Z of S)C.append(e("option",{value:Z},[Z]));let q=p??K;p=null,[...C.options].some(Z=>Z.value===q)&&(C.value=q)}).catch(()=>{p=null,C.replaceChildren(c())})};h.addEventListener("change",()=>{p=null,m(h.value)});let H=(B,S)=>{h.replaceChildren();for(let K of B){let q=e("option",{value:K.slug},[K.slug]);K.slug===S&&(q.selected=!0),h.append(q)}},k=async()=>{try{let B=h.value,{projects:S}=await j.projects();H(Ae(S,ve()),B),h.value!==""&&h.value!==B&&m(h.value)}catch{}},Y=Fe(()=>{k()}),f=(B,S)=>{$.replaceChildren();let K=e("option",{},["\uFF08agent \u73B0\u573A\u6784\u56FE\u2014\u2014\u7F3A\u7701\uFF09"]);K.value="",$.append(K);for(let q of B){let Z=e("option",{value:q.id},[`${q.id}\uFF08${q.nodes} \u8282\u70B9\uFF09`]);q.id===S&&(Z.selected=!0),$.append(Z)}},F=async()=>{try{let B=$.value,{graphs:S}=await j.graphs();f(Ze(S,Le()),B),W(),B!==""&&$.value===""&&v.setGraph(null)}catch{}},G=on(()=>{F()});(async()=>{try{let[B,S]=await Promise.all([j.projects(),j.graphs()]),K=Ae(B.projects,ve()),q=n??(d!==null&&K.some(P=>P.slug===d.slug)?d.slug:void 0);H(K,q);let Z=Ze(S.graphs,Le()),w=r??(d!==null&&Z.some(P=>P.id===d.graph)?d.graph:void 0);f(Z,w),W(),h.value!==""&&m(h.value),r!==void 0&&$.value===r?(v.setGraph(r),_()):w!==void 0&&$.value===w&&v.setGraph(w)}catch(B){E.replaceChildren(se(B.message))}})(),L.addEventListener("click",()=>{let B=h.value;if(B===""||b.value.trim().length===0){E.replaceChildren(se("\u9879\u76EE\u4E0E\u4EFB\u52A1\u5FC5\u586B"));return}L.disabled=!0,E.replaceChildren(e("span",{},["\u5DF2 spawn CLI \u5B50\u8FDB\u7A0B\uFF0C\u7B49\u5F85 run \u51FA\u73B0\u2026"]));let S={task:b.value};$.value!==""&&(S.graph=$.value),C.value!==""&&(S.base=C.value),M.value!==""&&(S.budget=Number(M.value)),R.value!==""&&(S.jobs=Number(R.value)),Object.assign(S,gn(v.overrides())),j.postRun(B,S).then(async({pid:K})=>{let q=new Set((await j.projects()).projects.find(w=>w.slug===B)?.runs.map(w=>w.run)??[]),Z=Date.now()+15e3;for(;;){await new Promise(I=>setTimeout(I,500));let P=(await j.projects().catch(()=>null))?.projects.find(I=>I.slug===B)?.runs.find(I=>!q.has(I.run));if(P!==void 0){bn(),o?.(),location.hash=be(B,P.run);return}if(Date.now()>Z){E.replaceChildren(await ee(K)),L.disabled=!1;return}}}).catch(K=>{E.replaceChildren(se(K.message)),L.disabled=!1})});async function ee(B){let S=await j.spawnStatus(B).catch(()=>null);if(S===null)return se("15s \u5185\u672A\u53D1\u73B0\u65B0 run\u2014\u2014CLI \u5B50\u8FDB\u7A0B\u53EF\u80FD\u7ACB\u5373\u5931\u8D25\uFF1B\u53EF\u7A0D\u540E\u5728\u5217\u8868\u4E2D\u786E\u8BA4");if(!S.exited)return se("15s \u5185\u672A\u53D1\u73B0\u65B0 run\u2014\u2014CLI \u5B50\u8FDB\u7A0B\u4ECD\u5728\u8FD0\u884C\uFF0C\u53EF\u7A0D\u540E\u5728\u5217\u8868\u4E2D\u786E\u8BA4");let K=S.output.split(`
`).map(Z=>Z.trim()),q=K.find(Z=>Z.startsWith("error:"))??K.find(Z=>Z.length>0);return se(`CLI \u5B50\u8FDB\u7A0B\u5DF2\u9000\u51FA\uFF08\u9000\u51FA\u7801 ${S.code??"?"}\uFF09\u4E14 run \u672A\u51FA\u73B0${q!==void 0?`\u2014\u2014${q}`:"\uFF08\u65E0\u8F93\u51FA\uFF09"}`)}return{node:X,focus:()=>b.focus(),dispose:()=>{Y(),G(),v.dispose()}}}function ut(t,n){document.querySelector(".launchMask")?.remove();let r=()=>{a.remove(),window.removeEventListener("keydown",o),s.dispose()},s=ct({prefillSlug:t,prefillGraphId:n,heading:"\u53D1\u8D77 run",onCancel:r,onNavigate:r}),a=e("div",{class:"launchMask"},[s.node]);a.addEventListener("click",l=>{l.target===a&&r()});let o=l=>{l.key==="Escape"&&r()};window.addEventListener("keydown",o),document.body.append(a),s.focus()}function kr(t){return t.split(/[\/\\]/).filter(Boolean).pop()??""}function Rr(t){return t.replace(/[<>:"|?*\u0000-\u001f]/g,"-").replace(/[. ]+$/,"")}function vn(t){return Rr(kr(t))}var xn="http://www.w3.org/2000/svg",$r="M1.75 4.35c0-.69.56-1.25 1.25-1.25h3.18c.3 0 .59.12.8.34l1.03 1.08h5.74c.69 0 1.25.56 1.25 1.25v5.9c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25z";function Cr(){let t=document.createElementNS(xn,"svg");t.setAttribute("viewBox","0 0 16 16"),t.setAttribute("width","14"),t.setAttribute("height","14"),t.setAttribute("aria-hidden","true");let n=document.createElementNS(xn,"path");return n.setAttribute("d",$r),n.setAttribute("fill","currentColor"),t.append(n),t}function wn(t){let n=/^([A-Za-z]):[\\/]/.exec(t);if(n!==null){let r=n[1].toUpperCase();return{kind:"drive",name:`${r}:`,path:`${r}:\\`}}return t.startsWith("/")?{kind:"posix",name:"/",path:"/"}:null}function yn(t,n){if(t.length===0)return!1;if(n===t)return!0;let r=t.replace(/[\/\\]+$/,"")||t;return n.length>r.length&&n.startsWith(r)&&(n[r.length]==="/"||n[r.length]==="\\")}function Er(t,n){if(t===n)return[{name:"\u4E3B\u76EE\u5F55",path:n}];let r=n.replace(/[\/\\]+$/,"")||n,s=wn(t);if(yn(n,t)&&s!==null){let d=t[r.length]==="\\"?"\\":"/",p=[{name:"\u4E3B\u76EE\u5F55",path:r}],h=r;for(let b of t.slice(r.length+1).split(/[\/\\]/).filter($=>$.length>0))h=`${h}${d}${b}`,p.push({name:b,path:h});return p}if(s===null)return[{name:t,path:t}];let a=s.kind==="drive"?[{name:"\u6B64\u7535\u8111",path:"",nav:!1},{name:s.name,path:s.path}]:[{name:"/",path:"/"}],o=s.kind==="drive"?"\\":"/",l=s.path;for(let d of t.slice(s.path.length).split(/[\/\\]/).filter(p=>p.length>0))l=l.endsWith(o)?`${l}${d}`:`${l}${o}${d}`,a.push({name:d,path:l});return a}function Sr(t){return vn(t)}function Lr(t,n,r){let s=Sr(r);return t.has(s)?{slug:s,archived:n.has(s)}:null}function kn(t={}){document.querySelector(".apMask")?.remove();let n=!0,r=!1,s=!0,a=null,o=null,l=null,d=null,p=!1,h=0,b,$=null,C=null,M=e("div",{class:"apCrumb",role:"navigation","aria-label":"\u76EE\u5F55\u8DEF\u5F84"},[]),R=e("div",{class:"apDrives apDrivesEmpty",role:"group","aria-label":"\u4F4D\u7F6E"},[]),E=e("span",{class:"apDrivesHint"},[]),L=e("div",{class:"apPanes"}),y=e("div",{class:"apStatus"}),x=e("button",{type:"button",class:"apOpt","aria-pressed":"false"},["\u663E\u793A\u9690\u85CF\u6587\u4EF6\u5939"]),T=e("button",{type:"button",class:"apCancel"},["\u53D6\u6D88"]),D=e("button",{type:"button",class:"primary"},["\u6DFB\u52A0"]),V=()=>{b!==void 0&&(clearInterval(b),b=void 0)},v=(w=!1)=>{r&&!w||(n=!1,V(),q.remove(),window.removeEventListener("keydown",Z))};async function U(w){if(!n||r)return;let P=++h;s=!0,a=null,l=null,d=null,G();try{let I=await j.fsList(w);if(!n||P!==h)return;o=I,s=!1}catch(I){if(!n||P!==h)return;s=!1,a=I.message}G()}async function _(w){if(!n||r)return;let P=++h;s=!0,a=null,l=w,d=null,G();try{let I=await j.fsList(w.path);if(!n||P!==h)return;d=I,s=!1}catch(I){if(!n||P!==h)return;s=!1,a=`\u65E0\u6CD5\u8BFB\u53D6\u300C${w.name}\u300D\uFF1A${I.message}`,l=null}G()}function W(w){d===null||r||(o=d,d=null,l=null,_(w))}function X(w){return p?w.entries:w.entries.filter(P=>!P.hidden)}function A(w,P,I){let te=e("button",{type:"button",class:`apRow${P?" selected":""}`,title:w.path},[Cr(),e("span",{class:"apRowName"},[w.name])]);return te.disabled=r,w.repo&&te.append(e("span",{class:"apRepo"},["git"])),te.append(e("span",{class:"apRowChev"},["\u203A"])),te.addEventListener("click",()=>{I==="level"?_(w):W(w)}),I==="level"&&te.addEventListener("dblclick",()=>{r||U(w.path)}),te}function c(){R.replaceChildren();let w=o?.drives??[];if(R.classList.toggle("apDrivesEmpty",w.length===0),E.textContent=w.length===0?"":"\u300C\u4F4D\u7F6E\u300D\u884C\u53EF\u5207\u5230\u5176\u5B83\u78C1\u76D8\uFF08C:/D: \u7B49\uFF09\uFF0C\u6216\u76F4\u63A5\u56DE\u7528\u6237\u4E3B\u76EE\u5F55\u3002",w.length===0)return;let P=o!==null?wn(o.path):null,I=o?.home??"";R.append(e("span",{class:"apDrivesLabel"},["\u4F4D\u7F6E"]));let te=(ae,ie,Re,De)=>{let $e=e("button",{type:"button",class:`apDrive${Re?" cur":""}`,title:De,"aria-current":Re?"true":"false"},[ae]);$e.disabled=r,$e.addEventListener("click",()=>{U(ie)}),R.append($e)};I.length>0&&te("\u4E3B\u76EE\u5F55",I,yn(I,o?.path??""),I);for(let ae of w){let ie=P!==null&&P.kind==="drive"&&P.path.toUpperCase()===ae.path.toUpperCase();te(ae.name,ae.path,ie,ae.path)}}function m(){if(M.replaceChildren(),o===null)return;let w=Er(o.path,o.home);for(let P=0;P<w.length;P++){P>0&&M.append(e("span",{class:"apCrumbSep"},["\u203A"]));let I=w[P],te=P===w.length-1,ae=I.nav===!1,ie=e("button",{type:"button",class:`apCrumb${te?" cur":""}${ae?" apCrumbTag":""}`},[I.name]);(r||te||ae)&&(ie.disabled=!0),ie.title=I.path.length>0?I.path:I.name,!te&&!ae&&ie.addEventListener("click",()=>{U(I.path)}),M.append(ie)}}function H(){if(L.replaceChildren(),o===null){L.append(e("div",{class:"apPane"},[e("div",{class:"apWait"},[s?"\u52A0\u8F7D\u4E2D\u2026":""])]));return}let w=X(o),P=e("div",{class:"apPane"});if(w.length===0)P.append(e("div",{class:"apWait"},["\uFF08\u7A7A\u6587\u4EF6\u5939\uFF09"]));else for(let I of w)P.append(A(I,l!==null&&l.path===I.path,"level"));if(o.truncated&&P.append(e("div",{class:"apWait"},["\uFF08\u76EE\u5F55\u8FC7\u5927\uFF0C\u4EC5\u663E\u793A\u5F00\u5934\u90E8\u5206\uFF09"])),L.append(P),l!==null){L.append(e("span",{class:"apDivider"},[]));let I=e("div",{class:"apPane"});if(d!==null){let te=X(d);if(te.length===0)I.append(e("div",{class:"apWait"},["\uFF08\u7A7A\u6587\u4EF6\u5939\uFF09"]));else for(let ae of te)I.append(A(ae,!1,"child"));d.truncated&&I.append(e("div",{class:"apWait"},["\uFF08\u76EE\u5F55\u8FC7\u5927\uFF0C\u4EC5\u663E\u793A\u5F00\u5934\u90E8\u5206\uFF09"]))}else I.append(e("div",{class:"apWait"},[s?"\u52A0\u8F7D\u4E2D\u2026":""]));L.append(I)}}function k(){return $!==null?Promise.resolve():(C===null&&(C=(async()=>{try{let w=await j.projects();$=new Set(w.projects.map(P=>P.slug))}catch{$=new Set}})()),C)}function Y(w){return $===null?null:Lr($,ve(),w)}function f(w){return w.archived?`\u9879\u76EE\u300C${w.slug}\u300D\u4E4B\u524D\u5DF2\u6DFB\u52A0\u3001\u76EE\u524D\u5904\u4E8E\u5DF2\u5F52\u6863\u2014\u2014\u70B9\u300C\u6062\u590D\u300D\u76F4\u63A5\u653E\u56DE\u9879\u76EE\u5217\u8868\uFF0C\u65E0\u9700\u91CD\u65B0\u521D\u59CB\u5316\u3002`:`\u9879\u76EE\u300C${w.slug}\u300D\u5DF2\u5728\u9879\u76EE\u5217\u8868\u2014\u2014\u65E0\u9700\u91CD\u590D\u6DFB\u52A0\u3002`}function F(w){y.replaceChildren(),a!==null?y.append(se(a)):!r&&w!==null&&y.append(e("div",{class:"apNote"},[f(w)])),r&&y.append(e("div",{class:"apBusy"},["\u6B63\u5728\u521D\u59CB\u5316\u2026\uFF08dsh-orchestra init \u8FD0\u884C\u4E2D\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u5237\u65B0\u5217\u8868\uFF09"]))}function G(){let w=l!==null?l.path:o?.path,P=!r&&!s&&w!==void 0?Y(w):null;c(),m(),H(),F(P),P!==null&&!r?(D.disabled=!P.archived,D.textContent=P.archived?"\u6062\u590D":"\u5DF2\u6DFB\u52A0"):(D.disabled=r||s||o===null,r?D.textContent="\u6DFB\u52A0\u4E2D\u2026":D.textContent="\u6DFB\u52A0"),T.disabled=r,x.disabled=r,x.setAttribute("aria-pressed",p?"true":"false"),x.textContent=p?"\u2713 \u663E\u793A\u9690\u85CF\u6587\u4EF6\u5939":"\u663E\u793A\u9690\u85CF\u6587\u4EF6\u5939"}x.addEventListener("click",()=>{r||(p=!p,G())});let ee=w=>{n&&(r=!1,a=w,G())};function B(w){let P=Date.now();V(),b=setInterval(()=>{(async()=>{if(n)try{let I=await j.spawnStatus(w);if(!I.exited){Date.now()-P>9e4&&(V(),ee("\u521D\u59CB\u5316\u8D85\u65F6\u2014\u2014CLI \u4ECD\u5728\u540E\u53F0\u7EE7\u7EED\uFF0C\u7A0D\u540E\u5237\u65B0\u4FA7\u680F\u67E5\u770B\u7ED3\u679C\u3002"));return}if(V(),!n)return;if(I.code===0){r=!1,G();let ae=t.onAdded;v(!0),ae?.();return}let te=I.output.trim().split(`
`).find(ae=>ae.trim().length>0);ee(te!==void 0&&te.length>0?te:`\u521D\u59CB\u5316\u5931\u8D25\uFF08\u9000\u51FA\u7801 ${I.code??"?"}\uFF09`)}catch(I){V(),ee(`\u521D\u59CB\u5316\u8FDB\u7A0B\u72B6\u6001\u67E5\u8BE2\u5931\u8D25\uFF1A${I.message}`)}})()},400)}async function S(){let w=l!==null?l.path:o?.path;if(r||!n||s||w===void 0||($===null&&await k(),!n))return;let P=Y(w);if(P!==null){if(P.archived){Xe(P.slug,!1);let I=t.onAdded;v(!0),I?.()}return}r=!0,a=null,G();try{let{pid:I}=await j.addProject(w);if(!n)return;B(I)}catch(I){if(!n)return;ee(I.message)}}D.addEventListener("click",()=>{S()}),T.addEventListener("click",()=>v());let K=e("div",{class:"apCard",role:"dialog","aria-label":"\u6DFB\u52A0\u9879\u76EE"},[e("h2",{},["\u6DFB\u52A0\u9879\u76EE"]),e("p",{class:"apSub"},["\u9009\u62E9\u672C\u5730 git \u4ED3\u5E93\u76EE\u5F55\u2014\u2014\u786E\u8BA4\u540E\u81EA\u52A8\u521D\u59CB\u5316\u5E76\u6CE8\u518C\u4E3A\u9879\u76EE\uFF08\u540D\u79F0\u53D6\u76EE\u5F55\u540D\uFF0C\u7B49\u4EF7 CLI dsh-orchestra init <\u8DEF\u5F84>\uFF09\uFF1B\u6807\u300Cgit\u300D\u7684\u662F\u4ED3\u5E93\u6839\u3002",E]),R,M,L,y,e("div",{class:"apFoot"},[x,e("span",{class:"grow"},[]),T,D])]),q=e("div",{class:"apMask"},[K]);q.addEventListener("click",w=>{w.target===q&&v()});let Z=w=>{w.key==="Escape"&&v()};window.addEventListener("keydown",Z),document.body.append(q),U(),k().then(()=>{n&&G()})}var Rn="dsh-orchestra:archivedRuns",Mt="dsh-orchestra:archivedRuns-changed";function Qe(t,n){return`${t}|${n}`}function Tr(t){if(t===null)return[];try{let n=JSON.parse(t);return Array.isArray(n)?n.filter(r=>typeof r=="string"):[]}catch{return[]}}function pt(t,n,r){return n.filter(s=>!r.has(Qe(t,s.run)))}function It(t,n,r){let s=Math.max(0,Math.floor(r))+1,a=n*s;return{shown:t.slice(0,a),hidden:Math.max(0,t.length-a)}}function $n(t,n){return It(t,8,n)}function et(){if(typeof localStorage>"u")return new Set;try{return new Set(Tr(localStorage.getItem(Rn)))}catch{return new Set}}function Mr(t){if(!(typeof localStorage>"u"))try{localStorage.setItem(Rn,JSON.stringify([...t]))}catch{}}function Ir(){typeof window>"u"||window.dispatchEvent(new CustomEvent(Mt))}function At(t,n,r){let s=et(),a=Qe(t,n);r?s.add(a):s.delete(a),Mr(s),Ir()}function gt(t){return typeof window>"u"?()=>{}:(window.addEventListener(Mt,t),()=>window.removeEventListener(Mt,t))}var Cn=t=>t.task!==null&&t.task.length>0?fe(t.task,26):t.run,Hr=t=>["dot-run","dot-gate"].includes(ze(t.status,t.awaitingGate));function Nr(t){let n=r=>Math.max(0,...r.runs.map(s=>s.updatedAt??0));return[...t].sort((r,s)=>n(s)-n(r))}var xe=new Map;function En(t,n){let r=xe.has(t),s=xe.get(t);if(s===void 0){let a=e("i",{}),o=e("span",{class:"title"},[]),l=e("span",{class:"time"},[]),d=e("a",{class:"wbSessionRow",role:"link"},[e("span",{class:"slot"},[a]),o,l]),p=e("button",{class:"wbRunAct",type:"button"});s={wrap:e("div",{class:"wbRunRowWrap"},[d,p]),a:d,dot:a,title:o,time:l,act:p},xe.set(t,s)}return s.a.className=`wbSessionRow${n.selected?" selected":""}`,r&&s.a.classList.add("seen"),s.a.href=n.href,s.a.title=n.titleAttr,s.dot.className=`dot ${ze(n.status,n.awaitingGate)}`,s.title.textContent=n.titleText,s.time.textContent=n.timeText,s.act.textContent=n.actLabel,s.act.title=n.actTip,s.act.setAttribute("aria-label",n.actTip),s.act.onclick=a=>{a.stopPropagation(),n.onAct()},s.wrap}function Ht(t,n,r){let s=e("button",{class:"wbProjAct",type:"button",title:n,"aria-label":n},[t]);return s.addEventListener("click",a=>{a.stopPropagation(),r()}),s}function Sn(){let t=e("input",{type:"search",placeholder:"\u641C\u7D22 run\u2026","aria-label":"\u641C\u7D22 run"}),n=e("div",{class:"wbList"}),r=e("a",{class:"wbStudioRow",href:Se,role:"link"},[e("span",{class:"glyph"},["\u2726"]),e("span",{class:"title"},["\u56FE\u5DE5\u574A \xB7 \u804A\u7740\u505A\u56FE"])]),s=e("a",{class:"wbStudioRow",href:Be,role:"link"},[e("span",{class:"glyph"},["\u25C7"]),e("span",{class:"title"},["\u56FE\u5E93 \xB7 \u6CE8\u518C\u56FE / \u5185\u7F6E\u56FE"])]),a=e("div",{class:"wbRoot"},[e("div",{class:"wbSearch"},[t]),e("div",{class:"wbSection"},[e("div",{class:"wbGroupLabel"},["\u6784\u56FE"]),r,s]),e("div",{class:"wbSection wbSectionGrow"},[n])]),o={view:"dashboard"},l=null,d=new Set,p=!1,h=new Map,b=new Set,$,C=[];function M(){if(n.replaceChildren(),l===null){n.append(e("div",{class:"wbEmpty"},["\u2026"])),xe.clear();return}let E=t.value.trim().toLowerCase(),L=new Set,y=ve(),x=et(),T=Ae(l.projects,y),D=l.projects.filter(c=>y.has(c.slug));p&&D.length===0&&(p=!1);let V=E!=="",v=V||!p?T:D,U=c=>E===""||c.run.toLowerCase().includes(E)||(c.task??"").toLowerCase().includes(E)||c.graph.toLowerCase().includes(E),_=c=>{let m=y.has(c.slug),H=!d.has(c.slug)||V;c.archivedRuns.length===0&&b.delete(c.slug);let k=b.has(c.slug),Y=h.get(c.slug)??0,{shown:f,hidden:F}=$n(c.runs,Y),G=e("div",{class:"wbProjectRow",...H?{"data-open":!0}:{}},[e("span",{class:"arrow"},["\u25B6"]),e("span",{class:"pname",title:c.slug},[c.slug]),e("span",{class:"count"},[String(c.runs.length)]),e("span",{class:"wbProjActs"},[...m?[Ht("\u6062\u590D",`\u6062\u590D ${c.slug}\uFF08\u91CD\u65B0\u663E\u793A\u5728\u9879\u76EE\u5217\u8868\uFF09`,()=>Xe(c.slug,!1))]:[Ht("\u65B0\u5EFA\u4EFB\u52A1",`\u5728 ${c.slug} \u53D1\u8D77\u65B0 run`,()=>ut(c.slug)),Ht("\u5F52\u6863",`\u5F52\u6863 ${c.slug}\uFF08\u4ECE\u5217\u8868\u9690\u85CF\uFF0C\u53EF\u5728\u300C\u5DF2\u5F52\u6863\u300D\u6062\u590D\uFF09`,()=>Xe(c.slug,!0))]])]);G.addEventListener("click",()=>{d.has(c.slug)?d.delete(c.slug):d.add(c.slug),M()});let ee=e("div",{class:"wbSection"},[G]),B=(S,K,q)=>{L.add(K);let Z=(o.view==="run"||o.view==="session")&&o.slug===c.slug&&o.runId===S.run;return En(K,{selected:Z,href:be(c.slug,S.run),titleAttr:`${S.run} \xB7 ${S.graph}`,status:S.status,awaitingGate:S.awaitingGate,titleText:Cn(S),timeText:S.updatedAt!==void 0?ye(S.updatedAt):"",actLabel:q?"\u6062\u590D":"\u5F52\u6863",actTip:q?`\u6062\u590D ${c.slug} \xB7 ${S.run}\uFF08\u91CD\u65B0\u663E\u793A\u5728\u4EFB\u52A1\u5217\u8868\uFF09`:`\u5F52\u6863 ${c.slug} \xB7 ${S.run}\uFF08\u4ECE\u4EFB\u52A1\u5217\u8868\u9690\u85CF\uFF0C\u53EF\u5728\u672C\u9879\u76EE\u300C\u5DF2\u5F52\u6863\u4EFB\u52A1\u300D\u6062\u590D\uFF09`,onAct:()=>At(c.slug,S.run,!q)})};if(H){for(let S of f)ee.append(B(S,`proj|${c.slug}|${S.run}`,!1));if(F>0){let S=e("button",{class:"wbMoreRuns",type:"button",title:`\u518D\u663E\u793A ${Math.min(8,F)} \u4E2A\u4EFB\u52A1`,"aria-label":`\u663E\u793A\u66F4\u591A\u4EFB\u52A1\uFF08\u8FD8\u6709 ${F} \u4E2A\uFF09`},[`\u663E\u793A\u66F4\u591A\uFF08\u8FD8\u6709 ${F} \u4E2A\uFF09`]);S.addEventListener("click",()=>{h.set(c.slug,Y+1),M()}),ee.append(S)}if(c.runs.length===0&&c.archivedRuns.length===0&&ee.append(e("div",{class:"wbEmpty"},["\uFF08\u65E0 run\uFF09"])),c.archivedRuns.length>0){let S=e("button",{class:"wbArchToggle",type:"button","aria-expanded":String(k),title:k?"\u6536\u8D77\u5DF2\u5F52\u6863\u4EFB\u52A1\uFF0C\u56DE\u5230\u4EFB\u52A1\u5217\u8868":"\u67E5\u770B\u5DF2\u5F52\u6863\u4EFB\u52A1\uFF08\u4E8B\u4EF6\u65E5\u5FD7\u4FDD\u7559\uFF0C\u53EF\u5728\u6B64\u6062\u590D\uFF09"},[k?"\u2039 \u8FD4\u56DE\u4EFB\u52A1\u5217\u8868":`\u5DF2\u5F52\u6863\u4EFB\u52A1\uFF08${c.archivedRuns.length}\uFF09`]);if(S.addEventListener("click",()=>{k?b.delete(c.slug):b.add(c.slug),M()}),ee.append(S),k)for(let K of c.archivedRuns)ee.append(B(K,`arch|${c.slug}|${K.run}`,!0))}}return ee},W=()=>{let c=e("button",{class:"wbAddProj",type:"button",title:"\u6DFB\u52A0\u9879\u76EE\uFF1A\u9009\u62E9\u672C\u5730 git \u4ED3\u5E93\u76EE\u5F55\uFF0C\u81EA\u52A8\u6267\u884C\u521D\u59CB\u5316\uFF08\u7B49\u4EF7 CLI dsh-orchestra init\uFF09","aria-label":"\u6DFB\u52A0\u9879\u76EE"},["\uFF0B"]);return c.addEventListener("click",()=>kn({onAdded:()=>{R()}})),e("div",{class:"wbGroupHead"},[e("span",{class:"wbGroupLabel"},["\u9879\u76EE"]),c])};if(!V){let c=[];for(let m of T)for(let H of m.runs)Hr(H)&&!x.has(Qe(m.slug,H.run))&&c.push({slug:m.slug,r:H});if(c.sort((m,H)=>(H.r.awaitingGate?1:0)-(m.r.awaitingGate?1:0)||(H.r.updatedAt??0)-(m.r.updatedAt??0)),c.length>0){let m=e("div",{class:"wbSection"},[e("div",{class:"wbGroupLabel"},["\u8FDB\u884C\u4E2D"])]);for(let{slug:H,r:k}of c){let Y=`active|${H}|${k.run}`;L.add(Y);let f=(o.view==="run"||o.view==="session")&&o.slug===H&&o.runId===k.run;m.append(En(Y,{selected:f,href:be(H,k.run),titleAttr:`${H} \xB7 ${k.run} \xB7 ${k.graph}`,status:k.status,awaitingGate:k.awaitingGate,titleText:Cn(k),timeText:k.updatedAt!==void 0?ye(k.updatedAt):"",actLabel:"\u5F52\u6863",actTip:`\u5F52\u6863 ${H} \xB7 ${k.run}\uFF08\u4ECE\u4EFB\u52A1\u5217\u8868\u9690\u85CF\uFF0C\u53EF\u5728\u8BE5\u9879\u76EE\u300C\u5DF2\u5F52\u6863\u4EFB\u52A1\u300D\u6062\u590D\uFF09`,onAct:()=>At(H,k.run,!0)}))}n.append(m)}}if(l.projects.length===0){let c=e("div",{class:"wbSection"},[W()]);V?c.append(e("div",{class:"wbEmpty"},["\u65E0\u5339\u914D run"])):c.append(e("div",{class:"wbEmpty"},["\u6682\u65E0\u9879\u76EE\u2014\u2014\u70B9\u4E0A\u65B9\u300C\uFF0B \u6DFB\u52A0\u9879\u76EE\u300D\uFF1A\u9009\u4E00\u4E2A\u672C\u5730 git \u4ED3\u5E93\u76EE\u5F55\uFF0Cweb \u81EA\u52A8\u6267\u884C\u521D\u59CB\u5316\u5E76\u6CE8\u518C\u3002"])),n.append(c);for(let m of xe.keys())L.has(m)||xe.delete(m);return}let X=Nr(v.map(c=>{let m=c.runs.filter(U);return{slug:c.slug,runs:pt(c.slug,m,x),archivedRuns:m.filter(H=>x.has(Qe(c.slug,H.run)))}}).filter(c=>E===""||c.runs.length>0||c.archivedRuns.length>0));if(X.length===0&&V){n.append(e("div",{class:"wbEmpty"},["\u65E0\u5339\u914D run"]));for(let c of xe.keys())L.has(c)||xe.delete(c);return}let A=e("div",{class:"wbSection"},[W()]);if(!V&&D.length>0){let c=e("button",{class:"wbArchToggle",type:"button","aria-expanded":String(p),title:p?"\u6536\u8D77\u5F52\u6863\u9879\u76EE\uFF0C\u56DE\u5230\u9879\u76EE\u5217\u8868":"\u67E5\u770B\u5DF2\u5F52\u6863\u9879\u76EE\uFF08\u9879\u76EE\u6570\u636E\u4FDD\u7559\uFF0C\u53EF\u5728\u6B64\u6062\u590D\uFF09"},[p?"\u2039 \u8FD4\u56DE\u9879\u76EE\u5217\u8868":`\u5DF2\u5F52\u6863\uFF08${D.length}\uFF09`]);c.addEventListener("click",()=>{p=!p,M()}),A.append(c)}X.length===0&&A.append(e("div",{class:"wbEmpty"},["\uFF08\u65E0\u53EF\u89C1\u9879\u76EE\u2014\u2014\u5DF2\u5168\u90E8\u5F52\u6863\uFF0C\u4E0A\u65B9\u300C\u5DF2\u5F52\u6863\u300D\u53EF\u6062\u590D\uFF09"])),n.append(A);for(let c of X)n.append(_(c));for(let c of xe.keys())L.has(c)||xe.delete(c)}async function R(){try{l=await j.projects(),M()}catch{}}return t.addEventListener("input",()=>M()),$=setInterval(()=>{R()},5e3),R(),C.push(Fe(()=>M())),C.push(gt(()=>M())),{node:a,select(E){o=E,r.classList.toggle("selected",E.view==="studio"||E.view==="studioSession"),s.classList.toggle("selected",E.view==="graphs"),M()},refresh(){R()},destroy(){$!==void 0&&clearInterval($);for(let E of C)E()}}}var Ln="dsh-theme";function Tn(){let t=null;try{t=localStorage.getItem(Ln)}catch{}return t==="dark"?"dark":"light"}function Nt(){return document.documentElement.getAttribute("data-theme")==="dark"?"dark":"light"}function Pt(t){document.documentElement.setAttribute("data-theme",t);try{localStorage.setItem(Ln,t)}catch{}}function Mn(){let t=Nt()==="dark"?"light":"dark";return Pt(t),t}function In(t){let n=localStorage.getItem("sb-collapsed")==="1",r=e("div",{class:"centerCol"}),s=e("button",{class:"sbIconButton",title:n?"\u5C55\u5F00\u4FA7\u680F":"\u6536\u8D77\u4FA7\u680F","aria-label":"\u5207\u6362\u4FA7\u680F"},["\u25A4"]),a=R=>{R?M.setAttribute("data-collapsed",""):M.removeAttribute("data-collapsed"),localStorage.setItem("sb-collapsed",R?"1":"0"),s.textContent=R?"\u25B8":"\u25A4",s.title=R?"\u5C55\u5F00\u4FA7\u680F":"\u6536\u8D77\u4FA7\u680F"};s.addEventListener("click",()=>a(!M.hasAttribute("data-collapsed")));let o=e("button",{class:"sbIconButton sbTheme"},[]),l=()=>{let R=Nt()==="light";o.textContent=R?"\u263E\uFE0E":"\u2600\uFE0E",o.title=R?"\u5207\u6362\u6697\u8272\u6A21\u5F0F":"\u5207\u6362\u4EAE\u8272\u6A21\u5F0F",o.setAttribute("aria-label",o.title)};o.addEventListener("click",()=>{Mn(),l()}),l();let d=e("button",{class:"sbBrand",title:"\u56DE\u5230\u6B22\u8FCE\u9875"},[e("span",{class:"sbBrandMark"},["\u25C8"]),"orchestra"]);d.addEventListener("click",()=>{location.hash="#/"});let p=e("button",{class:"sbNewSession",title:"\u53D1\u8D77 run"},["\uFF0B",e("span",{class:"sbNewLabel"},["\u53D1\u8D77 run"])]);p.addEventListener("click",()=>ut());let h=Sn(),b=e("div",{class:"sbRailLinks"},[e("a",{href:Se,title:"\u56FE\u5DE5\u574A\uFF08\u804A\u5929\u6784\u56FE\uFF09","aria-label":"\u56FE\u5DE5\u574A"},["\u2726"]),e("a",{href:Be,title:"\u56FE\u5E93","aria-label":"\u56FE\u5E93"},["\u25C7"])]),$=e("div",{class:"sbFoot"},["dsh-orchestra web \xB7 \u4EC5\u672C\u673A\u8BBF\u95EE"]),C=e("div",{class:"sidebarCol"},[e("div",{class:"sbRoot"},[e("div",{class:"sbLogoRow"},[d,o,s]),p,b,e("div",{class:"sbRegion"},[h.node]),$])]),M=e("div",{class:"frame"},[C,r]);return n&&M.setAttribute("data-collapsed",""),t.append(M),{main:r,sidebar:h}}var Pr=new Set(["delivered","failed","aborted","cancelled"]),An=12;function jr(t){let n=[],r=[],s=[];for(let l of t)for(let d of l.runs){let p={slug:l.slug,run:d};d.awaitingGate?n.push(p):Pr.has(d.status)?s.push(p):r.push(p)}let a=l=>l.run.updatedAt??0,o=(l,d)=>a(d)-a(l);return n.sort(o),r.sort(o),s.sort(o),{gate:n,running:r,recent:s}}var Hn=t=>t.task!==null&&t.task.length>0?fe(t.task,42):t.run;function Nn(t){let n=e("div",{}),r=ct({compact:!0}),s=e("div",{class:"dashLaunch"},[r.node]),a=e("div",{class:"dashHint muted"},["\u60F3\u5148\u753B\u4E00\u5F20\u56FE\uFF1F\u53BB",e("a",{href:Se},["\u56FE\u5DE5\u574A"]),"\u548C agent \u804A\u7740\u6539\uFF0C\u6216\u5230",e("a",{href:Be},["\u56FE\u5E93"]),"\u6311\u4E00\u5F20\u73B0\u6210\u7684\u3002"]),o=e("div",{class:"contentScroll"},[e("div",{class:"dashCol"},[s,a,n])]);t.append(e("div",{class:"contentHead"},[e("h1",{},["\u5DE5\u4F5C\u53F0"])]),o);let l=!0,d,p=null,h=0;function b(y,x){return x.length===0?null:e("div",{class:"dashSection"},[e("h2",{},[y]),...x])}function $(y){let{slug:x,run:T}=y,D=e("div",{class:"dashRow"}),V=(_,W)=>{for(let X of W)X.disabled=!0;j.confirm(x,T.run,_).then(()=>{R()}).catch(X=>{for(let A of W)A.disabled=!1;n.prepend(se(X.message))})},v=e("button",{class:"primary"},["\u653E\u884C"]),U=e("button",{class:"danger"},["\u653E\u5F03"]);return v.addEventListener("click",()=>V(!1,[v,U])),U.addEventListener("click",()=>V(!0,[v,U])),D.append(e("span",{class:"slot"},[e("i",{class:`dot ${ze(T.status,!0)}`})]),e("a",{class:"dashRowMain",href:be(x,T.run),title:`${x} \xB7 ${T.run} \xB7 ${T.graph}`},[e("span",{class:"title"},[Hn(T)]),e("span",{class:"meta muted"},[x])]),e("span",{class:"badge b-blue"},["\u7B49\u5F85\u95E8\u7981\u786E\u8BA4"]),e("span",{class:"dashRowActions"},[v,U])),D}function C(y){let{slug:x,run:T}=y,D=T.status==="failed",V=e("div",{class:"dashRow"}),v=[];return D?v.push(e("span",{class:"badge b-red"},["\u5931\u8D25"])):T.status!=="delivered"&&v.push(e("span",{class:`badge ${T.status==="aborted"?"b-red":""}`},[T.status])),V.append(e("span",{class:"slot"},[e("i",{class:`dot ${ze(T.status,T.awaitingGate)}`})]),e("a",{class:"dashRowMain",href:be(x,T.run),title:`${x} \xB7 ${T.run} \xB7 ${T.graph}`},[e("span",{class:"title"},[Hn(T)]),e("span",{class:"meta muted"},[x])]),...v,e("span",{class:"time muted"},[T.updatedAt!==void 0?ye(T.updatedAt):""])),V}function M(){let y=p;if(y===null)return;if(y.projects.length===0){n.replaceChildren(e("div",{class:"welcome"},[e("div",{class:"glyph"},["\u25C8"]),e("h1",{},["dsh-orchestra"]),e("p",{},["\u628A\u4E00\u4E2A\u4EA4\u4ED8\u4EFB\u52A1\u4EA4\u7ED9\u4E00\u5F20 AI \u56FE\u6267\u884C\uFF1A\u8FC7\u7A0B\u3001\u4EA7\u7269\u3001\u5931\u8D25\u539F\u56E0\uFF0C\u5168\u7A0B\u5728\u8FD9\u91CC\u53EF\u89C1\u3002"]),e("p",{},["\u5728\u4E0A\u65B9\u5199\u4E0B\u4EFB\u52A1\u5373\u53EF\u53D1\u8D77\u7B2C\u4E00\u4E2A run\u3002"]),e("p",{},["\u60F3\u5148\u505A\u4E00\u5F20\u56FE\uFF1F\u53BB\u300C\u56FE\u5DE5\u574A\u300D\u804A\u7740\u6539\uFF0C\u6EE1\u610F\u540E\u5B9A\u7A3F\u5165\u56FE\u5E93\u3002"]),e("p",{class:"muted"},["\u8FD8\u6CA1\u6709\u9879\u76EE\uFF1F\u70B9\u4FA7\u680F\u300C\u9879\u76EE\u300D\u65C1\u7684\u300C\uFF0B \u6DFB\u52A0\u9879\u76EE\u300D\uFF0C\u9009\u4E00\u4E2A\u672C\u5730 git \u4ED3\u5E93\u76EE\u5F55\uFF0Cweb \u4F1A\u81EA\u52A8\u6267\u884C\u521D\u59CB\u5316\u5E76\u6CE8\u518C\u3002","\uFF08presets install / gc \u7B49\u7BA1\u7406\u547D\u4EE4\u4ECD\u5728\u7EC8\u7AEF\uFF0C",e("code",{},["dsh-orchestra --help"])," \u67E5\u770B\u3002\uFF09"])]));return}let x=Ae(y.projects,ve());if(x.length===0){n.replaceChildren(e("div",{class:"wbEmpty"},["\uFF08\u9879\u76EE\u5DF2\u5168\u90E8\u5F52\u6863\u2014\u2014\u5DE6\u4FA7\u300C\u9879\u76EE \xB7 \u5DF2\u5F52\u6863\uFF08N\uFF09\u300D\u53EF\u6062\u590D\uFF0Crun \u6570\u636E\u539F\u6837\u4FDD\u7559\uFF09"]));return}let T=et(),D=x.map(k=>({slug:k.slug,runs:pt(k.slug,k.runs,T)})),V=x.reduce((k,Y)=>k+Y.runs.length,0)-D.reduce((k,Y)=>k+Y.runs.length,0),{gate:v,running:U,recent:_}=jr(D),W=[],X=b("\u7B49\u5F85\u786E\u8BA4\u2014\u2014run \u505C\u5728\u4EBA\u5DE5\u95E8\u7981",v.map($));X!==null&&W.push(X);let A=b("\u8FDB\u884C\u4E2D",U.map(C));A!==null&&W.push(A);let{shown:c,hidden:m}=It(_,An,h),H=b("\u6700\u8FD1",c.map(C));if(H!==null){if(m>0){let k=e("button",{class:"dashMore",type:"button",title:`\u518D\u663E\u793A ${Math.min(An,m)} \u4E2A\u4EFB\u52A1`,"aria-label":`\u663E\u793A\u66F4\u591A\u4EFB\u52A1\uFF08\u8FD8\u6709 ${m} \u4E2A\uFF09`},[`\u663E\u793A\u66F4\u591A\uFF08\u8FD8\u6709 ${m} \u4E2A\uFF09`]);k.addEventListener("click",()=>{h+=1,M()}),H.append(k)}W.push(H)}if(W.length>0){n.replaceChildren(...W);return}n.replaceChildren(e("div",{class:"wbEmpty"},[V>0?"\uFF08\u6682\u65E0\u53EF\u89C1\u4EFB\u52A1\u2014\u2014\u5DF2\u5F52\u6863\u4EFB\u52A1\u5728\u5DE6\u4FA7\u5BF9\u5E94\u9879\u76EE\u884C\u7684\u300C\u5DF2\u5F52\u6863\u4EFB\u52A1\u300D\u53EF\u6062\u590D\uFF09":"\u6682\u65E0 run"]))}async function R(){try{let y=await j.projects();if(!l)return;p=y,M()}catch{}}d=setInterval(()=>{R()},5e3),R();let E=Fe(()=>{R()}),L=gt(()=>M());return()=>{l=!1,clearInterval(d),E(),L(),r.dispose()}}function Pn(t){let n=ue(t.replace(/\u0000/g,"")).split("```"),r=[];for(let s=0;s<n.length;s++){if(s%2===1){let a=n[s],o=a.indexOf(`
`);o>0&&/^[\w.+#-]{0,24}$/.test(a.slice(0,o))&&(a=a.slice(o+1)),r.push(`<pre><code>${a.replace(/\n$/,"")}</code></pre>`);continue}r.push(Dr(n[s]))}return r.join("")}function Dr(t){if(t.length===0)return"";let n=[],r=t.replace(/`([^`\n]+)`/g,(s,a)=>(n.push(a),`\0${n.length-1}\0`));return Gr(r.split(`
`)).join("").replace(/\u0000(\d+)\u0000/g,(s,a)=>`<code>${n[Number(a)]}</code>`)}function Gr(t){let n=[],r=[],s=[],a=()=>{s.length!==0&&(n.push(`<p>${s.map(_e).join("<br>")}</p>`),s=[])},o=()=>{let d=r.pop(),p=d.ordered?"ol":"ul",h=`<${p}>${d.items.map($=>`<li>${$.html}${$.sub}</li>`).join("")}</${p}>`,b=r.at(-1)?.items.at(-1);b!==void 0?b.sub+=h:n.push(h)},l=()=>{for(;r.length>0;)o()};for(let d=0;d<t.length;d++){let p=t[d];if(p.trim()===""){a(),l();continue}let h=Or(t,d);if(h!==null){a(),l(),n.push(h.html),d=h.next-1;continue}let b=/^(#{1,6})[ \t]+(.+)$/.exec(p.replace(/^ {0,3}/,""));if(b!==null){a(),l();let M=b[1].length;n.push(`<h${M}>${_e(b[2].trim())}</h${M}>`);continue}if(/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(p.trim())){a(),l(),n.push("<hr>");continue}if(/^ {0,3}&gt;/.test(p)){a(),l();let M=[];for(;d<t.length&&/^ {0,3}&gt;/.test(t[d]);)M.push(t[d].replace(/^ {0,3}&gt;[ \t]?/,"")),d++;d--,n.push(`<blockquote>${M.map(_e).join("<br>")}</blockquote>`);continue}let $=/^([ \t]*)(?:[-*+]|(\d{1,3})\.)[ \t]+(.*)$/.exec(p);if($!==null){a();let M=$[1].replace(/\t/g,"    ").length,R=$[2]!==void 0;for(;r.length>0&&M<r.at(-1).indent;)o();let E=r.at(-1);E!==void 0&&M===E.indent&&E.ordered!==R&&(o(),E=r.at(-1)),(E===void 0||M>E.indent)&&(r.push({ordered:R,indent:M,items:[]}),E=r.at(-1)),E.items.push({html:_e($[3]),sub:""});continue}let C=r.at(-1)?.items.at(-1);if(C!==void 0){C.html+=`<br>${_e(p.trim())}`;continue}s.push(p)}return a(),l(),n}function Or(t,n){let r=jt(t[n]),s=t[n+1],a=s===void 0?null:jt(s);if(r===null||a===null||r.length===0||r.length!==a.length)return null;let o=[];for(let b of a){let $=b.replace(/[ \t]/g,"");if(!/^:?-+:?$/.test($))return null;o.push($.startsWith(":")&&$.endsWith(":")?"ta-c":$.endsWith(":")?"ta-r":"")}let l=(b,$)=>b.map((C,M)=>{let R=o[M];return`<${$}${R===""?"":` class="${R}"`}>${_e(C)}</${$}>`}).join(""),d=[],p=n+2;for(;p<t.length;){let b=jt(t[p]);if(b===null)break;d.push(`<tr>${l(Br(b,r.length),"td")}</tr>`),p++}let h=d.length>0?`<tbody>${d.join("")}</tbody>`:"";return{html:`<div class="mdTable"><table><thead><tr>${l(r,"th")}</tr></thead>${h}</table></div>`,next:p}}function jt(t){let n=t.trim();return n.includes("|")?n.replace(/^\|/,"").replace(/\|$/,"").split("|").map(r=>r.trim()):null}function Br(t,n){return t.length===n?t:[...t.slice(0,n),...new Array(Math.max(0,n-t.length)).fill("")]}function _e(t){return t.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>")}function Pe(t){if(t.kind==="user"){let n=e("div",{class:"msg user"});return n.textContent=t.text,n}if(t.kind==="assistant"){let n=e("div",{class:"msg assistant"});if(t.reasoning!==void 0){let s=e("div",{class:"rbody"});s.textContent=t.reasoning,n.append(e("details",{class:"reasoning"},[e("summary",{},["\u601D\u8003\u8FC7\u7A0B"]),s]))}let r=e("div",{class:"mbody"});if(r.innerHTML=Pn(t.text),n.append(r),t.usage!==void 0){let s=Object.entries(t.usage).map(([a,o])=>`${a} ${o}`).join(" \xB7 ");n.append(e("div",{class:"usage muted"},[s]))}return n}return t.kind==="error"?e("div",{class:"msg err"},[e("span",{class:"ebadge"},["\u8282\u70B9\u9519\u8BEF"]),...t.code!==void 0?[e("span",{class:"ecode mono"},[t.code])]:[],e("span",{class:"etext"},[t.text])]):e("div",{class:`msg tool${t.isError===!0?" terr":""}`},[e("span",{class:"tname mono"},[t.name]),e("span",{class:"targs mono"},[t.argsPreview]),e("span",{class:"tstate"},[t.hasResult?t.isError===!0?"\u5931\u8D25":"\u5B8C\u6210":"\u65E0\u7ED3\u679C"])])}function Dt(t,n){return n===void 0?zr(t):Wr(t,n)}function zr(t){let n=e("div",{}),r=e("div",{class:"studioList"}),s=e("textarea",{placeholder:"\u60F3\u8981\u4E00\u5F20\u4EC0\u4E48\u6837\u7684\u56FE\uFF1F\u63CF\u8FF0\u4EFB\u52A1\u5F62\u6001\u4E0E\u8282\u70B9\u5206\u5DE5\uFF08\u9996\u6761\u6D88\u606F\uFF09"}),a=e("button",{class:"primary"},["\u5F00\u59CB\u6784\u56FE\u4F1A\u8BDD"]),o=e("div",{class:"studioCreate"},[s,e("div",{class:"studioCreateFoot"},[a])]);a.addEventListener("click",()=>{let l=s.value.trim();if(l.length===0){n.replaceChildren(se("\u5148\u5199\u4E0B\u9996\u6761\u6D88\u606F"));return}a.disabled=!0,n.replaceChildren(e("div",{class:"muted"},["\u4F1A\u8BDD\u521B\u5EFA\u4E2D\u2026"])),j.studioCreate({message:l}).then(d=>{location.hash=xt(d.id)}).catch(d=>{a.disabled=!1,n.replaceChildren(se(d.message))})}),t.append(e("div",{class:"contentHead"},[e("h1",{},["\u56FE\u5DE5\u574A"])]),e("div",{class:"contentScroll"},[n,e("div",{class:"muted studioIntro"},["\u548C agent \u804A\u5929\u505A\u56FE\uFF1A\u6BCF\u8F6E\u6D88\u606F\u540E\u5B83\u66F4\u65B0\u56FE\uFF0C\u5E76\u5F53\u573A\u8FC7\u4E0E\u8FD0\u884C\u65F6\u76F8\u540C\u7684\u9759\u6001\u9A8C\u8BC1\u2014\u2014\u7EFF\u5FBD\u6807\u53EF\u5B9A\u7A3F\u5165\u56FE\u5E93\uFF0C","\u7EA2\u5FBD\u6807\u9644\u9519\u8BEF\u539F\u6587\uFF08\u4E5F\u4F1A\u968F\u4E0B\u4E00\u8F6E\u5E26\u7ED9 agent \u53C2\u8003\uFF09\uFF1B\u6539\u4E0D\u6539\u7531\u4F60\u7684\u6D88\u606F\u8BF4\u4E86\u7B97\u3002"]),o,e("h2",{style:"margin-top:20px"},["\u4F1A\u8BDD"]),r])),j.studioSessions().then(l=>{let d=[];for(let p of l.sessions){let h=p.turns===0,b=e("a",{class:`gLibRow${h?" studioRowDead":""}`,role:"link",href:xt(p.id),title:p.id},[e("span",{class:"title"},[p.firstMessage!==void 0&&p.firstMessage.length>0?p.firstMessage:"\u672A\u53D1\u51FA\u9996\u6761\u6D88\u606F"]),...p.lastFailTurn!==void 0?[e("span",{class:"badge b-red"},[`\u7B2C ${p.lastFailTurn} \u8F6E\u5931\u8D25`])]:[],...p.turns>0?[e("span",{class:`badge ${p.valid?"b-green":"b-red"}`},[p.valid?`\u56FE ${p.graphId??"?"} \u9A8C\u8BC1\u901A\u8FC7`:"\u5DE5\u4EF6\u672A\u8FC7\u9A8C\u8BC1"])]:[],e("span",{class:"muted"},[h?`\u672A\u5B8C\u6210\u9996\u8F6E${p.active?"":"\uFF08server \u91CD\u542F\u524D\u4E2D\u65AD\uFF0C\u6B7B\u56E0\u70B9\u5F00\u770B\uFF09"}${p.active?"":" \xB7 \u53EA\u8BFB"}`:`${p.turns} \u8F6E${p.busy?" \xB7 \u8FDB\u884C\u4E2D":""}${p.active?"":" \xB7 \u53EA\u8BFB"}`,...p.updatedAt!==void 0&&!h?[` \xB7 ${ye(p.updatedAt)}`]:[]])]);d.push(b)}r.replaceChildren(...d.length>0?d:[e("div",{class:"wbEmpty"},["\u6682\u65E0\u6784\u56FE\u4F1A\u8BDD"])])}).catch(l=>{r.replaceChildren(se(l.message))})}var jn=/^（构图会话第 (\d+) 轮/,Dn="\u7528\u6237\u6D88\u606F\uFF1A";function Fr(t){let n=[],r=[],s;for(let a of t)if(a.kind==="user"&&jn.test(a.text)){let o=jn.exec(a.text);s={...o!==null?{turn:Number(o[1])}:{},start:a,rest:[]},r.push(s)}else s!==void 0?s.rest.push(a):n.push(a);return{head:n,turns:r}}function _r(t){let n=t.text.split(`
`).map(r=>r.trim()).filter(r=>r.startsWith(Dn)).at(-1)?.slice(Dn.length);return n!==void 0&&n.length>0?n:void 0}function Vr(t,n){let r=_r(t.start),s=[];t.turn!==void 0&&s.push(e("div",{class:"studioTurnNo muted"},[`\u7B2C ${t.turn} \u8F6E`])),s.push(e("div",{class:"msg user studioTask"},[e("div",{class:"studioTaskYou"},[r??t.start.text])]));let a=[],o=[],l=0;for(let d of t.rest){if(d.kind==="assistant"&&d.text!==""){o.push(Pe(d));continue}l+=1,d.kind==="user"?a.push(e("pre",{class:"studioErrors"},[d.text])):d.kind==="tool"?a.push(Pe(d)):d.kind==="error"&&a.push(Pe(d))}if(r!==void 0&&t.start.text.length>0&&a.unshift(e("pre",{class:"studioErrors"},[t.start.text])),a.length>0){let d=t.turn!==void 0?`\u7B2C ${t.turn} \u8F6E\u5185\u90E8\u8FC7\u7A0B`:"\u5185\u90E8\u8FC7\u7A0B";s.push(e("details",{class:"studioFold",...n?{open:!0}:{}},[e("summary",{},[`${d}\uFF08${a.length} \u6761\uFF1A\u7EC4\u88C5\u4E0A\u4E0B\u6587 / \u5DE5\u5177\u8C03\u7528\u7B49\uFF09`]),...a]))}return n&&o.length===0&&o.push(e("div",{class:"studioPending muted"},["\u672C\u8F6E\u56DE\u5408\u8FDB\u884C\u4E2D\u2026"])),s.push(...o),{nodes:s,shown:o.length+1,folded:l}}function Ur(t,n){let{head:r,turns:s}=Fr(t),a=[],o=0,l=0;for(let d of r)a.push(Pe(d)),o+=1;return s.forEach((d,p)=>{let h=Vr(d,n&&p===s.length-1&&d.rest.every(b=>!(b.kind==="assistant"&&b.text!=="")));a.push(...h.nodes),o+=h.shown,l+=h.folded}),{nodes:a,shown:o,folded:l}}function Wr(t,n){let r=e("div",{}),s=e("div",{class:"studioChatMeta"}),a=e("div",{class:"chat"}),o=e("div",{class:"studioChatScroll"},[a]),l=e("div",{class:"studioCanvasHead"}),d=e("div",{class:"studioCanvasBody"}),p=e("div",{class:"studioCanvas"},[r,l,d]),h=e("div",{class:"studioChat"},[s,o,e("div",{class:"composerBar"},[])]),b=e("h1",{class:"mono",title:n},[n]),$=e("textarea",{placeholder:"\u4E0B\u4E00\u8F6E\u6D88\u606F\uFF08\u5982\uFF1A\u6539\u6210\u5E26\u6D4B\u8BD5\u8282\u70B9\u7684\u7EBF\u6027\u6D41 / preset \u5F15\u7528\u5199\u9519\u4E86\uFF0C\u4FEE\u56DE\u6765\uFF09"}),C=e("button",{class:"primary"},["\u53D1\u9001"]);h.querySelector(".composerBar")?.append($,C);let M=!1,R="",E=-1;C.addEventListener("click",()=>{let v=$.value.trim();v.length===0||M||(C.disabled=!0,j.studioSend(n,v).then(()=>{$.value=""}).catch(U=>{r.replaceChildren(se(U.message))}).finally(()=>{C.disabled=M}))}),t.append(e("div",{class:"contentHead"},[b,e("span",{class:"mono muted"},[n]),e("a",{class:"muted",href:Se},["\u2190 \u56FE\u5DE5\u574A"])]),e("div",{class:"studioShell"},[p,h]));let L=!0,y,x=null,T=null,D=null;Ie().then(v=>{T=v,L&&D!==null&&x!==null&&V(D)});function V(v){D=v,M=v.busy,C.disabled=v.busy||!v.active,C.textContent=v.busy?"\u672C\u8F6E\u8FDB\u884C\u4E2D\u2026":"\u53D1\u9001",v.active||($.placeholder="\u8BE5\u4F1A\u8BDD\u4E0D\u5728\u6D3B\u8DC3\u8868\uFF08server \u91CD\u542F\u540E\u53EA\u8BFB\uFF09\u2014\u2014\u8BF7\u5F00\u65B0\u4F1A\u8BDD\u7EE7\u7EED");let U=v.rows.find(H=>H.kind==="user");if(U!==void 0&&U.kind==="user"){let H=en(U.text);H.length>0&&(b.textContent=H,b.title=U.text,b.classList.remove("mono"))}let _=Ur(v.rows,v.busy);s.replaceChildren(e("div",{class:"kv"},[e("span",{class:`badge ${v.busy?"b-amber":""}`},[v.busy?"\u672C\u8F6E\u8FDB\u884C\u4E2D":"\u7A7A\u95F2"]),e("span",{class:"muted"},[`${v.turns} \u8F6E \xB7 ${_.shown} \u6761\u6D88\u606F`]),..._.folded>0?[e("span",{class:"muted"},[`\u5185\u90E8\u8FC7\u7A0B\u5DF2\u6298\u53E0\uFF08${_.folded} \u6761\u4E0D\u663E\u793A\uFF09`])]:[],...v.active?[]:[e("span",{class:"badge"},["\u53EA\u8BFB"])]]));let W=v.lastTurn;W!==void 0&&(W.exitCode!==0||W.timedOut)&&s.append(e("div",{class:"kv"},[e("span",{class:"badge b-red"},[`\u7B2C ${W.turn} \u8F6E\u5931\u8D25${W.timedOut?"\uFF08\u8D85\u65F6\uFF09":`\uFF08\u9000\u51FA\u7801 ${W.exitCode??"?"}\uFF09`}`]),...W.stderr.length>0?[e("details",{},[e("summary",{class:"muted"},["\u6B7B\u56E0\uFF08stderr\uFF09"]),e("pre",{class:"studioErrors"},[W.stderr])])]:[]]));let X=v.turns===0&&v.rows.length===0?[e("div",{class:"muted",style:"margin:4px 0 10px"},[v.active?"\u8BE5\u4F1A\u8BDD\u5C1A\u65E0\u5DF2\u5B8C\u6210\u8F6E\u6B21\u2014\u2014\u9996\u8F6E\u5931\u8D25\u65F6\u6B7B\u56E0\u89C1\u4E0A\u65B9\u5FBD\u6807\uFF0C\u53EF\u76F4\u63A5\u91CD\u53D1\u4E00\u6761\u6D88\u606F\u91CD\u8BD5\u3002":"\u8BE5\u4F1A\u8BDD\u5C1A\u65E0\u5DF2\u5B8C\u6210\u8F6E\u6B21\uFF1B\u82E5\u9996\u8F6E\u5931\u8D25\u4E14 server \u5DF2\u91CD\u542F\uFF0C\u6B7B\u56E0\uFF08\u5185\u5B58\u89C2\u6D4B\u9762\uFF09\u4E0D\u53EF\u56DE\u770B\u2014\u2014\u53EF\u5F00\u65B0\u4F1A\u8BDD\u7EE7\u7EED\u3002"])]:[];a.replaceChildren(...X,..._.nodes),v.turns!==E&&(E=v.turns,o.scrollTop=o.scrollHeight);let A=v.artifact,c=[],m=[];if(!A.present)c.push(e("span",{class:"muted"},["\u8349\u7A3F\u56FE"])),m.push(e("div",{class:"studioCanvasEmpty muted"},["\u5C1A\u65E0\u56FE\u5DE5\u4EF6\u2014\u2014\u9996\u8F6E\u56DE\u5408\u5B8C\u6210\u540E\u51FA\u73B0\u5728\u8FD9\u91CC\u3002"]));else if(!A.valid)c.push(e("span",{class:"badge b-red"},["\u9759\u6001\u9A8C\u8BC1\u672A\u901A\u8FC7"])),m.push(e("pre",{class:"studioErrors"},[A.errors??""]));else{c.push(e("span",{class:"badge b-green"},["\u9A8C\u8BC1\u901A\u8FC7"]),e("span",{class:"mono"},[A.graphId??""]));let H=e("button",{class:"primary"},[R!==""?"\u5DF2\u5B9A\u7A3F":"\u5B9A\u7A3F\u5165\u56FE\u5E93"]);if(H.disabled=R!==""||M,H.addEventListener("click",()=>{H.disabled=!0,j.studioFinalize(n).then(k=>{R=k.graphId,H.textContent=`\u5DF2\u5B9A\u7A3F\uFF08${k.graphId}\uFF09\u2014\u2014\u56FE\u5E93\u53EF\u89C1`}).catch(k=>{H.disabled=!1,r.replaceChildren(se(k.message))})}),c.push(H),v.graph!==void 0){let k=v.graph,Y=e("div",{class:"gsvg-wrap"});Y.innerHTML=Me(k,new Map,{gates:[],routes:[]},x),Y.addEventListener("click",f=>{let F=f.target.closest("g.gnode")?.getAttribute("data-node")??null;F===null||D===null||(x=x===F?null:F,V(D))}),m.push(Y),m.push(x===null?e("div",{class:"gNodeHint"},["\u70B9\u56FE\u4E0A\u7684\u8282\u70B9\uFF0C\u770B\u5B83\u80FD\u505A\u4EC0\u4E48\u3001\u4EA7\u51FA\u4EC0\u4E48\u3002"]):Ne(k,x,T))}A.decision!==void 0&&m.push(e("details",{class:"fold",style:"margin-top:10px"},[e("summary",{class:"muted"},["\u6784\u56FE\u51B3\u7B56\u8BB0\u5F55"]),e("pre",{class:"studioErrors"},[JSON.stringify(A.decision,null,2)])]))}l.replaceChildren(...c),d.replaceChildren(...m)}return j.studioSnapshot(n).then(v=>(L&&(V(v),y=new EventSource(rn(n)),y.onmessage=U=>{if(L)try{V(JSON.parse(U.data))}catch{}}),v)).catch(v=>{L&&r.replaceChildren(se(v.message))}),()=>{L=!1,y?.close()}}var ft=class{es;timer;alive=!0;constructor(n,r,s=200){this.es=new EventSource(n),this.es.onmessage=()=>{this.alive&&(this.timer!==void 0&&clearTimeout(this.timer),this.timer=setTimeout(()=>{this.timer=void 0,this.alive&&r()},s))}}close(){this.alive=!1,this.timer!==void 0&&clearTimeout(this.timer),this.es.close()}};var tt="\uFF08origin \u89C6\u89D2 = \u9879\u76EE\u6E90\u4ED3\u5E93\uFF09";function Kr(t,n,r,s){return s===!0?n:s===!1?[r]:[...n,r]}function ht(t){return t===!0?{label:{fetch:"\u540C\u6B65\u5230\u672C\u5730",merge:"\u68C0\u51FA\u6D4B\u8BD5\u5206\u652F",pr:"\u63A8\u9001\u5E76\u5F00 PR"},pending:{fetch:"\u540C\u6B65\u4E2D\u2026",merge:"\u68C0\u51FA\u4E2D\u2026",pr:"\u63A8\u9001\u5F00 PR \u4E2D\u2026"}}:{label:{fetch:"\u540C\u6B65\u5230\u672C\u5730",merge:"\u5408\u5E76\u8FDB\u672C\u5730",pr:"\u63A8\u9001\u5E76\u5F00 PR"},pending:{fetch:"\u540C\u6B65\u4E2D\u2026",merge:"\u5408\u5E76\u4E2D\u2026",pr:"\u63A8\u9001\u5F00 PR \u4E2D\u2026"}}}function Gn(t,n){if(!t.present)return[];let r=t.origin.notes.join(`
`),s=[];if(t.origin.mergedIntoBase==="yes"?s.push({label:`\u5DF2\u5408\u5165 ${t.base}`,cls:"b-green",title:t.origin.mergedVia==="pr"?`\u5224\u5B9A\u6765\u6E90\uFF1APR \u5DF2\u5408\u5E76\uFF08\u5E73\u53F0\u6743\u5A01\u4E8B\u5B9E\uFF0Csquash/rebase \u5408\u5E76\u4E5F\u8BA1\u5165\uFF09
\u57FA\u7EBF\uFF1A${t.base}${tt}`:`mainline \u5DF2\u5728 ${t.base} \u5386\u53F2\u5185\uFF08git ancestry\uFF09${tt}`}):t.origin.mergedIntoBase==="no"?s.push({label:`\u672A\u5408\u5165 ${t.base}`,cls:"",title:`mainline \u5C1A\u672A\u51FA\u73B0\u5728 ${t.base} \u5386\u53F2\u5185${tt}${r!==""?`
${r}`:""}`}):s.push({label:"\u5408\u5165\u672A\u77E5",cls:"",title:r!==""?r:`\u5408\u5165\u72B6\u6001\u6682\u4E0D\u53EF\u5224\u5B9A${tt}`}),t.origin.pr!==null){let d=t.origin.pr,p=d.state==="OPEN"?"open":d.state==="MERGED"?"\u5DF2\u5408\u5E76":"\u5DF2\u5173\u95ED",h=d.state==="OPEN"?"b-blue":d.state==="MERGED"?"b-green":"b-red";s.push({label:`PR #${d.number} ${p}`,cls:h,title:`PR \u72B6\u6001\u6765\u81EA gh\uFF08\u8FDC\u7A0B\u6743\u5A01\uFF09${d.state==="OPEN"?"\u2014\u2014\u5206\u652F\u5DF2\u63A8\u9001\u8FDC\u7A0B\uFF0C\u7B49\u5F85\u5408\u5E76":""}`,href:d.url})}else t.origin.pushed==="yes"?s.push({label:"\u5DF2\u63A8\u9001\xB7\u672A\u5F00 PR",cls:"b-blue",title:"\u5206\u652F\u5DF2\u5728 origin\uFF0C\u4F46 gh \u672A\u67E5\u5230\u5BF9\u5E94 PR\u2014\u2014\u53EF\u80FD\u5EFA PR \u5931\u8D25\u6216\u624B\u52A8\u63A8\u9001\uFF0C\u53EF\u5728 CLI \u8865\u5F00\uFF08gh pr create\uFF09\u6216\u76F4\u63A5\u5408\u5E76"}):t.origin.pushed==="no"?s.push({label:"\u672A\u63A8\u9001",cls:"",title:`\u5206\u652F\u4E0D\u5728 origin${tt}\u2014\u2014\u63A8\u9001\u53EA\u53D1\u751F\u5728\u663E\u5F0F pr \u51FA\u53E3\uFF08\u660E\u793A\u624D\u63A8\uFF09`}):t.origin.pushed==="diverged"?s.push({label:"origin \u5206\u652F\u4E0D\u4E00\u81F4",cls:"b-amber",title:r!==""?r:"origin \u5206\u652F tip \u4E0E mainline \u4E0D\u4E00\u81F4"}):s.push({label:"\u8FDC\u7A0B\u672A\u77E5",cls:"",title:r!==""?r:"\u63A8\u9001\u72B6\u6001\u6682\u4E0D\u53EF\u5224\u5B9A"});let a=t.local,o=a!==null?a.notes.join(`
`):"",l;return a===null?l={label:"\u672C\u5730\u672A\u77E5",cls:"",title:"\u672A\u63D0\u4F9B\u672C\u5730\u5DE5\u4F5C\u526F\u672C\u8DEF\u5F84\u2014\u2014\u7528\u4EA4\u4ED8\u51FA\u53E3\u52A8\u4F5C\u4E00\u6B21\uFF08\u8DEF\u5F84\u6309\u9879\u76EE\u8BB0\u4F4F\uFF09\u540E\uFF0C\u8FD9\u91CC\u4F1A\u663E\u793A\u7269\u5316/\u5408\u5165\u72B6\u6001"}:a.mergedIntoBranch==="yes"?l={label:`\u672C\u5730 ${a.target} \u5DF2\u5408\u5165`,cls:"b-green",title:`mainline \u5DF2\u5408\u5165\u5DE5\u4F5C\u526F\u672C ${a.into} \u7684 ${a.target}`}:a.materialized==="yes"?l={label:"\u5DF2\u7269\u5316\u672C\u5730\u5206\u652F",cls:"b-blue",title:`run/<id>/mainline \u5DF2\u540C\u6B65\u5230 ${a.into}\uFF0C\u5C1A\u672A\u5408\u5165 ${a.target}\uFF08\u53EF\u7528\u300C\u5408\u5E76\u8FDB ${a.target}\u300D\u51FA\u53E3\uFF09`}:a.materialized==="no"&&a.mergedIntoBranch==="no"?l={label:"\u672A\u540C\u6B65\u672C\u5730",cls:"",title:`\u5DE5\u4F5C\u526F\u672C ${a.into} \u5C1A\u65E0\u8BE5\u4EA4\u4ED8\uFF08\u7269\u5316\u4E0E\u5408\u5165\u5747\u672A\u53D1\u751F\uFF09${o!==""?`
${o}`:""}`}:l={label:"\u672C\u5730\u672A\u77E5",cls:"",title:o!==""?o:"\u672C\u5730\u89C6\u89D2\u6682\u4E0D\u53EF\u5224\u5B9A"},Kr(t,s,l,n)}function qr(t){return t.filter(n=>n.kind==="error")}var Jr=new Set([".png",".jpg",".jpeg",".gif",".webp",".svg"]);function Ve(t){let n=t.lastIndexOf(".");return n>=0&&Jr.has(t.slice(n).toLowerCase())}var Yr=performance.now();function Xr(t){let n=t.querySelectorAll("g.gnode.gn-run rect");for(let r of n){let s=parseFloat(getComputedStyle(r).animationDuration)*1e3;Number.isFinite(s)&&s>0&&(r.style.animationDelay=`${-((performance.now()-Yr)%s)}ms`)}}function On(t,n,r){let s=e("div",{}),a=e("h1",{class:"mono",title:r},[r]),o=e("span",{class:"headTask",title:""},[]),l=e("span",{class:"headStatus"},[]),d=e("span",{class:"headActions"},[]),p=e("div",{class:"contentHead"},[a,o,l,d]),h=e("div",{class:"nodeDrawer off"}),b=null,$=null;Promise.all([Ie(),dt()]).then(([i,u])=>{b=i,$=u,m!==null&&H!==null&&(Ke(m,H),A!==null&&ge(m,H))});let C=e("div",{}),M=e("div",{}),R=e("div",{id:"graph-view"}),E=e("div",{}),L=e("div",{}),y=e("div",{}),x=e("details",{class:"fold"},[e("summary",{},["\u4EA4\u4ED8\u62A5\u544A"]),y]),T=e("div",{}),D=e("details",{class:"fold"},[e("summary",{},["\u7EC6\u8282\uFF1A\u51B3\u7B56\u8BB0\u5F55 \xB7 \u4EBA\u5DE5\u95E8\u7981 \xB7 \u8DEF\u7531"]),T]),V=e("div",{class:"contentScroll"},[s,C,R,E,L,D]);t.append(p,V,h);let v=!0,U=!1,_=!1,W=null,X=null,A=null,c=null,m=null,H=null,k=null,Y=new Map,f=null,F=!1,G=null,ee=null,B=e("div",{}),S=null,K=e("span",{}),q=null,Z=!1,w=null,P=null,I,te=0,ae="fetch",ie="main",Re=!1,De=null,$e=e("span",{class:"exitSplit"});j.source(n).then(i=>{ee=i.intoDefault??null,Ot(),!F&&m!==null&&m.terminal?.status==="delivered"&&he(m)}).catch(()=>{});function Ge(){let i=localStorage.getItem(`dsh-orchestra:fetchInto:${n}`);return i!==null&&i.length>0?i:ee}function Ot(){let i=Ge();if(I===i)return;I=i;let u=++te;if(i===null){P=null;return}j.exitMode(n,i).then(g=>{u===te&&(P=g.intoOrigin,!F&&m!==null&&m.terminal?.status==="delivered"&&(he(m),Ce(m,H)))}).catch(()=>{u===te&&(P=!1,!F&&m!==null&&m.terminal?.status==="delivered"&&(he(m),Ce(m,H)))})}function Bt(){let i=e("input",{type:"text",placeholder:"\u672C\u5730\u5DE5\u4F5C\u526F\u672C\u8DEF\u5F84\uFF08\u586B\u4E00\u6B21\uFF0C\u6309\u9879\u76EE\u8BB0\u4F4F\uFF09",class:"syncInto mono"}),u=e("button",{class:"primary"},["\u6267\u884C"]);u.addEventListener("click",()=>{let g=i.value.trim();g.length!==0&&(localStorage.setItem(`dsh-orchestra:fetchInto:${n}`,g),K.replaceChildren(),rt(ae,g))}),K.replaceChildren(i,u),m!==null&&he(m),i.focus()}function Ue(){if(S===null){B.replaceChildren();return}let i=S.status==="ok"?"":S.status==="halt"?" e-halt":" e-error",u=e("div",{class:`exitNote${i}`},[e("span",{class:"exitNoteDot"}),e("span",{class:"exitNoteSummary"},[`${ht(P).label[S.kind]}\uFF1A${S.summary}`]),e("details",{},[e("summary",{},["CLI \u8F93\u51FA"]),e("pre",{},[S.output])])]),g=e("button",{class:"exitNoteClose",title:"\u5173\u95ED\u53CD\u9988\u6761"},["\xD7"]);g.addEventListener("click",()=>{S=null,Ue()}),u.append(g),B.replaceChildren(u)}function rt(i,u,g){F=!0,G=i,m!==null&&he(m),(i==="fetch"?j.fetchInto(n,r,u):i==="merge"?j.mergeInto(n,r,u,g):j.prInto(n,r,u)).then(async({pid:z})=>{let Q=Date.now()+(i==="pr"?12e4:3e4);for(;;){await new Promise(le=>setTimeout(le,500));let N=await j.spawnStatus(z).catch(()=>null);if(N===null){F=!1,G=null,S={kind:i,status:"error",summary:"spawn \u8BB0\u5F55\u4E0D\u53EF\u67E5\uFF08server \u5DF2\u91CD\u542F\uFF1F\uFF09\u2014\u2014\u7A0D\u540E\u5728\u672C\u5730 git log \u786E\u8BA4\u7ED3\u679C",output:""},Ue(),m!==null&&he(m);return}if(!N.exited){if(Date.now()<=Q)continue;F=!1,G=null,S={kind:i,status:"error",summary:"\u4ECD\u5728\u6267\u884C\uFF08\u8D85\u65F6\uFF09\u2014\u2014\u5B8C\u6210\u540E\u5728\u672C\u5730 git log / gh \u786E\u8BA4\u7ED3\u679C",output:N.output.trim()},Ue(),m!==null&&he(m);return}F=!1,G=null;let oe=N.output.trim(),re=i==="merge"&&P===!0&&N.code===0?" \u6D4B\u8BD5\u901A\u8FC7\u540E\u63A8\u9001\u5E76\u5F00 PR\u2014\u2014main \u53EA\u7531 PR \u5408\u5165\u5199\u5165\u8FD9\u4E00\u6B21\uFF0C\u672C\u5730 main \u7528 git pull --ff-only \u5FEB\u8FDB\u66F4\u65B0":"";S=N.code===0?{kind:i,status:"ok",summary:`${oe.split(`
`)[0]??"\u5B8C\u6210"}${re}`,output:oe}:N.code===1?{kind:i,status:"halt",summary:oe.split(`
`)[0]??"\u505C\u6446\u2014\u2014\u5C55\u5F00 CLI \u8F93\u51FA\u770B\u624B\u5DE5\u6307\u5F15",output:oe}:{kind:i,status:"error",summary:`\u5931\u8D25\uFF08\u9000\u51FA\u7801 ${N.code??"?"}\uFF09`,output:oe},Ue(),m!==null&&he(m),zt();return}}).catch(z=>{F=!1,G=null,S={kind:i,status:"error",summary:z.message,output:""},Ue(),m!==null&&he(m)})}function zt(){q=null,w=null,j.integration(n,r,Ge()??void 0,ie).then(i=>{q=i,m!==null&&Ce(m,H)}).catch(i=>{w=i.message,m!==null&&Ce(m,H)})}let Ft=new ft(tn(n,r),()=>{st()}),_t=setInterval(()=>{st()},5e3);R.addEventListener("click",i=>{let g=i.target.closest("g.gnode")?.getAttribute("data-node")??null;g===null||m===null||(g!==A&&(c=null),A=A===g?null:g,Ke(m,H),ge(m,H))});let Vt=i=>{i.key!=="Escape"||A===null||m===null||(A=null,c=null,Ke(m,H),ge(m,H))};window.addEventListener("keydown",Vt);function Vn(i){let u=i.terminal!==null&&i.terminal.status==="failed",g=[C,...u?[M]:[B],R,E,L,...i.terminal!==null?[x]:[],D];V.replaceChildren(s,...g)}function Un(){let i=e("button",{},[f==="busy"?"\u6C89\u6DC0\u4E2D\u2026":"\u6C89\u6DC0\u5165\u56FE\u5E93"]);return f==="busy"&&(i.disabled=!0),i.addEventListener("click",()=>{f="busy",Ce(m,H),j.saveGraph(n,r).then(()=>{f="\u5DF2\u89E6\u53D1\u6C89\u6DC0\uFF08graphs save \u5B50\u8FDB\u7A0B\uFF0C\u5E42\u7B49\uFF09\u2014\u2014\u7A0D\u540E\u56FE\u5E93\u53EF\u89C1",m!==null&&Ce(m,H)}).catch(u=>{f=`\u6C89\u6DC0\u5931\u8D25\uFF1A${u.message}`,m!==null&&Ce(m,H)})}),i}function We(){let i=Ge()!==null,u=G==="merge",g=P===!0,O=ht(P),z=e("button",{...F&&!u?{title:"\u6709\u4EA4\u4ED8\u52A8\u4F5C\u5728\u9014"}:i?g?{title:"\u68C0\u51FA run \u5206\u652F\u5E76\u628A main \u5408\u8FDB\u6765\uFF08main \u4E0D\u4F1A\u88AB\u5199\u5165\uFF09\uFF1B\u6D4B\u8BD5\u901A\u8FC7\u540E\u63A8\u9001\u5E76\u5F00 PR"}:{}:{title:"\u9009\u62E9\u672C\u5730\u5DE5\u4F5C\u526F\u672C\uFF08\u586B\u4E00\u6B21\uFF0C\u6309\u9879\u76EE\u8BB0\u4F4F\uFF09"}},[u?O.pending.merge:g?O.label.merge:`\u5408\u5E76\u8FDB ${ie}`]);if(F&&(z.disabled=!0),z.addEventListener("click",()=>{if(F)return;let N=Ge();if(N===null){ae="merge",Bt();return}if(g){rt("merge",N);return}rt("merge",N,ie)}),g){$e.replaceChildren(z);return}let Q=e("button",{class:"exitCaret",title:"\u9009\u62E9\u76EE\u6807\u5206\u652F"},["\u25BE"]);if(F&&(Q.disabled=!0),Q.addEventListener("click",()=>{Re=!Re,Re&&De===null&&j.branches(n).then(N=>{De=N.branches,We()}).catch(()=>{De=[],We()}),We()}),$e.replaceChildren(z,Q),Re){let N=e("span",{class:"exitList"}),oe=De??[];for(let re of oe){let le=e("button",{class:`exitBranch${re===ie?" cur":""}`},[re]);le.addEventListener("click",()=>{ie=re,Re=!1,We()}),N.append(le)}oe.length===0&&N.append(e("span",{class:"exitBranchEmpty muted"},["\u5206\u652F\u6E05\u5355\u4E0D\u53EF\u5F97"])),$e.append(N)}}function Ut(i){let u=Ge()!==null,g=G===i,{label:O,pending:z}=ht(P),Q=e("button",{...F&&!g?{title:"\u6709\u4EA4\u4ED8\u52A8\u4F5C\u5728\u9014"}:u?{}:{title:"\u9009\u62E9\u672C\u5730\u5DE5\u4F5C\u526F\u672C\uFF08\u586B\u4E00\u6B21\uFF0C\u6309\u9879\u76EE\u8BB0\u4F4F\uFF09"}},[g?z[i]:u?O[i]:`${O[i]}\u2026`]);return F&&(Q.disabled=!0),Q.addEventListener("click",()=>{if(F)return;let N=Ge();if(N===null){ae=i,Bt();return}rt(i,N)}),Q}function Wn(i){if(i.terminal===null){x.dataset.loaded="0";return}x.replaceChildren(e("summary",{},[`\u4EA4\u4ED8\u62A5\u544A\uFF08mainline \xB7 \u8282\u70B9\u65F6\u95F4\u7EBF \xB7 \u5236\u54C1\u6EAF\u6E90 \xB7 token \u6210\u672C${i.terminal.status==="failed"?" \xB7 \u5931\u8D25\u5F52\u56E0":""}\uFF09`]),y)}x.addEventListener("toggle",()=>{!x.open||x.dataset.loaded==="1"||j.report(n,r).then(({report:i})=>{x.dataset.loaded="1",y.replaceChildren(e("pre",{},[i]))}).catch(i=>{y.replaceChildren(se(i.message))})});function he(i){let u=i.run?.task??"";u.length>0?(o.textContent=fe(u,26),o.title=u,o.hidden=!1):(o.textContent="",o.title="",o.hidden=!0),l.replaceChildren(e("span",{class:`badge ${Je(i.summary.status)}`},[i.summary.status]),...i.summary.awaitingGate?[e("span",{class:"badge b-blue"},["\u7B49\u5F85\u95E8\u7981\u786E\u8BA4"])]:[]),mt(i)}function mt(i){if(i.terminal!==null){if(i.terminal.status==="delivered"){Ot(),We(),d.replaceChildren(Ut("fetch"),$e,...P===!1?[]:[Ut("pr")],K);return}d.replaceChildren();return}if(_){d.replaceChildren(e("span",{class:"muted"},["\u5DF2\u89E6\u53D1 CLI \u5B50\u8FDB\u7A0B\u2014\u2014\u4E8B\u4EF6\u5230\u8FBE\u540E\u81EA\u52A8\u5237\u65B0"]));return}let u=(g,O)=>{_=!0;for(let z of g)z.disabled=!0;O().then(()=>{_=!1,mt(i),st()}).catch(z=>{_=!1,s.replaceChildren(se(z.message)),mt(i)})};if(i.summary.awaitingGate){let g=e("button",{class:"primary"},["\u653E\u884C"]),O=e("button",{class:"danger"},["\u653E\u5F03"]);g.addEventListener("click",()=>u([g,O],()=>j.confirm(n,r,!1))),O.addEventListener("click",()=>u([g,O],()=>j.confirm(n,r,!0))),d.replaceChildren(g,O)}else if(i.summary.status==="stopped"||i.summary.status==="stopped-unknown"){let g=e("button",{},["resume\uFF08\u65AD\u70B9\u7EED\u8DD1\uFF09"]);g.addEventListener("click",()=>u([g],()=>j.resume(n,r))),d.replaceChildren(g)}else{let g=e("button",{class:"danger"},["\u505C\u6B62"]),O=e("button",{},["resume\uFF08\u65AD\u70B9\u7EED\u8DD1\uFF09"]);g.addEventListener("click",()=>u([g,O],()=>j.stop(n,r))),O.addEventListener("click",()=>u([g,O],()=>j.resume(n,r))),d.replaceChildren(g,O)}}function Ce(i,u){let g=i.insts.filter(pe=>pe.phase==="failed").length,O=Ye(i.tokens.total),z=[];i.summary.awaitingGate?z.push("run \u505C\u5728\u4EBA\u5DE5\u95E8\u7981\u2014\u2014\u7528\u53F3\u4E0A\u89D2\u6309\u94AE\u653E\u884C\uFF08\u7EED\u8DD1\u4E0B\u6E38\uFF09\u6216\u653E\u5F03\uFF08\u4E0B\u6E38 cancelled\uFF0C\u7EC8\u6001 aborted\uFF09"):i.summary.status==="stopped"||i.summary.status==="stopped-unknown"?z.push("run \u5DF2\u505C\u6B62\uFF08supervisor \u4E0D\u5728\u6267\u884C\uFF0C\u88AB\u7EC8\u6B62\u7684\u5B9E\u4F8B\u5F85\u6536\u655B\uFF09\u2014\u2014resume \u7EED\u8DD1\u6216 confirm --abort \u653E\u5F03"):i.terminal===null&&i.orphans.length>0&&z.push(`\u68C0\u6D4B\u5230 ${i.orphans.length} \u4E2A\u5B64\u513F\u5B9E\u4F8B\u2014\u2014\u53F3\u4E0A\u89D2 resume \u91CD\u653E\u5904\u7406`);let Q=e("div",{class:"kv"},[e("span",{class:"muted"},[`${i.summary.done}/${i.summary.total} \u5B9E\u4F8B\u7ED3\u675F${g>0?` \xB7 ${g} \u5931\u8D25`:""}`]),e("span",{class:"muted"},[`\u65F6\u957F ${ke(i.durationS)}`]),e("span",{class:"muted",title:`${i.tokens.covered}/${i.tokens.of} \u5B9E\u4F8B\u4E0A\u62A5\u7528\u91CF`},[`token ${O.total}`,...O.parts.map(pe=>` \xB7 ${pe.label} ${pe.value}`)]),...i.orphans.length>0?[e("span",{class:"badge b-red"},[`\u5B64\u513F ${i.orphans.length}`])]:[],...z.map(pe=>e("span",{class:"muted"},[pe]))]),N=i.terminal!==null&&i.terminal.status!=="failed"?e("div",{class:"kv"},[e("span",{class:`badge ${Je(i.terminal.status)}`},[`\u7EC8\u6001\uFF1A${i.terminal.status}`]),e("span",{class:"muted"},[i.terminal.why]),...i.terminal.mainline!==void 0?[e("span",{class:"mono muted"},[`mainline \u2192 ${i.terminal.mainline}`])]:[]]):null,oe=e("div",{class:"kv"},[e("span",{class:"mono"},[`\u56FE ${u?.graphId??i.summary.graph}`]),u!==null&&u.available?e("span",{class:"muted"},[u.source==="adopted"?"\uFF08\u6765\u6E90\uFF1A\u91C7\u7EB3\u56FE\u5236\u54C1\uFF09":u.source==="registered"?"\uFF08\u6765\u6E90\uFF1A\u6CE8\u518C\u56FE\uFF09":"\uFF08\u6765\u6E90\uFF1A\u5185\u7F6E\u56FE\uFF09"]):e("span",{class:"muted"},["\uFF08\u663E\u5F0F\u8DEF\u5F84\u56FE\uFF0C\u5185\u5BB9\u672A\u968F run \u5B58\u6863\u2014\u2014\u8BF4\u660E\u89C1\u4E0B\u65B9\u300C\u56FE\u300D\u533A\uFF09"])]),re=i.adopted!==null?e("div",{class:"kv"},[e("span",{class:"muted"},[`\u91C7\u7EB3\u5207\u6362\uFF1A${i.adopted.graph}\uFF08\u6765\u81EA ${i.adopted.inst} \u7684\u56FE\u5236\u54C1\uFF09`]),Un(),...f!==null?[e("span",{class:"muted"},[f])]:[]]):null,le=(()=>{if(i.terminal===null||i.terminal.status!=="delivered")return null;Z||(Z=!0,zt());let pe=q!==null?Gn(q,P).map(me=>me.href!==void 0?e("a",{class:`badge ${me.cls}`,href:me.href,title:me.title,target:"_blank",rel:"noreferrer"},[me.label]):e("span",{class:`badge ${me.cls}`,title:me.title},[me.label])):[e("span",{class:"muted"},[w!==null?`\u96C6\u6210\u72B6\u6001\u4E0D\u53EF\u5F97\uFF1A${w}`:"\u96C6\u6210\u72B6\u6001\u67E5\u8BE2\u4E2D\u2026"])];return e("div",{class:"kv integrationChips"},[e("span",{class:"muted"},["\u96C6\u6210\uFF1A"]),...pe])})(),Oe=i.run?.task!==void 0&&i.run.task.length>0?e("div",{class:"taskBlock"},[e("div",{class:"taskBlockLabel"},["\u4EFB\u52A1"]),e("div",{class:"task-quote"},[i.run.task])]):e("div",{class:"muted"},["\uFF08\u65E7\u65E5\u5FD7\u65E0\u4EFB\u52A1\u8BB0\u5F55\uFF09"]);C.replaceChildren(Oe,Q,...N!==null?[N]:[],...le!==null?[le]:[],oe,...re!==null?[re]:[])}function Kn(i){for(let u of i.insts)u.phase!=="failed"||Y.has(u.inst)||(Y.set(u.inst,null),j.session(n,r,u.inst).then(g=>{Y.set(u.inst,g.available?{errors:qr(g.rows)}:{reason:g.reason}),Wt()}).catch(g=>{Y.set(u.inst,{reason:g.message}),Wt()}))}function Wt(){!v||m===null||(Kt(m),ge(m,H))}function qn(i,u){return e("div",{class:"kv nodeErr"},[e("span",{class:"mono"},[i]),...u.code!==void 0?[e("span",{class:"badge b-red"},[u.code])]:[],e("span",{class:"errText"},[u.text]),e("a",{class:"muted",href:vt(n,r,i)},["\u4F1A\u8BDD \u2192"])])}function Jn(i){let u=Y.get(i);return u==null||!("errors"in u)?[]:u.errors.map(g=>e("div",{class:"kv nodeErr"},[e("span",{class:"muted"},["\u8282\u70B9\u81EA\u62A5\u9519\u8BEF\uFF1A"]),...g.code!==void 0?[e("span",{class:"badge b-red"},[g.code])]:[],e("span",{class:"errText"},[g.text])]))}function Yn(i){let u=[];for(let g of i.insts){if(g.phase!=="failed")continue;let O=Y.get(g.inst);if(!(O==null||!("errors"in O)))for(let z of O.errors)u.push(qn(g.inst,z))}return u.length===0?[]:[e("div",{class:"nodeErrHead",title:"\u8282\u70B9\u5185 dsh \u4F1A\u8BDD\u6863\u7684 turn/end \u9519\u8BEF\u539F\u6587\uFF1B\u9875\u9762\u4E0A\u7684\u300C\u8FDB\u7A0B\u5D29\u6E83\u300D\u53EA\u662F runtime \u7684\u5F52\u56E0\u7C7B\u522B"},["\u8282\u70B9\u81EA\u62A5\u9519\u8BEF\uFF08\u8282\u70B9\u5185 dsh \u4F1A\u8BDD\u6863\u539F\u6587\u2014\u2014runtime \u7684\u300C\u8FDB\u7A0B\u5D29\u6E83\u300D\u53EA\u662F\u5F52\u56E0\u7C7B\u522B\uFF09"]),...u]}function Kt(i){if(i.terminal===null||i.terminal.status!=="failed"){M.replaceChildren();return}M.replaceChildren(e("div",{class:"outcomeFailed"},[e("div",{class:"kv"},[e("span",{class:"badge b-red"},[`\u7EC8\u6001\uFF1A${i.terminal.status}`]),e("span",{},[i.terminal.why])]),...i.terminal.mainline!==void 0?[e("div",{class:"mono muted",style:"margin-top:6px"},[`mainline \u2192 ${i.terminal.mainline}`])]:[],...Yn(i)]))}function Ke(i,u){if(u===null){R.replaceChildren(e("h2",{},["\u56FE\uFF08\u51BB\u7ED3\u56FE + \u6267\u884C\u53E0\u52A0\uFF09"]),e("div",{class:"muted"},["\u56FE\u6570\u636E\u4E0D\u53EF\u8BFB"]));return}let g=e("h2",{},["\u56FE\uFF08\u51BB\u7ED3\u56FE + \u6267\u884C\u53E0\u52A0\uFF09"]);if(!u.available||u.graph===void 0){let re=u.graphId.split("@")[0]??u.graphId,le=k?.graphs.filter(pe=>pe.id===u.graphId||pe.id.startsWith(`${re}@`))??[],Oe=le.length>0?e("a",{href:Qt(le[0].id)},[le[0].id===u.graphId?`\u5728\u56FE\u5E93\u67E5\u770B ${le[0].id}`:`\u56FE\u5E93\u6709\u540C\u540D\u56FE ${le[0].id}\uFF08\u53E6\u4E00\u7248\u672C\uFF0C\u7ED3\u6784\u4F9B\u53C2\u8003\uFF09`]):e("a",{href:"#/graphs"},["\u6253\u5F00\u56FE\u5E93"]);R.replaceChildren(g,e("div",{class:"kv"},[e("span",{},["\u8FD9\u6B21 run \u7528\u7684\u662F\u663E\u5F0F\u8DEF\u5F84\u56FE\uFF1Arun \u53EA\u8BB0\u5F55\u4E86\u56FE id\uFF0C\u6CA1\u6709\u5B58\u6863\u56FE\u5185\u5BB9\uFF0C\u6240\u4EE5\u8FD9\u91CC\u753B\u4E0D\u51FA\u6267\u884C\u56FE\u3002"]),Oe]),e("details",{class:"muted"},[e("summary",{},["\u4E3A\u4EC0\u4E48\u753B\u4E0D\u51FA\uFF1F\u4EE5\u540E\u600E\u4E48\u770B\uFF1F"]),e("div",{class:"muted",style:"margin-top:6px"},["\u53D1\u8D77 run \u65F6\u7528 --graph \u6307\u5411\u672C\u5730\u6587\u4EF6\uFF08\u663E\u5F0F\u8DEF\u5F84\u56FE\uFF09\uFF0C\u5185\u5BB9\u4E0D\u8FDB run \u5B58\u6863\uFF1B\u672C\u6B21\u56FE id\uFF1A",e("span",{class:"mono"},[u.graphId]),`\u3002\u628A\u5B83\u6CE8\u518C\u8FDB\u56FE\u5E93\uFF08CLI\uFF1Adsh-orchestra graphs register <\u6587\u4EF6>\uFF09\u540E\uFF0C\u4E4B\u540E\u7684 run \u5373\u53EF\u6309 id \u56DE\u8BFB\u56FE\u7ED3\u6784\u3002${u.reason!==void 0?`\uFF08${u.reason}\uFF09`:""}`])]));return}let O=[["ok","\u6210\u529F"],["run","\u8FDB\u884C"],["ready","\u5C31\u7EEA"],["fail","\u5931\u8D25"],["vgreen","\u9A8C\u8BC1 green"],["vred","\u9A8C\u8BC1 red"]],z=pn(u.graph,b,$,i.run?.nodeModels),Q=Object.values(z).some(re=>re.length>0),N=e("div",{class:"kv glegend"},[e("span",{class:"muted"},["\u6267\u884C\u53E0\u52A0\uFF1A"]),...O.map(([re,le])=>e("span",{class:"lgspan"},[e("i",{class:`lg lg-${re}`}),` ${le}`])),e("span",{class:"muted"},["\xB7 \u865A\u7EBF\u5F2F\u8FB9 = \u5931\u8D25\u8DEF\u7531\u56DE\u8FB9\uFF08\u89E6\u53D1\u540E\u53D8\u5B9E\u7EBF\u7EA2\uFF09\xB7\u300C\u95E8\u7981\u300D= \u8BE5\u8FB9\u9700\u4EBA\u5DE5\u786E\u8BA4\u540E\u624D\u653E\u884C"]),...Q?[e("span",{class:"muted"},["\xB7 \u6846\u5185\u578B\u53F7\u884C\uFF08\u5982 deepseek-v4-flash\uFF09= \u8282\u70B9\u5B9E\u9645\u5DE5\u4F5C\u6A21\u578B"])]:[]]),oe=e("div",{class:"gsvg-wrap"});oe.innerHTML=Me(u.graph,cn(i.insts,i.verdicts),{gates:i.gates.map(re=>({from:re.from,to:re.to})),routes:i.routes.map(re=>({from:re.from,to:re.to,on:re.on}))},A,z),R.replaceChildren(g,N,oe),Xr(oe)}function qt(i,u,g){if(c!==null&&c.inst===u&&c.path===g){c=null,ge(m,i);return}c={inst:u,path:g,content:null},ge(m,i),h.querySelector(".dvView")?.scrollIntoView({behavior:"smooth",block:"nearest"}),!Ve(g)&&j.artifactText(n,r,g).then(O=>{O.length>512*1024&&(O=`${O.slice(0,512*1024)}

\u2026\uFF08\u8D85\u8FC7 512KB\uFF0C\u622A\u65AD\u5C55\u793A\uFF09`),c!==null&&c.inst===u&&c.path===g&&(c.content=O,ge(m,i))}).catch(O=>{c!==null&&c.inst===u&&c.path===g&&(c.content=`\uFF08\u8BFB\u53D6\u5931\u8D25\uFF1A${O.message}\uFF09`,ge(m,i))})}function Jt(i,u){let g=[],O=i.run?.nodeModels?.[u];O!==void 0&&g.push(`\u6A21\u578B ${O}`);let z=i.run?.nodeEfforts?.[u];z!==void 0&&g.push(`\u601D\u8003\u6DF1\u5EA6 ${z}`);let Q=i.run?.nodeBudgets?.[u];Q!==void 0&&g.push(`token \u2264${He(Q)}`);let N=i.run?.nodeTimes?.[u];return N!==void 0&&g.push(`\u65F6\u9650 ${ke(N)}`),g.length>0?`run \u8986\u76D6\uFF1A${g.join(" \xB7 ")}`:null}function ge(i,u){if(A===null){h.classList.add("off"),h.replaceChildren(),c=null;return}h.classList.remove("off");let g=e("button",{},["\u5173\u95ED"]);g.addEventListener("click",()=>{A=null,Ke(i,u),ge(i,u)});let O=u?.graph?.nodes[A],z=i.insts.filter(N=>N.node===A),Q=[];for(let N of z){let oe=e("button",{},["\u67E5\u770B\u4F1A\u8BDD"]);oe.addEventListener("click",()=>{location.hash=vt(n,r,N.inst)});let re=i.verdicts?.find(ce=>ce.inst===N.inst)??null,le=re!==null?[e("div",{class:"kv verdictLine"},[e("span",{class:`gvbadge bv-${re.verdict}`},[`\u9A8C\u8BC1 ${re.verdict}`]),re.summary!==null?e("span",{},[re.summary]):e("span",{class:"muted"},["\uFF08summary \u5236\u54C1\u4E0D\u53EF\u8BFB\uFF09"]),...re.path.length>0?[(()=>{let ce=e("button",{},["\u8BC1\u636E"]);return ce.addEventListener("click",()=>qt(u,N.inst,re.path)),ce})()]:[]])]:[],Oe=(W?.items??[]).map(ce=>ce.path).filter(ce=>ce.startsWith(`${N.inst}/`)&&!ce.startsWith(".meta/")),pe=Oe.length>0?[e("div",{class:"kv drawerArts"},[e("span",{class:"muted"},["\u5236\u54C1\uFF1A"]),...Oe.map(ce=>{let Xt=e("button",{class:"mono artJump"},[ce.slice(N.inst.length+1)]);return Xt.addEventListener("click",()=>qt(u,N.inst,ce)),Xt})])]:[],me=c!==null&&c.inst===N.inst?[e("div",{class:"dvView"},[e("div",{class:"kv dvHead"},[e("span",{class:"mono"},[c.path]),(()=>{let ce=e("button",{},["\u5173\u95ED"]);return ce.addEventListener("click",()=>{c=null,ge(i,u)}),ce})()]),...Ve(c.path)?[e("img",{class:"artImg",src:at(n,r,c.path),alt:c.path})]:c.content!==null?[e("pre",{},[c.content])]:[e("div",{class:"muted dvLoad"},[`\u8BFB\u53D6 ${c.path}\u2026`])]])]:[];Q.push(e("div",{class:"instCard"},[e("div",{class:"kv"},[e("span",{class:"mono"},[N.inst]),e("span",{class:`badge ${Je(N.phase)}`},[N.phase])]),...le,...pe,...me,e("div",{class:"kv muted"},[N.slot!==void 0?`attempt ${N.attempt} \xB7 fanout \u8F68 ${N.slot}`:`attempt ${N.attempt}`]),...N.branch!==void 0?[e("div",{class:"kv mono muted"},[N.branch])]:[],...N.usage!==void 0?[e("div",{class:"kv"},[`token ${N.usage}`])]:[],...N.failedKind!==void 0?[e("div",{class:"kv"},[`\u5931\u8D25\u539F\u56E0\uFF1A${wt(N.failedKind)}`])]:[],...N.exitReason!==void 0?[e("div",{class:"kv muted"},[`\u8282\u70B9\u7EC8\u7AEF\u5F52\u56E0\uFF1A${N.exitReason}`])]:[],...Jn(N.inst),...N.worktree!==void 0?[e("div",{class:"kv muted mono"},[N.worktree])]:[],e("div",{class:"kv"},[oe])]))}h.replaceChildren(e("div",{class:"head"},[e("h3",{class:"mono"},[A]),g]),e("div",{class:"sub"},[O!==void 0?`${O.preset.raw}${O.fanout!==void 0?" \xB7 fanout":""}`:"\uFF08\u56FE\u6570\u636E\u4E0D\u53EF\u8BFB\uFF0C\u8282\u70B9\u58F0\u660E\u7F3A\u5931\uFF09"]),...O!==void 0&&u?.graph!==void 0?[Ne(u.graph,A,b)]:[],...Jt(i,A)!==null?[e("div",{class:"kv",style:"margin-top:8px"},[Jt(i,A)])]:[],...z.length===0?[e("div",{class:"muted",style:"margin-top:12px"},["\u8BE5\u8282\u70B9\u5C1A\u65E0\u5B9E\u4F8B\u2014\u2014\u672A\u8C03\u5EA6\uFF08\u4E0A\u6E38 when \u672A\u8FC7/\u95E8\u7981\u672A\u653E\u884C\uFF09\u6216\u672A\u7269\u5316"])]:Q)}function Xn(i){let u=e("tbody",{});for(let g of i.insts){let O=g.failedKind!==void 0?wt(g.failedKind):g.exitReason!==void 0&&g.exitReason!=="completed"?g.exitReason:"",z=g.usage!==void 0?Ye(g.usage):null;u.append(e("tr",{},[e("td",{class:"mono"},[g.inst]),e("td",{},[g.slot!==void 0?`${g.node}[i${g.slot}]`:g.node]),e("td",{},[String(g.attempt)]),e("td",{},[e("span",{class:`badge ${Je(g.phase)}`},[g.phase])]),e("td",{class:"mono"},[g.branch??""]),e("td",{...z!==null?{title:g.usage}:{}},[z!==null?z.total:""]),e("td",{},[O])]))}E.replaceChildren(e("h2",{},["\u5B9E\u4F8B\u65F6\u95F4\u7EBF"]),e("table",{},[e("thead",{},[e("tr",{},[e("th",{},["\u5B9E\u4F8B"]),e("th",{},["\u8282\u70B9"]),e("th",{},["attempt"]),e("th",{},["\u76F8\u4F4D"]),e("th",{},["\u5206\u652F"]),e("th",{},["token"]),e("th",{},["\u5931\u8D25\u539F\u56E0"])])]),u]))}function Zn(i){let u=i.decision===null||i.decision===void 0?[e("div",{class:"foldLabel muted"},["\u51B3\u7B56\u8BB0\u5F55"]),e("div",{class:"muted"},["\u672C\u6B21\u76F4\u63A5\u6307\u5B9A\u4E86\u56FE\uFF08\u672A\u7ECF agent \u73B0\u573A\u6784\u56FE\uFF09\uFF0C\u56E0\u6B64\u6CA1\u6709\u6784\u56FE\u51B3\u7B56\u8BB0\u5F55\u3002"])]:[e("div",{class:"foldLabel muted"},["\u51B3\u7B56\u8BB0\u5F55\uFF08agent \u73B0\u573A\u6784\u56FE\u7684\u4EA7\u7269\uFF0C\u767B\u8BB0\u6811\u56DE\u8BFB\uFF09"]),e("pre",{},[JSON.stringify(i.decision,null,2)])],g=i.gates.length===0?[e("div",{class:"foldLabel muted"},["\u4EBA\u5DE5\u95E8\u7981"]),e("div",{class:"muted"},["\u65E0\u95E8\u7981\u89E6\u53D1"])]:[e("div",{class:"foldLabel muted"},["\u4EBA\u5DE5\u95E8\u7981\uFF08\u5DF2\u89E6\u53D1\u7684\u4E00\u6B21\u6027\u95E8\u7981\uFF09"]),...i.gates.map(z=>e("div",{class:"kv"},[`${z.from} \u2192 ${z.to}\uFF08on ${z.on}\uFF09`]))],O=i.routes.length===0?[e("div",{class:"foldLabel muted"},["\u8DEF\u7531"]),e("div",{class:"muted"},["\u65E0\u8DEF\u7531\u89E6\u53D1"])]:[e("div",{class:"foldLabel muted"},["\u8DEF\u7531"]),...i.routes.map(z=>e("div",{class:"kv"},[`${z.from} \u2192 ${z.to}\uFF08on ${z.on}\uFF09`,z.with.length>0?e("span",{class:"muted"},[` with: ${z.with.join(", ")}`]):null]))];T.replaceChildren(...u,...g,...O)}async function Qn(){if(v)try{let i=await j.artifacts(n,r);if(!v)return;W=i,qe(),A!==null&&m!==null&&ge(m,H)}catch{}}let Ee=null,we=null;function er(i){let u=X===i&&we!==null;X=i,!u&&!Ve(i)&&(we=null),qe(),Ee!==null&&Ee.scrollIntoView({behavior:"smooth",block:"start"}),!u&&!Ve(i)&&nr(i)}function Yt(i,u,g){let O=e("button",{},["\u5173\u95ED"]);O.addEventListener("click",()=>{X=null,we=null,qe()}),i.replaceChildren(e("div",{class:"kv",style:"margin:0.5rem 0"},[e("span",{class:"mono"},[u]),O]),e("pre",{},[g]))}function tr(i,u){let g=e("button",{},["\u5173\u95ED"]);g.addEventListener("click",()=>{X=null,we=null,qe()}),i.replaceChildren(e("div",{class:"kv",style:"margin:0.5rem 0"},[e("span",{class:"mono"},[u]),g]),e("img",{class:"artImg",src:at(n,r,u),alt:u}))}function qe(){if(Ee=null,W===null){L.replaceChildren(e("h2",{},["\u5236\u54C1"]),e("div",{class:"muted"},["\u2026"]));return}let i=new Map;for(let g of W.items){if(g.path.startsWith(".meta/"))continue;let O=g.path.split("/")[0],z=i.get(O);z===void 0&&(z=[],i.set(O,z)),z.push(g)}let u=e("div",{class:"art-tree"});i.size===0&&u.append(e("div",{class:"empty"},["\u65E0\u5236\u54C1\u767B\u8BB0"]));for(let[g,O]of i){let z=W.metas[g];if(u.append(e("div",{class:"art-inst"},[g,z?.preset!==void 0?` \xB7 ${z.preset}`:""])),z?.inputs!==void 0){let Q=Object.entries(z.inputs).map(([N,oe])=>`${N} \u2190 ${oe}`).join("\uFF0C");Q.length>0&&u.append(e("div",{class:"muted"},[`\u8F93\u5165\uFF1A${Q}`]))}for(let Q of O){let N=e("div",{class:`art-item mono${X===Q.path?" open":""}`},[Q.path]);N.addEventListener("click",()=>{if(X===Q.path&&(Ve(Q.path)||we!==null)){X=null,we=null,qe();return}er(Q.path)}),u.append(N)}if(O.some(Q=>Q.path===X)){let Q=e("div",{class:"artView"});Ve(X)?tr(Q,X):we!==null?Yt(Q,X,we):Q.append(e("div",{class:"muted",style:"margin:0.5rem 0"},[`\u8BFB\u53D6 ${X}\u2026`])),u.append(Q),Ee=Q}}L.replaceChildren(e("h2",{},["\u5236\u54C1"]),e("div",{class:"muted mono"},[W.ref]),u)}async function nr(i){try{let u=await j.artifactText(n,r,i);if(u.length>512*1024&&(u=`${u.slice(0,512*1024)}

\u2026\uFF08\u8D85\u8FC7 512KB\uFF0C\u622A\u65AD\u5C55\u793A\uFF09`),!v||X!==i)return;we=u,Ee!==null&&Yt(Ee,i,u)}catch(u){v&&X===i&&Ee!==null&&Ee.replaceChildren(se(u.message))}}async function st(){if(!(U||!v)){U=!0;try{let[i,u,g]=await Promise.all([j.detail(n,r),j.graph(n,r).catch(()=>null),j.graphs().catch(()=>null)]);if(!v)return;s.replaceChildren(),m=i,H=u,k=g,Kn(i),he(i),Ce(i,u),Kt(i),Wn(i),Ke(i,u),ge(i,u),Xn(i),Zn(i),Vn(i),i.terminal!==null&&(Ft.close(),clearInterval(_t)),Qn()}catch(i){v&&s.replaceChildren(se(i.message))}finally{U=!1}}}return st(),()=>{v=!1,Ft.close(),clearInterval(_t),window.removeEventListener("keydown",Vt)}}function Bn(t){return t.filter(n=>!(n.kind==="tool"||n.kind==="assistant"&&n.text===""))}function zn(t,n,r,s){let a=e("div",{}),o=e("div",{}),l=e("div",{class:"chat"});t.append(e("div",{class:"contentHead"},[e("h1",{class:"mono"},[s]),e("a",{class:"muted",href:be(n,r)},[`\u2190 run ${r}`])]),e("div",{class:"contentScroll"},[a,o,l]));let d=!0,p;function h(C){l.replaceChildren(...Bn(C).map(Pe))}function b(C){if(!C.available){o.replaceChildren(e("div",{class:"kv"},[e("span",{class:"badge"},["\u4F1A\u8BDD\u4E0D\u53EF\u7528"]),e("span",{class:"muted"},[C.reason])]));return}let M=Bn(C.rows),R=C.rows.length-M.length,E=M.filter(L=>L.kind==="error").length;o.replaceChildren(e("div",{class:"kv"},[e("span",{class:`badge ${C.mode==="live"?"b-amber":""}`},[C.mode==="live"?"\u8FD0\u884C\u4E2D\uFF08\u5B9E\u65F6\uFF09":"\u5DF2\u5F52\u6863"]),e("span",{class:"muted"},[`\u4F1A\u8BDD ${C.header.id} \xB7 \u5F00\u59CB\u4E8E ${ye(C.header.createdAt)} \xB7 ${M.length} \u6761\u6D88\u606F`]),...E>0?[e("span",{class:"badge b-red"},[`\u8282\u70B9\u9519\u8BEF ${E} \u6761`])]:[],...R>0?[e("span",{class:"muted"},[`\u5DE5\u5177\u8C03\u7528\u8FC7\u7A0B\u5DF2\u6536\u655B\uFF08${R} \u6761\u4E0D\u663E\u793A\uFF09`])]:[],...C.header.agentPreset!==void 0?[e("span",{class:"badge"},[C.header.agentPreset])]:[]]))}async function $(){try{let C=await j.session(n,r,s);if(!d)return;if(b(C),!C.available){l.replaceChildren(e("div",{class:"muted"},["\u8BE5\u5B9E\u4F8B\u6CA1\u6709\u53EF\u5448\u73B0\u7684\u4F1A\u8BDD\u5185\u5BB9\u2014\u2014\u539F\u56E0\u89C1\u4E0A\u3002"]));return}h(C.rows),C.mode==="live"&&(p=new EventSource(nn(n,r,s)),p.onmessage=M=>{if(d)try{let R=JSON.parse(M.data);Array.isArray(R.rows)&&h(R.rows)}catch{}})}catch(C){d&&a.replaceChildren(se(C.message))}}return $(),()=>{d=!1,p?.close()}}function Fn(t,n){let r=e("div",{}),s=e("div",{class:"gLibList"}),a=e("div",{class:"gLibPreview"});t.append(e("div",{class:"contentHead"},[e("h1",{},["\u56FE\u5E93"])]),e("div",{class:"contentScroll"},[r,e("div",{class:"muted",style:"margin:4px 0 10px"},["\u53EF\u7528\u7684\u4EA4\u4ED8\u6D41\u7A0B\u56FE\u90FD\u5728\u8FD9\u91CC\uFF1A\u6CE8\u518C\u56FE\uFF08\u56FE\u5DE5\u574A\u5B9A\u7A3F / run \u6C89\u6DC0\uFF09\u4E0E\u5185\u7F6E\u56FE\u3002\u70B9\u4E00\u5F20\u56FE\u9884\u89C8\u7ED3\u6784\uFF0C\u70B9\u56FE\u4E0A\u7684\u8282\u70B9\u770B\u5B83\u80FD\u505A\u4EC0\u4E48\u3001\u4EA7\u51FA\u4EC0\u4E48\u3002\u8981\u7528\u67D0\u5F20\u56FE\u53D1\u8D77 run\uFF0C\u5728\u300C\uFF0B \u53D1\u8D77 run\u300D\u8868\u5355\u7684\u56FE\u4E0B\u62C9\u91CC\u9009\u5B83\u3002",e("details",{style:"margin-top:4px"},[e("summary",{},["\u6570\u636E\u4E0E\u547D\u4EE4\u884C"]),e("div",{class:"muted",style:"margin-top:4px"},["\u6CE8\u518C\u56FE\u5B58\u4E8E <home>/graphs/\uFF08CLI\uFF1Agraphs register \u6CE8\u518C\uFF0Crun \u8BE6\u60C5\u300C\u6C89\u6DC0\u5165\u56FE\u5E93\u300D\uFF09\uFF1B\u6539\u56FE = \u6539\u6570\u636E\u6587\u4EF6\uFF0C\u5220\u9664 = \u5220\u6587\u4EF6\u3002","\u4E0D\u60F3\u518D\u51FA\u73B0\u5728\u5217\u8868\u91CC\u7684\u81EA\u5236\u56FE\u53EF\u5F52\u6863\uFF08\u884C\u4E0A\u300C\u5F52\u6863\u300D\uFF09\u2014\u2014\u4EC5\u9690\u85CF\uFF0C\u6570\u636E\u4FDD\u7559\uFF0C\u300C\u5DF2\u5F52\u6863\u300D\u89C6\u56FE\u53EF\u6062\u590D\uFF1B\u5185\u7F6E\u56FE\u4E0D\u63D0\u4F9B\u5F52\u6863\u3002"])])]),e("div",{class:"gLib"},[s,a])]));let o=n??null,l=!1,d=null,p=null,h=null,b=e("div",{class:"gsvg-wrap"}),$=e("div",{});Ie().then(y=>{d=y,p!==null&&h!==null&&$.replaceChildren(Ne(p,h,d))});function C(){p!==null&&(b.innerHTML=Me(p,new Map,{gates:[],routes:[]},h))}function M(){if(p===null||h===null){$.replaceChildren(e("div",{class:"gNodeHint"},["\u70B9\u56FE\u4E0A\u7684\u8282\u70B9\uFF0C\u770B\u5B83\u80FD\u505A\u4EC0\u4E48\u3001\u4EA7\u51FA\u4EC0\u4E48\u3002"]));return}$.replaceChildren(Ne(p,h,d))}b.addEventListener("click",y=>{let x=y.target.closest("g.gnode")?.getAttribute("data-node")??null;x===null||p===null||(h=h===x?null:x,C(),M())});function R(y,x,T){let D=e("button",{class:"wbProjAct",type:"button",title:x,"aria-label":x},[y]);return D.addEventListener("click",V=>{V.stopPropagation(),T()}),D}async function E(){let y;try{y=await j.graphs()}catch(_){r.replaceChildren(se(_.message));return}let x=Le(),T=y.graphs.filter(_=>x.has(_.id));l&&T.length===0&&(l=!1);let D=l?T:Ze(y.graphs,x),V=[];for(let _ of D){let W=x.has(_.id),X=e("div",{class:`gLibRow${o===_.id?" selected":""}`,role:"link"},[e("span",{class:"mono title"},[_.id]),e("span",{class:`badge${_.source==="registered"?" b-blue":""}`},[_.source==="registered"?"\u6CE8\u518C":"\u5185\u7F6E"]),e("span",{class:"muted"},[`${_.nodes} \u8282\u70B9`]),...W?[R("\u6062\u590D",`\u6062\u590D ${_.id}\uFF08\u91CD\u65B0\u663E\u793A\u5728\u56FE\u5217\u8868\u4E0E\u53D1\u8D77\u8868\u5355\uFF09`,()=>{$t(_.id,!1),E()})]:_.source==="registered"?[R("\u5F52\u6863",`\u5F52\u6863 ${_.id}\uFF08\u4ECE\u56FE\u5217\u8868\u4E0E\u53D1\u8D77\u8868\u5355\u9690\u85CF\uFF0C\u6570\u636E\u4FDD\u7559\uFF0C\u300C\u5DF2\u5F52\u6863\u300D\u53EF\u6062\u590D\uFF09`,()=>{$t(_.id,!0),E()})]:[]]);X.addEventListener("click",()=>{o=_.id;for(let A of V)A.classList.remove("selected");X.classList.add("selected"),L(_.id)}),V.push(X)}let v=[];if(T.length>0){let _=e("button",{class:"wbArchToggle",type:"button","aria-expanded":String(l),title:l?"\u6536\u8D77\u5DF2\u5F52\u6863\u56FE\uFF0C\u56DE\u5230\u56FE\u5217\u8868":"\u67E5\u770B\u5DF2\u5F52\u6863\u56FE\uFF08\u56FE\u6570\u636E\u4FDD\u7559\uFF0C\u53EF\u5728\u6B64\u6062\u590D\uFF09"},[l?"\u2039 \u8FD4\u56DE\u56FE\u5217\u8868":`\u5DF2\u5F52\u6863\uFF08${T.length}\uFF09`]);_.addEventListener("click",()=>{l=!l,E()}),v.push(_)}if(v.push(...V.length>0?V:[e("div",{class:"wbEmpty"},[y.graphs.length===0?"\u6682\u65E0\u56FE\uFF08CLI graphs register \u6CE8\u518C\uFF0C\u6216 run \u8BE6\u60C5\u6C89\u6DC0\u91C7\u7EB3\u56FE\uFF09":"\uFF08\u65E0\u53EF\u89C1\u56FE\u2014\u2014\u5DF2\u5168\u90E8\u5F52\u6863\uFF0C\u4E0A\u65B9\u300C\u5DF2\u5F52\u6863\u300D\u53EF\u6062\u590D\uFF09"])]),s.replaceChildren(...v),o!==null&&D.some(_=>_.id===o)){L(o);return}let U=D[0];U!==void 0?(o=U.id,s.querySelector(".gLibRow")?.classList.add("selected"),L(U.id)):(o=null,p=null,a.replaceChildren())}async function L(y){a.replaceChildren(e("div",{class:"muted"},[`\u8BFB\u53D6 ${y}\u2026`]));try{let x=await j.graphById(y);if(!x.available||x.graph===void 0){a.replaceChildren(se(x.reason??"\u56FE\u6570\u636E\u4E0D\u53EF\u8BFB"));return}let T=x.graph;p=T,h=null;let D=Le().has(x.graphId),V=e("div",{class:"kv"},[e("span",{class:"mono"},[x.graphId]),e("span",{class:`badge${x.source==="registered"?" b-blue":""}`},[x.source==="registered"?"\u6CE8\u518C\u56FE":"\u5185\u7F6E\u56FE"]),e("span",{class:"muted"},[`${Object.keys(T.nodes).length} \u8282\u70B9 \xB7 ${T.edges.length} \u6570\u636E\u8FB9`]),...T.failureRoutes.length>0?[e("span",{class:"muted"},[`${T.failureRoutes.length} \u8DEF\u7531`])]:[],...T.interrupts.length>0?[e("span",{class:"badge b-blue"},["\u542B\u4EBA\u5DE5\u95E8\u7981"])]:[]]);C(),M(),a.replaceChildren(V,...D?[e("div",{class:"kv",style:"margin:6px 0"},[e("span",{class:"muted"},["\u5DF2\u5F52\u6863\u2014\u2014\u5DF2\u4ECE\u53D1\u8D77\u8868\u5355\u7684\u56FE\u4E0B\u62C9\u9690\u85CF\uFF0C\u5728\u300C\u5DF2\u5F52\u6863\u300D\u89C6\u56FE\u6062\u590D\u540E\u53EF\u518D\u9009\u7528"])])]:[],b,$)}catch(x){a.replaceChildren(se(x.message))}}o!==null&&Le().has(o)&&(l=!0),E()}var je,nt;Pt(Tn());function _n(t){if(je?.(),je=void 0,nt===void 0)return;let n=nt.main;n.replaceChildren(),t.view==="dashboard"?je=Nn(n):t.view==="studio"?je=Dt(n):t.view==="studioSession"?je=Dt(n,t.id):t.view==="graphs"?Fn(n,t.id):t.view==="session"?je=zn(n,t.slug,t.runId,t.inst):je=On(n,t.slug,t.runId),nt.sidebar.select(t),nt.sidebar.refresh()}document.head.appendChild(document.createElement("style")).textContent=Zt;var Gt=document.getElementById("app");Gt!==null&&(Gt.replaceChildren(),nt=In(Gt),window.addEventListener("hashchange",()=>_n(bt(location.hash))),_n(bt(location.hash)));
