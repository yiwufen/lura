/**
 * 把某个 commit 检出成带历史的独立工作副本。
 * shared clone：对象走 alternates，对源仓零写入；保留历史是因为真实验证代码会依赖 `git show`。
 */
import { git, NO_AUTOCRLF } from './git.ts';

export async function checkout(repoDir: string, sha: string, dest: string): Promise<void> {
  await git(['clone', '--quiet', '--shared', '--no-checkout', ...NO_AUTOCRLF, repoDir, dest]);
  await git([...NO_AUTOCRLF, 'checkout', '--quiet', '--detach', sha], { cwd: dest });
}
