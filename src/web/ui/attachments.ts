/** 有序附件编辑器：上传草稿与重新发起复用共用卡片，不把 Git 对象地址或服务器路径暴露给浏览器状态。 */
import { api, type PostAttachment } from './api.ts';
import { attachmentRejectionNotice, planAttachmentAdditions, type DraftAttachment, type DraftReuseAttachment, type DraftUploadAttachment } from './launchDraft.ts';
import { deleteAttachmentBytes, getAttachmentBytes, putAttachmentBytes, attachmentBytesPersistent } from './attachmentBytes.ts';
import { iconElement } from './icon.ts';
import { el } from './util.ts';
import { attachmentTypeLabel, formatAttachmentBytes, localTextPreview, openAttachmentPreview, textualAttachment } from './attachmentView.ts';
import {
  isNativeImage, MAX_ATTACHMENTS, MAX_INPUT_BYTES,
  MAX_ATTACHMENT_NOTE_CHARS, MAX_ATTACHMENT_NAME_CHARS, sanitizeAttachmentName,
} from '../../task-input/contract.ts';

export interface AttachmentEditorOptions {
  initial?: DraftAttachment[];
  project: () => string;
  onChange: () => void;
}

export function buildAttachments(opts: AttachmentEditorOptions) {
  let items = [...opts.initial ?? []];
  let busy = false;
  let phase: 'idle' | 'uploading' | 'uploaded' = 'idle';
  let problem = '';
  let addProblem = '';
  let storageProblem = '';
  let disposed = false;
  const missing = new Set<string>();
  const localUrls = new Map<string, string>();
  const localUrlReads = new Map<string, Promise<string | null>>();
  const pendingWrites = new Set<Promise<unknown>>();
  const list = el('div', { class: 'attachmentList' });
  const notice = el('div', { class: 'attachmentNotice', role: 'status' });
  const summary = el('span', { class: 'attachmentSummary' });
  const progressBar = el('progress', { class: 'attachmentProgress', max: '100', value: '0', 'aria-label': '附件上传进度' }) as HTMLProgressElement;
  const progressLabel = el('span', { class: 'attachmentProgressLabel' });
  const progress = el('div', { class: 'attachmentUploadProgress', hidden: true }, [progressBar, progressLabel]);
  const fileInput = el('input', { type: 'file', multiple: true, hidden: true, 'aria-hidden': 'true', tabindex: '-1' }) as HTMLInputElement;
  const addButton = el('button', { type: 'button', class: 'attachmentAdd', title: '添加图片、文档或其他文件', 'aria-label': '添加附件' }, [iconElement('plus')]) as HTMLButtonElement;
  const node = el('div', { class: 'attachments' }, [list, progress, notice, fileInput]);
  let closePreview: (() => void) | null = null;

  const total = (): number => items.reduce((sum, item) => sum + item.size, 0);
  const hasImages = (): boolean => items.some(item => isNativeImage(item.mediaType));
  const uploads = (): DraftUploadAttachment[] => items.filter((item): item is DraftUploadAttachment => item.kind === 'upload');

  function changed(): void {
    problem = missing.size > 0 ? '有附件的本地字节已丢失，请删除并重新添加后再发起。' : '';
    render();
    opts.onChange();
  }

  addButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = '';
    void addFiles(files);
  });

  async function addFiles(files: File[]): Promise<void> {
    if (busy || files.length === 0) return;
    const plan = planAttachmentAdditions(items, files);
    addProblem = attachmentRejectionNotice(plan.flatMap(entry => entry.rejection === undefined ? [] : [entry.rejection]));
    const additions: Array<{ item: DraftUploadAttachment; file: File }> = [];
    for (const [index, entry] of plan.entries()) {
      if (entry.addition === undefined) continue;
      additions.push({ file: files[index]!, item: { kind: 'upload', id: newAttachmentId(), ...entry.addition } });
    }
    if (additions.length === 0) { render(); return; }
    items.push(...additions.map(entry => entry.item));
    for (const { item, file } of additions) {
      const write = putAttachmentBytes(item.id, file).then(persisted => {
        if (!persisted) storageProblem = '浏览器无法持久保存附件字节，当前页面仍可提交，但刷新后需要重新添加。';
        if (!disposed) renderNotice();
      }).finally(() => pendingWrites.delete(write));
      pendingWrites.add(write);
      localUrls.set(item.id, URL.createObjectURL(file));
    }
    if (!attachmentBytesPersistent()) storageProblem = '当前浏览器不支持附件持久草稿，关闭或刷新页面前请确认任务已创建。';
    changed();
    await Promise.allSettled(pendingWrites);
  }

  function removeItem(id: string): void {
    const item = items.find(value => value.id === id);
    items = items.filter(value => value.id !== id);
    const url = localUrls.get(id);
    if (url !== undefined) URL.revokeObjectURL(url);
    localUrls.delete(id);
    missing.delete(id);
    if (item?.kind === 'upload') {
      void Promise.allSettled([...pendingWrites]).then(() => deleteAttachmentBytes([id]));
    }
    changed();
  }

  function moveItem(id: string, direction: -1 | 1): void {
    const index = items.findIndex(item => item.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= items.length) return;
    const [item] = items.splice(index, 1);
    items.splice(target, 0, item!);
    changed();
  }

  function iconButton(label: string, name: 'eye' | 'download' | 'trash' | 'arrow-up' | 'arrow-down', action: () => void): HTMLButtonElement {
    const button = el('button', { type: 'button', class: 'attachmentAction', title: label, 'aria-label': label }, [iconElement(name, 'icon-sm')]) as HTMLButtonElement;
    button.addEventListener('click', action);
    return button;
  }

  function previewUrl(item: DraftAttachment): string | null {
    if (!isNativeImage(item.mediaType)) return null;
    return item.kind === 'upload' ? localUrls.get(item.id) ?? null : api.inputFileUrl(opts.project(), item.run, item.index);
  }

  async function ensureLocalUrl(item: DraftAttachment): Promise<string | null> {
    if (item.kind !== 'upload') return null;
    const existing = localUrls.get(item.id);
    if (existing !== undefined) return existing;
    const pending = localUrlReads.get(item.id);
    if (pending !== undefined) return pending;
    const read = (async (): Promise<string | null> => {
      const file = await getAttachmentBytes(item.id);
      if (disposed || !items.some(current => current.id === item.id)) return null;
      if (file === null) {
        missing.add(item.id);
        problem = '有附件的本地字节已丢失，请删除并重新添加后再发起。';
        render();
        opts.onChange();
        return null;
      }
      missing.delete(item.id);
      const url = URL.createObjectURL(file);
      localUrls.set(item.id, url);
      render();
      return url;
    })().finally(() => localUrlReads.delete(item.id));
    localUrlReads.set(item.id, read);
    return read;
  }

  async function downloadItem(item: DraftAttachment): Promise<void> {
    const url = item.kind === 'reuse' ? api.inputFileUrl(opts.project(), item.run, item.index, true) : await ensureLocalUrl(item);
    if (url === null) return;
    const link = el('a', { href: url, download: item.name });
    link.click();
  }

  async function showPreview(item: DraftAttachment): Promise<void> {
    closePreview?.();
    closePreview = null;
    const local = item.kind === 'upload' ? await ensureLocalUrl(item) : null;
    if (disposed || (item.kind === 'upload' && local === null)) return;
    const image = isNativeImage(item.mediaType)
      ? item.kind === 'reuse' ? api.inputFileUrl(opts.project(), item.run, item.index) : local
      : null;
    closePreview = openAttachmentPreview({
      name: item.name, mediaType: item.mediaType, size: item.size,
      ...(item.note !== undefined ? { note: item.note } : {}),
      imageUrl: image,
      downloadUrl: item.kind === 'reuse' ? api.inputFileUrl(opts.project(), item.run, item.index, true) : local,
      ...(image === null && textualAttachment(item.mediaType) ? { text: async () => {
        if (item.kind === 'reuse') return api.inputText(opts.project(), item.run, item.index);
        const file = await getAttachmentBytes(item.id);
        if (file === null) throw new Error('附件字节已丢失，请删除后重新添加。');
        return localTextPreview(file);
      } } : {}),
    });
  }

  function renderNotice(): void {
    notice.hidden = problem === '' && addProblem === '' && storageProblem === '';
    notice.replaceChildren();
    if (problem) notice.append(el('span', { class: 'error' }, [problem]));
    if (addProblem) notice.append(el('span', { class: 'error' }, [addProblem]));
    if (storageProblem) notice.append(el('span', { class: 'attachmentStorageWarning' }, [storageProblem]));
  }

  function render(): void {
    const count = items.length;
    summary.textContent = count === 0
      ? '图片、文档、代码或数据文件'
      : `${count} / ${MAX_ATTACHMENTS} 个 · ${formatAttachmentBytes(total())} / ${MAX_INPUT_BYTES / 1024 / 1024} MiB`;
    addButton.disabled = busy || count >= MAX_ATTACHMENTS;
    list.hidden = count === 0;
    renderNotice();
    list.replaceChildren(...items.map((item, index) => {
      const image = previewUrl(item);
      const visual = image !== null
        ? el('img', { src: image, alt: '', loading: 'lazy' })
        : el('span', { class: 'attachmentType' }, [attachmentTypeLabel(item.mediaType)]);
      const name = el('input', { class: 'attachmentName', value: item.name, 'aria-label': `附件 ${index + 1} 名称`, maxlength: String(MAX_ATTACHMENT_NAME_CHARS), disabled: busy }) as HTMLInputElement;
      name.addEventListener('input', () => {
        item.name = sanitizeAttachmentName(name.value) || item.name;
        // 说明框的无障碍名跟着当前名称走（卡片不重建，否则会打断输入焦点）
        note.setAttribute('aria-label', `${item.name} 的说明`);
        opts.onChange();
      });
      name.addEventListener('blur', () => { name.value = item.name; });
      const note = el('input', { class: 'attachmentNote', value: item.note ?? '', placeholder: '添加说明，例如“以这张图为准”', 'aria-label': `${item.name} 的说明`, maxlength: String(MAX_ATTACHMENT_NOTE_CHARS), disabled: busy }) as HTMLInputElement;
      note.addEventListener('input', () => {
        const value = note.value.trim();
        if (value === '') delete item.note; else item.note = value;
        opts.onChange();
      });
      const meta = el('div', { class: 'attachmentMeta' }, [el('span', {}, [formatAttachmentBytes(item.size)]), el('span', {}, [item.mediaType])]);
      const controls = el('div', { class: 'attachmentControls' }, [
        iconButton('预览', 'eye', () => void showPreview(item)),
        iconButton('下载原文件', 'download', () => void downloadItem(item)),
        ...(index > 0 ? [iconButton('向前移动', 'arrow-up', () => moveItem(item.id, -1))] : []),
        ...(index + 1 < items.length ? [iconButton('向后移动', 'arrow-down', () => moveItem(item.id, 1))] : []),
        iconButton('删除附件', 'trash', () => removeItem(item.id)),
      ]);
      const state = item.kind === 'upload' ? (missing.has(item.id) ? '字节缺失，请重新添加' : phase === 'uploading' ? '上传中…' : phase === 'uploaded' ? '已上传' : '待上传') : '复用原附件';
      controls.prepend(el('span', { class: 'attachmentState' }, [state]));
      const card = el('div', { class: `attachmentCard${missing.has(item.id) ? ' isMissing' : ''}${item.kind === 'reuse' ? ' isReused' : ''}` }, [
        visual, el('div', { class: 'attachmentContent' }, [name, meta, note]), controls,
      ]);
      return card;
    }));
  }

  async function prepare(): Promise<{ attachments: PostAttachment[]; files: Blob[] } | null> {
    missing.clear();
    const attachments: PostAttachment[] = [];
    const files: Blob[] = [];
    for (const item of items) {
      if (item.kind === 'reuse') {
        attachments.push({ run: item.run, index: item.index, name: item.name, ...(item.note !== undefined ? { note: item.note } : {}) });
        continue;
      }
      const file = await getAttachmentBytes(item.id);
      if (file === null) {
        missing.add(item.id);
        continue;
      }
      attachments.push({ name: item.name, mediaType: item.mediaType, size: item.size, ...(item.note !== undefined ? { note: item.note } : {}) });
      files.push(new File([file], item.name, { type: item.mediaType }));
    }
    if (missing.size > 0) {
      problem = '有附件的本地字节已丢失，请删除并重新添加后再发起。';
      render();
      opts.onChange();
      return null;
    }
    return { attachments, files };
  }

  async function clearSubmitted(): Promise<void> {
    const ids = uploads().map(item => item.id);
    for (const url of localUrls.values()) URL.revokeObjectURL(url);
    localUrls.clear();
    items = [];
    missing.clear();
    problem = '';
    storageProblem = '';
    render();
    await Promise.allSettled(pendingWrites);
    await deleteAttachmentBytes(ids);
  }

  render();
  for (const item of uploads()) void ensureLocalUrl(item);
  return {
    node, summary, addButton, items: () => [...items], uploads, prepare, addFiles, hasImages,
    setBusy(value: boolean): void { busy = value; if (value) phase = 'uploading'; render(); },
    setProgress(loaded: number, totalBytes: number): void {
      progress.hidden = false;
      progressBar.max = Math.max(1, totalBytes);
      progressBar.value = Math.min(loaded, totalBytes);
      progressLabel.textContent = `正在上传 ${formatAttachmentBytes(Math.min(loaded, totalBytes))} / ${formatAttachmentBytes(totalBytes)}`;
    },
    uploaded(): void { phase = 'uploaded'; progress.hidden = true; render(); },
    failed(): void { phase = 'idle'; progress.hidden = true; busy = false; render(); },
    clearSubmitted,
    dispose(discard = false): void {
      disposed = true;
      closePreview?.();
      closePreview = null;
      for (const url of localUrls.values()) URL.revokeObjectURL(url);
      localUrls.clear();
      if (discard) {
        const ids = [...new Set([...uploads().map(item => item.id), ...Array.from(localUrls.keys())])];
        void Promise.allSettled(pendingWrites).then(() => deleteAttachmentBytes(ids));
      }
    },
  };
}

let attachmentSequence = 0;
function newAttachmentId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `attachment-${Date.now()}-${++attachmentSequence}`;
}

export type AttachmentEditor = ReturnType<typeof buildAttachments>;
