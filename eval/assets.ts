/**
 * 资产库的哈希清单：导入时给拷进来的每个文件记 sha256，体检时逐个对。
 * 抢救来的东西已经丢过一次（M37 的变异树），资产库里有什么、有没有被动过，要能机械回答。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export interface FileFingerprint {
  /** 相对资产库根的路径，统一用 / */
  path: string;
  bytes: number;
  sha256: string;
}

export const MANIFEST_NAME = 'imported.json';

export interface ImportManifest {
  /** 导入来源（抢救目录） */
  from: string;
  at: string;
  files: FileFingerprint[];
}

export function fingerprintTree(root: string, targets: readonly string[]): FileFingerprint[] {
  const out: FileFingerprint[] = [];
  const walk = (abs: string): void => {
    if (statSync(abs).isDirectory()) {
      for (const name of readdirSync(abs).sort()) walk(join(abs, name));
      return;
    }
    const buf = readFileSync(abs);
    out.push({ path: relative(root, abs).split(sep).join('/'), bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') });
  };
  for (const target of targets) {
    if (existsSync(join(root, target))) walk(join(root, target));
  }
  return out;
}

export function writeManifest(store: string, manifest: ImportManifest): void {
  writeFileSync(join(store, MANIFEST_NAME), `${JSON.stringify(manifest, null, 1)}\n`);
}

export function readManifest(store: string): ImportManifest | null {
  const file = join(store, MANIFEST_NAME);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ImportManifest) : null;
}

/** 清单里的文件现在还对不对得上；返回有问题的条目 */
export function checkManifest(store: string, manifest: ImportManifest): { path: string; problem: string }[] {
  const problems: { path: string; problem: string }[] = [];
  for (const f of manifest.files) {
    const abs = join(store, f.path);
    if (!existsSync(abs)) {
      problems.push({ path: f.path, problem: '不在了' });
      continue;
    }
    const bytes = statSync(abs).size;
    if (bytes !== f.bytes) problems.push({ path: f.path, problem: `大小变了（${f.bytes} → ${bytes}）` });
    else if (createHash('sha256').update(readFileSync(abs)).digest('hex') !== f.sha256) problems.push({ path: f.path, problem: '内容变了' });
  }
  return problems;
}
