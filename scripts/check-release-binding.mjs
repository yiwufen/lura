/**
 * 发布主体绑定校验：npm Trusted Publisher 按 package.json 的 repository.url 校验 OIDC 主体，
 * 不一致只会在 publish 那一刻以 404 暴露。npm-release.yml 与 test/release.test.ts 共用本文件，
 * 避免校验规则在两处各写一份而漂移。
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** 把 git remote URL、repository.url 或 owner/repo 归一成 owner/repo */
export const ownerRepo = (value) => {
  const s = String(value ?? '').trim();
  const hosted = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(s);
  if (hosted) return `${hosted[1]}/${hosted[2]}`;
  const plain = /^([^/\s]+)\/([^/\s]+)$/.exec(s.replace(/\.git$/, ''));
  return plain ? `${plain[1]}/${plain[2]}` : '';
};

/** 返回错误文案；null 表示绑定一致 */
export const checkReleaseBinding = ({ repositoryUrl, repository }) => {
  const actual = ownerRepo(repositoryUrl);
  const expected = ownerRepo(repository);
  if (!actual || !expected || actual.toLowerCase() !== expected.toLowerCase()) {
    return `package.json repository.url（${repositoryUrl || '缺省'}）须指向 ${repository}——npm 按它校验 OIDC 发布主体，不一致即 404`;
  }
  return null;
};

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const error = checkReleaseBinding({
    repositoryUrl: pkg.repository?.url,
    repository: process.argv[2] ?? process.env.GH_REPO ?? '',
  });
  if (error) {
    console.error(`::error::${error}`);
    process.exit(1);
  }
}
