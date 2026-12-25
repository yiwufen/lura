/** 附件的共享呈现与安全预览。HTML/XML/SVG 永不作为文档内嵌执行。 */
import { iconElement } from './icon.ts';
import { el } from './util.ts';

export function formatAttachmentBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KiB`;
  return `${(size / 1024 / 1024).toFixed(size < 10 * 1024 * 1024 ? 1 : 0)} MiB`;
}

export function attachmentTypeLabel(mediaType: string): string {
  if (mediaType === 'application/pdf') return 'PDF';
  if (mediaType.startsWith('text/')) return mediaType === 'text/plain' ? 'TXT' : mediaType.slice(5).toUpperCase();
  if (mediaType === 'application/json') return 'JSON';
  if (mediaType.includes('zip')) return 'ZIP';
  if (mediaType.includes('word')) return 'DOC';
  if (mediaType.includes('excel') || mediaType.includes('spreadsheet')) return 'XLS';
  if (mediaType.includes('powerpoint') || mediaType.includes('presentation')) return 'PPT';
  return mediaType.split('/')[1]?.slice(0, 6).toUpperCase() || 'FILE';
}

export function textualAttachment(mediaType: string): boolean {
  const type = mediaType.split(';')[0]!.trim().toLowerCase();
  return type === 'application/json' || (type.startsWith('text/') && !['text/html', 'text/xml', 'text/svg'].includes(type));
}

export async function localTextPreview(file: Blob): Promise<string> {
  if (!textualAttachment(file.type)) throw new Error('该类型不提供文本预览，请下载原文件。');
  if (file.size > 64 * 1024) throw new Error('文件超过 64 KiB，文本预览已停用，请下载查看。');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await file.slice(0, 64 * 1024).arrayBuffer()).replaceAll('\0', '');
  } catch {
    throw new Error('文件不是有效 UTF-8 文本，请下载原文件。');
  }
}

export function openAttachmentPreview(opts: {
  name: string;
  mediaType: string;
  size: number;
  note?: string;
  imageUrl?: string | null;
  downloadUrl?: string | null;
  text?: () => Promise<string>;
}): () => void {
  const dialog = el('dialog', { class: 'attachmentPreview', 'aria-label': `预览 ${opts.name}` }) as HTMLDialogElement;
  const close = el('button', { type: 'button', class: 'attachmentPreviewClose', 'aria-label': '关闭预览' }, [iconElement('x')]);
  close.addEventListener('click', () => dialog.close());
  const body = el('div', { class: 'attachmentPreviewBody' }, ['正在读取预览…']);
  const actions = el('div', { class: 'attachmentPreviewActions' });
  if (opts.downloadUrl) actions.append(el('a', { href: opts.downloadUrl, download: opts.name, class: 'button' }, ['下载原文件']));
  dialog.append(
    el('div', { class: 'attachmentPreviewHead' }, [
      el('div', {}, [el('strong', {}, [opts.name]), el('div', { class: 'muted' }, [`${formatAttachmentBytes(opts.size)} · ${opts.mediaType}`])]), close,
    ]), body, actions,
  );
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  void (async () => {
    try {
      if (opts.imageUrl) {
        const img = el('img', { src: opts.imageUrl, alt: opts.name }) as HTMLImageElement;
        img.addEventListener('error', () => body.replaceChildren('图片无法预览，请下载原文件。'), { once: true });
        body.replaceChildren(img);
      } else if (opts.text) {
        const pre = el('pre', { class: 'attachmentTextPreview' });
        pre.textContent = await opts.text();
        body.replaceChildren(pre);
      } else {
        body.replaceChildren(el('div', { class: 'attachmentNoPreview' }, [iconElement('file', 'attachmentFilePreview'), '此类型不提供内嵌预览，可下载原文件。']));
      }
      if (opts.note) body.append(el('div', { class: 'attachmentPreviewNote' }, [`说明：${opts.note}`]));
    } catch (error) {
      body.replaceChildren(el('div', { class: 'error' }, [(error as Error).message]));
    }
  })();
  return () => { if (dialog.open) dialog.close(); };
}
