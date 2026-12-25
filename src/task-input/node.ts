import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { isNativeImage, parseTaskInputManifest, type TaskInputManifest } from './contract.ts';

/** 已物化快照的运行时读取入口；登记已验证 blob，这里只守文件系统边界与清单一致性。 */
export function readMaterializedInput(inputDir: string): TaskInputManifest {
  const root = resolve(inputDir);
  const manifest = parseTaskInputManifest(readFileSync(join(root, 'manifest.json'), 'utf8'));
  for (const file of manifest.files) {
    const path = join(root, file.path);
    const relative = file.path.replaceAll('/', sep);
    if (isAbsolute(file.path) || file.path.includes('\\') || relative.split(sep).some((part) => part === '..' || part === '.' || part === '')) {
      throw new Error(`input attachment path escapes snapshot: ${file.path}`);
    }
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== file.size) {
      throw new Error(`materialized input attachment is missing or changed: ${file.name}`);
    }
  }
  return manifest;
}

export function nativeInputImagePaths(inputDir: string): string[] {
  const manifest = readMaterializedInput(inputDir);
  return manifest.files
    .filter((file) => isNativeImage(file.mediaType))
    .map((file) => join(resolve(inputDir), file.path));
}
