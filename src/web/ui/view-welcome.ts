/** `#/` 欢迎空态：会话式壳层的落地页（无 run 选中）。 */
import { el } from './util.ts';

export function renderWelcome(main: HTMLElement): void {
  main.replaceChildren(
    el('div', { class: 'contentScroll' }, [
      el('div', { class: 'welcome' }, [
        el('div', { class: 'glyph' }, ['◈']),
        el('h1', {}, ['dsh-orchestra']),
        el('p', {}, ['每个会话是一张图的运行时：从左侧选择项目与 run，图上监督执行。']),
        el('p', {}, ['新的交付从「发起 run」开始；图的制作与调整将在图工坊（M22）以聊天方式进行。']),
        el('p', { class: 'muted' }, ['CLI 面（init / presets install / fetch / gc）不在 web——见 usage.md。']),
      ]),
    ]),
  );
}
