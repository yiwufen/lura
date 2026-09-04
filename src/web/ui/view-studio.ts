/**
 * `#/studio` 图工坊占位（M20 T20.3）：聊天构图（M22，ADR-011 决策 5 / D-12 执行路径 A = dsh 轻路径）
 * 落地前的诚实占位——不留假交互。
 */
import { el } from './util.ts';

export function renderStudio(main: HTMLElement): void {
  main.replaceChildren(
    el('div', { class: 'contentScroll' }, [
      el('div', { class: 'contentHead' }, [el('h1', {}, ['图工坊'])]),
      el('div', { class: 'studio-note' }, [
        el('p', {}, ['这里将是「流程图创建」的特殊工作区：与 agent 聊天制作和调整图，每轮产出图制品 + 决策记录并实时呈现、过静态验证，定稿命名入图注册处。']),
        el('p', { class: 'muted' }, ['机制随 M22 落地（roadmap §3.10）：构图会话执行路径已定稿 = 直接调 dsh 轻路径（design §16-10 / D-12）。']),
        el('p', { class: 'muted' }, ['当前自建图走数据文件：usage.md「自建图」样例（mini-flow@1.0.0）+ `run --graph <文件>`。']),
      ]),
    ]),
  );
}
