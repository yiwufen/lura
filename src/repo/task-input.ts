import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  type AttachmentMetadata,
  type NativeImageMediaType,
  INPUT_GITIGNORE,
  INPUT_MANIFEST_PATH,
  INPUT_MANIFEST_VERSION,
  INPUT_TASK_PATH,
  DEFAULT_MEDIA_TYPE,
  MAX_ATTACHMENT_BYTES,
  MAX_INPUT_BYTES,
  type TaskInputManifest,
  type TaskInputSnapshot,
  attachmentTreePath,
  assertAttachmentTotal,
  detectNativeImage,
  normalizeAttachmentMetadata,
  parseTaskInputManifest,
  validateTaskText,
} from '../task-input/contract.ts';
import { git, gitBuffer, identityArgs } from './git.ts';
import { inputRef } from './refs.ts';
import { assertRefComponent } from './refs.ts';
import { assertTreePath } from './artifacts/registry.ts';
import { lsArtifacts } from './artifacts/materialize.ts';

export * from '../task-input/contract.ts';

export interface AttachmentSource extends AttachmentMetadata {
  /** 新字节来源；与 reusedBlob 二选一。Web 临时文件与 CLI 路径都在这里收口。 */
  filePath?: string;
  /** 只能由已验证旧快照派生，浏览器不能直接提交 blob SHA。 */
  reusedBlob?: string;
}

const COMMIT_RE = /^[0-9a-f]{40}$/;
const BLOB_BUFFER = MAX_ATTACHMENT_BYTES + 1024 * 1024;

function hashFile(repoDir: string, file: string): Promise<string> {
  return git(['hash-object', '-w', '--no-filters', '--', file], { gitDir: repoDir });
}

async function reusedBlobSize(repoDir: string, blob: string): Promise<number> {
  if (!COMMIT_RE.test(blob)) throw new Error('复用附件的 blob SHA 无效');
  const type = await git(['cat-file', '-t', blob], { gitDir: repoDir });
  if (type !== 'blob') throw new Error('复用附件不是 Git blob');
  const size = Number(await git(['cat-file', '-s', blob], { gitDir: repoDir }));
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('复用附件为空或大小无效');
  return size;
}

function readImageSignature(file: string): NativeImageMediaType | null {
  const fd = openSync(file, 'r');
  try {
    const head = new Uint8Array(12);
    const read = readSync(fd, head, 0, head.length, 0);
    return detectNativeImage(head.slice(0, read));
  } finally {
    closeSync(fd);
  }
}

function imageSignatureProblem(file: string, mediaType: string): void {
  const detected = readImageSignature(file);
  if (detected !== null && detected !== mediaType) {
    throw new Error(`附件图片签名是 ${detected}，与声明的 ${mediaType} 不符`);
  }
  if (detected === null && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mediaType)) {
    throw new Error(`附件声明为 ${mediaType}，但文件签名不受支持`);
  }
}


