/**
 * 样式经 TS 注入 <style>（roadmap T19.3 约定：零额外 loader，index.html 保持纯骨架）。
 * 状态色对齐 CLI status 语义：绿=delivered/succeeded、红=failed、黄=running、蓝=ready/门禁⏸、灰=cancelled。
 */
export const CSS = `
:root {
  --green: #1a7f37; --red: #cf222e; --amber: #9a6700; --blue: #0969da;
  --gray: #57606a; --border: #d0d7de; --bg: #f6f8fa;
}
* { box-sizing: border-box; }
body {
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  font-size: 14px; color: #1f2328; background: #fff; margin: 0;
}
main { max-width: 960px; margin: 0 auto; padding: 1rem 1.25rem 3rem; }
h1 { font-size: 1.2rem; margin: 0; }
h2 { font-size: 1rem; margin: 1.5rem 0 0.5rem; border-bottom: 1px solid var(--border); padding-bottom: 0.35rem; }
a { color: var(--blue); text-decoration: none; }
a:hover { text-decoration: underline; }
code { background: var(--bg); border: 1px solid var(--border); border-radius: 4px; padding: 0 4px; }
pre {
  background: var(--bg); border: 1px solid var(--border); border-radius: 6px;
  padding: 0.75rem; overflow: auto; max-height: 60vh; font-size: 12.5px; white-space: pre-wrap; word-break: break-all;
}
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 0.35rem 0.5rem; border-bottom: 1px solid var(--border); vertical-align: top; }
th { font-weight: 600; background: var(--bg); }
tbody tr:hover { background: #fafbfc; }
tr.rowlink { cursor: pointer; }
.muted { color: var(--gray); font-size: 12.5px; }
.mono { font-family: ui-monospace, 'Cascadia Code', Consolas, monospace; font-size: 12.5px; }

header.page { display: flex; align-items: baseline; gap: 0.75rem; margin: 0.5rem 0 1.25rem; flex-wrap: wrap; }
.crumb { display: flex; gap: 0.4rem; align-items: baseline; margin: 0.5rem 0 1rem; font-size: 13px; }

.badge {
  display: inline-block; border-radius: 10px; padding: 0 8px; font-size: 12px;
  border: 1px solid var(--border); background: var(--bg); color: var(--gray); white-space: nowrap;
}
.badge.b-green { color: var(--green); border-color: color-mix(in srgb, var(--green) 40%, white); background: color-mix(in srgb, var(--green) 8%, white); }
.badge.b-red { color: var(--red); border-color: color-mix(in srgb, var(--red) 40%, white); background: color-mix(in srgb, var(--red) 8%, white); }
.badge.b-amber { color: var(--amber); border-color: color-mix(in srgb, var(--amber) 40%, white); background: color-mix(in srgb, var(--amber) 10%, white); }
.badge.b-blue { color: var(--blue); border-color: color-mix(in srgb, var(--blue) 40%, white); background: color-mix(in srgb, var(--blue) 8%, white); }

.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 0.75rem; }
.card {
  display: block; border: 1px solid var(--border); border-radius: 8px; padding: 0.75rem 1rem; color: inherit;
}
.card:hover { border-color: var(--blue); text-decoration: none; }
.card-title { font-weight: 600; font-family: ui-monospace, Consolas, monospace; }
.empty { color: var(--gray); border: 1px dashed var(--border); border-radius: 8px; padding: 1.5rem; text-align: center; }

.error { border: 1px solid color-mix(in srgb, var(--red) 40%, white); background: color-mix(in srgb, var(--red) 6%, white);
  color: var(--red); border-radius: 6px; padding: 0.5rem 0.75rem; margin: 0.5rem 0; }

form.run-form { border: 1px solid var(--border); border-radius: 8px; padding: 0.85rem 1rem; display: grid; gap: 0.6rem; }
form.run-form textarea {
  width: 100%; min-height: 3.2em; resize: vertical; font: inherit; border: 1px solid var(--border); border-radius: 6px; padding: 0.45rem;
}
form.run-form select, form.run-form input {
  font: inherit; border: 1px solid var(--border); border-radius: 6px; padding: 0.3rem 0.4rem; background: #fff;
}
.form-row { display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
.form-check { display: flex; gap: 0.4rem; align-items: center; }
details.adv summary { cursor: pointer; color: var(--gray); user-select: none; }
details.adv div { display: flex; gap: 1rem; flex-wrap: wrap; padding-top: 0.5rem; }
details.adv label { display: grid; gap: 0.2rem; font-size: 12.5px; color: var(--gray); }

button {
  font: inherit; border: 1px solid var(--border); border-radius: 6px; background: #f6f8fa;
  padding: 0.35rem 0.9rem; cursor: pointer;
}
button:hover { background: #eef1f4; }
button.primary { background: #1f883d; border-color: #1f883d; color: #fff; }
button.primary:hover { background: #1a7f37; }
button.danger { color: var(--red); border-color: color-mix(in srgb, var(--red) 40%, white); background: #fff; }
button.danger:hover { background: color-mix(in srgb, var(--red) 6%, white); }
button:disabled { opacity: 0.55; cursor: default; }

.kv { display: flex; gap: 0.4rem; flex-wrap: wrap; align-items: center; }
.meta-block { border: 1px solid var(--border); border-radius: 8px; padding: 0.6rem 0.9rem; margin: 0.5rem 0; }
.task-quote { border-left: 3px solid var(--border); padding: 0.25rem 0.75rem; color: #3b424b; margin: 0.5rem 0; white-space: pre-wrap; }

.art-tree { display: grid; gap: 0.15rem; }
.art-item { cursor: pointer; padding: 0.1rem 0.35rem; border-radius: 4px; width: fit-content; }
.art-item:hover { background: var(--bg); }
.art-item.open { background: color-mix(in srgb, var(--blue) 10%, white); }
.art-inst { font-weight: 600; margin-top: 0.5rem; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; }

/* T19.4 图区：容器横向滚动兜底；SVG 宽超容器按宽等比缩到可见（viewBox 同比例）；
   文本白描边光晕防边线穿过文字（paint-order） */
#graph-view { overflow-x: auto; }
#graph-view .gsvg { max-width: 100%; height: auto; }
#graph-view text { paint-order: stroke; stroke: #fff; stroke-width: 3px; stroke-linejoin: round; }
.glegend { margin: 0.15rem 0 0.4rem; }
.lgspan { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; color: #3b424b; }
.lg { display: inline-block; width: 10px; height: 10px; border-radius: 3px; border: 1.5px solid var(--gray); }
.lg-ok { border-color: var(--green); background: color-mix(in srgb, var(--green) 15%, white); }
.lg-run { border-color: var(--amber); background: color-mix(in srgb, var(--amber) 15%, white); }
.lg-ready { border-color: var(--blue); background: color-mix(in srgb, var(--blue) 12%, white); }
.lg-fail { border-color: var(--red); background: color-mix(in srgb, var(--red) 12%, white); }
.gsvg-wrap { width: fit-content; min-width: 100%; }
#graph-view .gnode rect { fill: #fff; stroke: var(--border); stroke-width: 1.2; }
#graph-view .gnode.gn-ok rect { stroke: var(--green); stroke-width: 1.8; }
#graph-view .gnode.gn-ok .gname { fill: var(--green); }
#graph-view .gnode.gn-run rect { stroke: var(--amber); stroke-width: 1.8; }
#graph-view .gnode.gn-run .gname { fill: var(--amber); }
#graph-view .gnode.gn-ready rect { stroke: var(--blue); stroke-width: 1.8; }
#graph-view .gnode.gn-ready .gname { fill: var(--blue); }
#graph-view .gnode.gn-fail rect { stroke: var(--red); stroke-width: 1.8; }
#graph-view .gnode.gn-fail .gname { fill: var(--red); }
#graph-view .gname { font: 600 12.5px ui-monospace, Consolas, monospace; fill: #1f2328; }
#graph-view .gpreset { font: 10px system-ui, sans-serif; fill: var(--gray); }
#graph-view .goverlay { font: 10px ui-monospace, Consolas, monospace; fill: #3b424b; }
#graph-view .gedge { stroke: var(--gray); stroke-width: 1.1; fill: none; marker-end: url(#arr); }
#graph-view .gwhen { font: 10px ui-monospace, Consolas, monospace; fill: var(--blue); }
#graph-view .ggate { font: 10px system-ui, sans-serif; fill: var(--gray); }
#graph-view .ggate-on { font: 600 10px system-ui, sans-serif; fill: var(--blue); }
#graph-view .groute { stroke: var(--gray); stroke-width: 1.1; stroke-dasharray: 5 4; fill: none; marker-end: url(#arr); }
#graph-view .groute-on { stroke: var(--red); stroke-width: 1.6; fill: none; marker-end: url(#arrR); }
#graph-view .groute-label { font: 10px ui-monospace, Consolas, monospace; fill: var(--gray); }
#graph-view .groute-label-on { font: 600 10px ui-monospace, Consolas, monospace; fill: var(--red); }
`;
