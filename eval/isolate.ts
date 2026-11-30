/**
 * 真跑前的三个 home 备料（ADR-028；roadmap T38.6）。评估器对真实 home 只读：
 * 编排 home 与注册表由产品自己的 `presets install` 落进隔离 home；dsh home 经 DSH_HOME 指到
 * `<home>/dsh`，profile 同样由产品装配，provider 配置与凭据从真实 dsh home 只读拷入。
 * 全程零 token：体检走产品自己的 `doctor --verify`。
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runProcess, tail } from './proc.ts';
import { dshHomeOf, isolatedEnv } from './launch.ts';

export const ORCHESTRA_PROFILE = 'orchestra-node';

export const DEFAULT_EVAL_HOME = join(homedir(), '.dsh-orchestra-eval', 'home');

/** 真实 dsh home（只读来源）：与 dsh、产品同一约定 */
export function realDshHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.DSH_HOME ?? join(homedir(), '.dsh');
}

export interface SeedInput {
  dshHome: string;
  realDshHome: string;
  /** 不拷凭据：零 token 自检时让节点会话止于凭据缺席 */
  skipCredentials?: boolean;
}

export interface SeedResult {
  issues: string[];
}

/** provider 配置与凭据只读拷入隔离 dsh home；凭据权限收到 0600 */
export function seedDshHome(input: SeedInput): SeedResult {
  const issues: string[] = [];
  const profile = join(input.dshHome, 'profiles', ORCHESTRA_PROFILE);
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  const patch = join(input.realDshHome, 'profiles', ORCHESTRA_PROFILE, 'cordis.patch.yml');
  if (existsSync(patch)) copyFileSync(patch, join(profile, 'cordis.patch.yml'));
  else issues.push(`真实 dsh home 没有 provider 配置（${patch}）——真跑无模型可用`);
  const creds = join(input.realDshHome, '.credentials.yaml');
  if (input.skipCredentials !== true) {
    if (existsSync(creds)) {
      mkdirSync(input.dshHome, { recursive: true, mode: 0o700 });
      copyFileSync(creds, join(input.dshHome, '.credentials.yaml'));
      chmodSync(join(input.dshHome, '.credentials.yaml'), 0o600);
    } else {
      issues.push(`真实 dsh home 没有凭据文件（${creds}）——真跑需要 apiKeyEnv 指向的环境变量`);
    }
  }
  return { issues };
}

export interface PrepareInput {
  /** 隔离编排 home；dsh home = <home>/dsh */
  home: string;
  /** 产品仓库根：被测的就是它的 src/cli.ts、presets/ 与 packages/node-plugin */
  repo: string;
  presets?: string;
  /** 只读来源；缺省 = 真实 dsh home */
  realDshHome?: string;
  skipCredentials?: boolean;
}

export interface PrepareResult {
  ok: boolean;
  home: string;
  dshHome: string;
  /** 每步一行事实：做了什么、产品说了什么 */
  log: string[];
  /** 备料缺口：有则 ok = false */
  issues: string[];
}

export async function prepareIsolation(input: PrepareInput): Promise<PrepareResult> {
  const log: string[] = [];
  const issues: string[] = [];
  const dshHome = dshHomeOf(input.home);
  mkdirSync(input.home, { recursive: true, mode: 0o700 });
  mkdirSync(dshHome, { recursive: true, mode: 0o700 });
  const env = isolatedEnv(input.home);
  const cli = join(input.repo, 'src', 'cli.ts');

  // ① 注册表与 profile 都由产品装：两个 home 都在隔离目录里
  const install = await runProcess(
    [process.execPath, cli, 'presets', 'install', '--home', input.home, '--presets', input.presets ?? join(input.repo, 'presets')],
    { cwd: input.home, env, timeoutMs: 240_000 },
  );
  log.push(`presets install → exit ${install.exitCode}: ${tail(install.stdout, 400).trim().replace(/\n/g, ' | ')}`);
  if (install.exitCode !== 0) issues.push(`presets install 失败：${tail(install.stderr, 300).trim()}`);
  const plugin = join(dshHome, 'profiles', ORCHESTRA_PROFILE, 'node_modules', '@dsh-orchestra', 'node-runner', 'dist', 'index.js');
  if (!existsSync(plugin)) issues.push(`隔离 profile 里没有协议实现（${plugin}）——节点只能走黑盒`);

  // ② provider 配置与凭据：从真实 dsh home 只读拷入
  issues.push(...seedDshHome({ dshHome, realDshHome: input.realDshHome ?? realDshHome(), skipCredentials: input.skipCredentials }).issues);

  // ③ 体检：产品自己的只读体检（dump-config 文本级，不调模型）
  const doctor = await runProcess([process.execPath, cli, 'doctor', '--verify', '--home', input.home], {
    cwd: input.home,
    env,
    timeoutMs: 120_000,
  });
  log.push(`doctor --verify → exit ${doctor.exitCode}`);
  log.push(...doctor.stdout.trim().split('\n').filter((l) => l.trim() !== ''));
  if (doctor.exitCode !== 0) issues.push(`doctor --verify 红灯（exit ${doctor.exitCode}）：${tail(doctor.stderr, 300).trim()}`);

  return { ok: issues.length === 0, home: input.home, dshHome, log, issues };
}
