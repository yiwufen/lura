/** `#/` 欢迎空态：会话式壳层的落地页（无 run 选中）。文案按用户目标组织，不用系统自述。 */
import { el } from './util.ts';

export function renderWelcome(main: HTMLElement): void {
  main.replaceChildren(
    el('div', { class: 'contentScroll' }, [
      el('div', { class: 'welcome' }, [
        el('div', { class: 'glyph' }, ['◈']),
        el('h1', {}, ['dsh-orchestra']),
        el('p', {}, ['把一个交付任务交给一张 AI 图执行：过程、产物、失败原因，全程在这里可见。']),
        el('p', {}, ['从左侧选一个 run，看它跑到了哪一步；点「发起 run」交付新任务（默认演示模式，不耗 token）。']),
        el('p', {}, ['想先做一张图？去「图工坊」，和 agent 聊着改，满意后定稿入图库。']),
        el('p', { class: 'muted' }, [
          'init / presets install / fetch / gc 仍是命令行动作——终端运行 ',
          el('code', {}, ['dsh-orchestra --help']),
          ' 查看。',
        ]),
      ]),
    ]),
  );
}