/** 唯一快照写入口：对象、树、commit 与 ref 同一事务序列；失败不更新 ref。 */
export async function createTaskInput(
  repoDir: string,
  run: string,
  task: string,
  sources: AttachmentSource[],
): Promise<TaskInputSnapshot> {
  assertRefComponent(run);
  validateTaskText(task, sources.length);
  const normalized = sources.map((source, index) => {
    const base = normalizeAttachmentMetadata(
      { name: source.name, mediaType: source.mediaType, ...(source.size !== undefined ? { size: source.size } : {}), ...(source.note !== undefined ? { note: source.note } : {}) },
      index,
      { requireSize: false },
    );
    if ((source.filePath === undefined) === (source.reusedBlob === undefined)) {
      throw new Error(`附件「${base.name}」必须且只能提供一种字节来源`);
    }
    return { ...base, filePath: source.filePath, reusedBlob: source.reusedBlob };
  });
  assertAttachmentTotal(normalized);

  const stagingRoot = join(repoDir, 'input-tmp');
  mkdirSync(stagingRoot, { recursive: true });
  const staging = mkdtempSync(join(stagingRoot, 'snapshot-'));
  const env = { GIT_INDEX_FILE: join(staging, 'index') };
  try {
    const files: TaskInputManifest['files'] = [];
    let total = 0;
    for (const source of normalized) {
      let blob: string;
      let size: number;
      let mediaType = source.mediaType;
      if (source.filePath !== undefined) {
        const file = resolve(source.filePath);
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`附件「${source.name}」不是常规文件`);
        if (stat.size <= 0) throw new Error(`附件「${source.name}」为空`);
        if (stat.size > MAX_ATTACHMENT_BYTES) throw new Error(`附件「${source.name}」超过单文件上限`);
        if (source.size !== undefined && source.size !== stat.size) throw new Error(`附件「${source.name}」的大小已变化`);
        if (mediaType === DEFAULT_MEDIA_TYPE) mediaType = readImageSignature(file) ?? mediaType;
        imageSignatureProblem(file, mediaType);
        blob = await hashFile(repoDir, file);
        const after = lstatSync(file);
        if (!after.isFile() || after.isSymbolicLink() || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) {
          throw new Error(`附件「${source.name}」在上传期间发生变化，请重试`);
        }
        size = stat.size;
      } else {
        blob = source.reusedBlob!;
        size = await reusedBlobSize(repoDir, blob);
        if (source.size !== undefined && source.size !== size) throw new Error(`附件「${source.name}」的复用大小不一致`);
      }
      total += size;
      if (total > MAX_INPUT_BYTES) throw new Error('附件合计超过 100 MiB 上限');
      files.push({
        name: source.name,
        mediaType,
        size,
        blob,
        path: attachmentTreePath(files.length, source.name),
        ...(source.note !== undefined ? { note: source.note } : {}),
      });
    }
    const manifest: TaskInputManifest = { version: INPUT_MANIFEST_VERSION, files };
    const entries = [
      { path: '.gitignore', text: INPUT_GITIGNORE },
      { path: INPUT_TASK_PATH, text: task },
      { path: INPUT_MANIFEST_PATH, text: `${JSON.stringify(manifest, null, 2)}\n` },
    ].map((entry) => {
      const file = join(staging, entriesSafeName(entry.path));
      writeFileSync(file, entry.text, 'utf8');
      return { ...entry, file };
    });
    await git(['read-tree', '--empty'], { gitDir: repoDir, env });
    for (const entry of entries) {
      assertTreePath(entry.path);
      const blob = await hashFile(repoDir, entry.file);
      await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${entry.path}`], { gitDir: repoDir, env });
    }
    for (const file of files) {
      assertTreePath(file.path);
      await git(['update-index', '--add', '--cacheinfo', `100644,${file.blob},${file.path}`], { gitDir: repoDir, env });
    }
    const tree = await git(['write-tree'], { gitDir: repoDir, env });
    const commit = await git(
      [...identityArgs(), 'commit-tree', tree, '-m', `${run}/input: ${files.length} attachment(s)`],
      { gitDir: repoDir },
    );
    await git(['update-ref', inputRef(run), commit, ''], { gitDir: repoDir });
    return { commit, task, manifest };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function entriesSafeName(path: string): string {
  return path.replaceAll('/', '-');
}

/** 读面与调度入口共用：验证根树、blob 地址与 manifest 一致，不信任任意对象布局。 */
export async function readTaskInput(repoDir: string, commit: string): Promise<TaskInputSnapshot> {
  if (!COMMIT_RE.test(commit)) throw new Error('input 必须是完整 commit SHA');
  const items = await lsArtifacts(repoDir, commit);
  const expected = new Map<string, { sha: string; mode: string }>();
  for (const item of items) {
    if (item.mode !== '100644' || item.type !== 'blob' || expected.has(item.path)) {
      throw new Error('输入快照包含非法或重复条目');
    }
    expected.set(item.path, { sha: item.sha, mode: item.mode });
  }
  const required = ['.gitignore', INPUT_TASK_PATH, INPUT_MANIFEST_PATH];
  for (const path of required) {
    if (!expected.has(path)) throw new Error(`输入快照缺少 ${path}`);
  }
  const gitignore = new TextDecoder().decode(
    await gitBuffer(['cat-file', 'blob', `${commit}:${'.gitignore'}`], { gitDir: repoDir }),
  );
  if (gitignore !== INPUT_GITIGNORE) throw new Error('输入快照忽略规则无效');
  const manifestText = new TextDecoder().decode(
    await gitBuffer(['cat-file', 'blob', `${commit}:${INPUT_MANIFEST_PATH}`], { gitDir: repoDir }),
  );
  const manifest = parseTaskInputManifest(manifestText);
  const task = new TextDecoder().decode(
    await gitBuffer(['cat-file', 'blob', `${commit}:${INPUT_TASK_PATH}`], { gitDir: repoDir }),
  );
  validateTaskText(task, manifest.files.length);
  const paths = new Set(required);
  for (const file of manifest.files) {
    const item = expected.get(file.path);
    if (!item || item.sha !== file.blob) throw new Error(`附件「${file.name}」与快照树不一致`);
    const size = Number(await git(['cat-file', '-s', file.blob], { gitDir: repoDir }));
    if (size !== file.size) throw new Error(`附件「${file.name}」大小与清单不一致`);
    paths.add(file.path);
  }
  if (paths.size !== expected.size) throw new Error('输入快照包含未登记文件');
  return { commit, task, manifest };
}

/** Web 读面只按清单序号取 blob，调用方不能传任意路径或对象 id。 */
export async function readTaskInputAttachment(
  repoDir: string,
  snapshot: TaskInputSnapshot,
  index: number,
): Promise<{ file: TaskInputManifest['files'][number]; bytes: Uint8Array }> {
  const file = snapshot.manifest.files[index];
  if (!Number.isInteger(index) || file === undefined) throw new Error('附件序号无效');
  const bytes = await gitBuffer(['cat-file', 'blob', file.blob], {
    gitDir: repoDir,
    maxBufferBytes: BLOB_BUFFER,
  });
  if (bytes.byteLength !== file.size) throw new Error('附件内容与清单大小不一致');
  return { file, bytes };
}
