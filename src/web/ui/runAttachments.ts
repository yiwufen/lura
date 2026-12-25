/** run 输入快照的只读附件区；与编辑器共享预览，不写草稿。 */
import { api, type RunDetail } from './api.ts';
import { attachmentTypeLabel, formatAttachmentBytes, openAttachmentPreview, textualAttachment } from './attachmentView.ts';
import { iconElement } from './icon.ts';
import { el } from './util.ts';
import { isNativeImage } from '../../task-input/contract.ts';

export function renderRunAttachments(input: RunDetail['input'], slug: string, runId: string): HTMLElement | null {
  if (input === null || input === undefined) return null;
  const section = el('section', { class: 'runAttachments', 'aria-label': '原始输入附件' });
  if ('error' in input) {
    section.append(el('div', { class: 'error' }, [input.error]));
    return section;
  }
  if (input.files.length === 0) return null;
  section.append(el('div', { class: 'runAttachmentsHead' }, [
    el('h3', {}, ['输入附件']),
    el('span', { class: 'muted', title: input.commit }, [`${input.files.length} 个文件 · 按发起顺序`]),
  ]));
  const list = el('div', { class: 'attachmentList isStored' });
  for (const [index, file] of input.files.entries()) {
    const imageUrl = isNativeImage(file.mediaType) ? api.inputFileUrl(slug, runId, index) : null;
    const download = api.inputFileUrl(slug, runId, index, true);
    const visual = imageUrl !== null
      ? el('img', { src: imageUrl, alt: '', loading: 'lazy' })
      : el('span', { class: 'attachmentType' }, [attachmentTypeLabel(file.mediaType)]);
    const preview = el('button', { type: 'button', class: 'attachmentAction', title: '预览', 'aria-label': `预览 ${file.name}` }, [iconElement('eye', 'icon-sm')]);
    preview.addEventListener('click', () => openAttachmentPreview({
      name: file.name, mediaType: file.mediaType, size: file.size,
      ...(file.note !== undefined ? { note: file.note } : {}), imageUrl, downloadUrl: download,
      ...(imageUrl === null && textualAttachment(file.mediaType) ? { text: () => api.inputText(slug, runId, index) } : {}),
    }));
    list.append(el('div', { class: 'attachmentCard isStored' }, [
      el('span', { class: 'attachmentOrder', 'aria-label': `第 ${index + 1} 个` }, [String(index + 1).padStart(2, '0')]),
      visual,
      el('div', { class: 'attachmentContent' }, [
        el('strong', { class: 'attachmentStoredName', title: file.name }, [file.name]),
        el('div', { class: 'attachmentMeta' }, [el('span', {}, [formatAttachmentBytes(file.size)]), el('span', {}, [file.mediaType])]),
        ...(file.note !== undefined ? [el('div', { class: 'attachmentStoredNote' }, [file.note])] : []),
      ]),
      el('div', { class: 'attachmentControls' }, [
        preview,
        el('a', { class: 'attachmentAction', href: download, title: '下载原文件', 'aria-label': `下载 ${file.name}` }, [iconElement('download', 'icon-sm')]),
      ]),
    ]));
  }
  section.append(list);
  return section;
}
