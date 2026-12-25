/**
 * 附件发起的 multipart 表单（ADR-039）：唯一构造点，前端 XHR 与服务端集成测试共用，
 * 保证浏览器线格式与服务端契约一致——`request` 是 `application/json` 的 JSON 字段（浏览器会给 Blob 部分补 filename，服务端只按类型与 JSON 本体判定）；
 * 文件部分统一叫 `files`，客户端文件名不下传（真名在 request 清单里，服务端按序编号落盘）。
 */
import type { PostRunBody } from './api.ts';

/** 带附件清单的发起一律 multipart（含零上传的纯复用）：服务端对任何附件计划都要求同一入口。 */
export function launchUsesMultipart(body: PostRunBody, files: readonly Blob[]): boolean {
  return files.length > 0 || (body.attachments?.length ?? 0) > 0;
}

export function buildLaunchFormData(body: PostRunBody, files: readonly Blob[]): FormData {
  const form = new FormData();
  form.append('request', new Blob([JSON.stringify(body)], { type: 'application/json' }));
  for (const file of files) form.append('files', file, 'upload.bin');
  return form;
}
