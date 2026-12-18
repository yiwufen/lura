/**
 * orchestra-node 专有 profile（v1.5，implementation.md §10.5 安装形态）：黑盒/增强双模式的
 * 安装与探测。组合不集成：spawn 侧只探测「协议实现可用即增强」，不绑实现身份——
 * 满足 node-protocol 的任何插件占这个位置都成立。装配失败 = 警告 + 黑盒，不阻断安装。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';
import { spawnPlan } from '../pathenv.ts';

export const ORCHESTRA_PROFILE = 'orchestra-node';

/** DSH_HOME 解析（dsh-home-paths 约定：$DSH_HOME > ~/.dsh） */
export function dshHome(): string {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

/** 只能证明文件在场。环境变量也能提供密钥，不读取文件内容。 */
export function credentialFile(home = dshHome()) {
  const path = join(home, '.credentials.yaml');
  return { path, present: existsSync(path) };
}

export function orchestraProfileDir(): string {
  return join(dshHome(), 'profiles', ORCHESTRA_PROFILE);
}

/** 随包发布的协议参考实现（packages/node-plugin；src 开发态与 npm 安装态同路径命中，见 implementation §13 插件随包发布） */
export function repoNodePluginDir(): string {
  return join(packageRoot(), 'packages', 'node-plugin');
}

/** 探测：协议实现已在 profile 装配（bundles 由 dsh 启动时叠加） */
export function enhancedProfileReady(): boolean {
  return existsSync(
    join(orchestraProfileDir(), 'node_modules', '@dsh-orchestra', 'node-runner', 'dist', 'index.js'),
  );
}

export interface ProfileSetupResult {
  ok: boolean;
  dir: string;
  message: string;
}

/**
 * 装配 profile（presets install 顺带）：目录 + workspace 文件 + pnpm link 安装。
 * profile 形态复制 headless 先例（pnpm workspace、nodeLinker hoisted），
 * bundles = dsh-base + dsh-headless + node-runner（插件是 headless 的增强不是替代）。
 */
export function setupOrchestraProfile(): ProfileSetupResult {
  const dir = orchestraProfileDir();
  const pluginDir = repoNodePluginDir();
  if (!existsSync(join(pluginDir, 'dist', 'index.js'))) {
    return {
      ok: false,
      dir,
      message: `协议实现未构建（${pluginDir}/dist 缺失）——先 npm run build；本轮保持黑盒模式`,
    };
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify(
      {
        name: 'orchestra-node-profile',
        private: true,
        type: 'module',
        dependencies: {
          '@dsh-orchestra/node-runner': `link:${pluginDir}`,
        },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', '@dsh-orchestra/node-runner'],
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n');
  const patch = join(dir, 'cordis.patch.yml');
  if (!existsSync(patch)) writeFileSync(patch, '[]\n');
  try {
    const plan = spawnPlan('pnpm', ['install', '--dir', dir, '--reporter', 'silent']);
    execFileSync(plan.file, plan.args, {
      stdio: 'pipe',
      timeout: 180_000,
      windowsHide: true,
      ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
  } catch (e) {
    return {
      ok: false,
      dir,
      message: `profile 装配失败（pnpm：${(e as Error).message.slice(0, 200)}）；保持黑盒模式`,
    };
  }
  return enhancedProfileReady()
    ? { ok: true, dir, message: `增强模式就绪（profile ${ORCHESTRA_PROFILE}）` }
    : { ok: false, dir, message: 'profile 装配后探测失败（node_modules 未就位）；保持黑盒模式' };
}
