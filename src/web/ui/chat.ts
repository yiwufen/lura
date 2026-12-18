/**
 * 聊天行渲染（M22 提取自 view-session.ts）：四类行（user/assistant/tool/error）的
 * DOM 构造共用件——节点会话视图与图工坊聊天列同源呈现。样式 = 全局 .msg.* 类。
 */
import { el } from './util.ts';
import { toolDiagnostic } from './failure.ts';
import { renderMarkdown } from './markdown.ts';
import type { ChatRow } from '../dshsessions.ts';

export function chatRowNode(r: ChatRow): HTMLElement {
  if (r.kind === 'user') {
    const d = el('div', { class: 'msg user' });
    d.textContent = r.text;
    return d;
  }
  if (r.kind === 'assistant') {
    const wrap = el('div', { class: 'msg assistant' });
    if (r.reasoning !== undefined) {
      const body = el('div', { class: 'rbody' });
      body.textContent = r.reasoning;
      wrap.append(el('details', { class: 'reasoning' }, [el('summary', {}, ['思考过程']), body]));
    }
    const body = el('div', { class: 'mbody' });
    body.innerHTML = renderMarkdown(r.text);
    wrap.append(body);
    if (r.usage !== undefined) {
      const u = Object.entries(r.usage)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ');
      wrap.append(el('div', { class: 'usage muted' }, [u]));
    }
    return wrap;
  }
  if (r.kind === 'error') {
    // 节点自报错误（模型不可达/鉴权失败等死因原文）：不是对话气泡而是死因事实行——徽标 + 原文常显
    return el('div', { class: 'msg err' }, [
      el('span', { class: 'ebadge' }, ['节点错误']),
      ...(r.code !== undefined ? [el('span', { class: 'ecode mono' }, [r.code])] : []),
      el('span', { class: 'etext' }, [r.text]),
    ]);
  }
  const diagnostic = r.isError && toolDiagnostic(r);
  return el('div', { class: `msg tool${r.isError === true ? ' terr' : ''}` }, [
    el('span', { class: 'tname mono' }, [r.name]),
    ...(!r.isError ? [el('span', { class: 'targs mono' }, [r.argsPreview])] : []),
    el('span', { class: 'tstate' }, [r.isError ? '失败' : r.hasResult ? '完成' : '无结果']),
    ...(diagnostic ? [el('details', {}, [el('summary', {}, ['诊断']), diagnostic])] : []),
  ]);
}
