/**
 * 发布凭据绑定（npm Trusted Publisher/OIDC）：包设置、workflow 权限、package.json 三处必须成套，
 * 任一漂移 npm 都以 404/ENEEDAUTH 拒绝，且错误只在 publish 那一刻暴露。这里把绑定关系钉在离线套件里：
 * 断言关系本身（id-token 权限、长期令牌缺席、repository.url 指向源仓），不钉仓库字面量。
 */
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse } from 'yaml';
import { checkReleaseBinding, ownerRepo } from '../scripts/check-release-binding.mjs';

const ROOT = join(import.meta.dirname, '..');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'npm-release.yml');
const raw = readFileSync(WORKFLOW, 'utf8');
const wf = parse(raw) as {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs?: Record<string, { steps?: Array<Record<string, unknown>> }>;
};

test('release: npm-release.yml 持 id-token: write 且不再引用长期 NPM_TOKEN', () => {
  strictEqual(wf.permissions?.['id-token'], 'write', 'OIDC 可信发布要求 id-token: write');
  strictEqual(wf.permissions?.contents, 'write', '建 GitHub Release 需要 contents: write');
  ok(!raw.includes('secrets.NPM_TOKEN'), '发布链路不得回退到长期 npm 令牌');
  ok(!raw.includes('NODE_AUTH_TOKEN'), 'OIDC 模式下不得注入 auth token 环境变量（会遮蔽 id-token 换取的短期令牌）');
});

test('release: 补发入口存在且以 tag 为输入（源码与版本校验同源）', () => {
  const dispatch = wf.on?.workflow_dispatch as { inputs?: Record<string, { required?: boolean }> } | undefined;
  ok(dispatch, '须有 workflow_dispatch 供已打 tag 的版本补发');
  strictEqual(dispatch.inputs?.tag?.required, true, '补发必须显式给 tag，避免误发分支 HEAD');
});

test('release: 校验脚本把 URL 与 owner/repo 归一到同一主体（CI 与测试共用同一实现）', () => {
  strictEqual(ownerRepo('git+https://github.com/yiwufen/dsh-orchestra.git'), 'yiwufen/dsh-orchestra');
  strictEqual(ownerRepo('https://github.com/yiwufen/dsh-orchestra'), 'yiwufen/dsh-orchestra');
  strictEqual(ownerRepo('git@github.com:yiwufen/dsh-orchestra.git'), 'yiwufen/dsh-orchestra');
  strictEqual(ownerRepo('yiwufen/dsh-orchestra'), 'yiwufen/dsh-orchestra');
  strictEqual(
    checkReleaseBinding({ repositoryUrl: 'git+https://github.com/yiwufen/dsh-orchestra.git', repository: 'yiwufen/dsh-orchestra' }),
    null,
    '同主体的不同写法必须判为一致',
  );
  ok(
    checkReleaseBinding({ repositoryUrl: 'git+https://github.com/yiwufen/dsh-orchestra.git', repository: 'yiwufen/other' }),
    '主体不同必须报错',
  );
});

test('release: package.json repository.url 指向源仓（npm 按它校验 OIDC 主体）', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { repository?: { url?: string } };
  ok(pkg.repository?.url, 'package.json 须声明 repository.url');
  const origin = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim();
  strictEqual(ownerRepo(pkg.repository.url), ownerRepo(origin), 'repository.url 须与 origin 指向同一 GitHub 仓库');
});

test('release: tag 须落在默认分支之上（v0.7.1 打在侧分支 tip，发出去的包缺 Codex 运行时）', () => {
  const steps = wf.jobs?.publish?.steps ?? [];
  const checkout = steps.find((s) => String(s.uses ?? '').startsWith('actions/checkout')) as { with?: Record<string, unknown> } | undefined;
  strictEqual(checkout?.with?.['fetch-depth'], 0, '浅克隆探不到祖先关系，checkout 须取全历史');
  const verify = steps.find((s) => String(s.name ?? '').includes('校验 tag')) as { run?: string } | undefined;
  const run = verify?.run ?? '';
  ok(run.includes('"origin/$DEFAULT_BRANCH" HEAD'), '新 tag（push）须含默认分支全部历史');
  ok(run.includes('HEAD "origin/$DEFAULT_BRANCH"'), '补发（dispatch）的 tag 须已在默认分支历史之上');
  ok(run.includes('github.event.repository.default_branch'), '分支名取仓库默认分支，不写死');
});
