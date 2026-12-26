/**
 * Antigravity（agy）运行时的模型目录与探测（ADR-040）：
 * 事实源优先经随包 helper 与 `agy acp` 握手（零模型调用），失败/空时回落 `agy models`。
 * provider 固定 `agy`，复合 id `agy/<model>`；目录不可读 = 空目录诚实降级，不造假数据。
 * 缓存：进程内一次（CLI 单发；web 常驻由预检重置）；测试缝可覆盖/重置。
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';
import { resolveExecutable, spawnPlan } from '../pathenv.ts';
import type { ModelCatalog } from './dshmodels.ts';

export const AGY_PROVIDER = 'agy';

/** 基线思考深度词表（Antigravity CLI `--effort` 公开取值）；目录可读时与型号声明并集 */
export const AGY_EFFORTS_BASE: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** 随包 agy 运行时入口（src 开发态 / dist 发布态双形态） */
export function agyRunnerEntry(kind: 'runner' | 'model-list'): string {
  const dev = import.meta.filename.endsWith('.ts');
  const base = dev
    ? join(packageRoot(), 'packages', 'agy-node-runner', 'src')
    : join(packageRoot(), 'dist', 'agy-node-runner');
  const name = kind === 'runner' ? 'index' : 'model-list';
  return join(base, dev ? `${name}.ts` : `${name}.js`);
}

interface WireAgyModel {
  id?: unknown;
  displayName?: unknown;
  name?: unknown;
  inputModalities?: unknown;
  supportedReasoningEfforts?: unknown;
  isDefault?: unknown;
}

/** model-list helper 线形 → 目录（坏条目丢弃；空 = 诚实空目录） */
export function normalizeAgyModels(value: unknown): ModelCatalog {
  const models: {
    id: string;
    name?: string;
    inputModalities: string[];
    reasoningEfforts?: string[];
    isDefault?: boolean;
  }[] = [];
  if (Array.isArray(value)) {
    for (const m of value) {
      if (typeof m !== 'object' || m === null) continue;
      const r = m as WireAgyModel;
      if (typeof r.id !== 'string' || r.id.length === 0) continue;
      const name =
        typeof r.displayName === 'string' && r.displayName.length > 0
          ? r.displayName
          : typeof r.name === 'string' && r.name.length > 0
            ? r.name
            : undefined;
      const modalities = Array.isArray(r.inputModalities)
        ? r.inputModalities.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : [];
      const efforts = Array.isArray(r.supportedReasoningEfforts)
        ? r.supportedReasoningEfforts.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : [];
      models.push({
        id: r.id,
        ...(name !== undefined ? { name } : {}),
        inputModalities: modalities,
        ...(efforts.length > 0 ? { reasoningEfforts: efforts } : {}),
        ...(r.isDefault === true ? { isDefault: true } : {}),
      });
    }
  }
  return { groups: models.length > 0 ? [{ provider: AGY_PROVIDER, models }] : [] };
}

let catalogCache: ModelCatalog | null = null;
let catalogOverride: ModelCatalog | null = null;

/** 测试缝：注入目录（null 还原真探测） */
export function setAgyModelCatalogOverride(v: ModelCatalog | null): void {
  catalogOverride = v;
  catalogCache = null;
}

export function resetAgyModelCatalogCache(): void {
  catalogCache = null;
}

/** Antigravity 环境模型目录（helper 失败/超时 = 空目录） */
export function readAgyModelCatalog(): ModelCatalog {
  if (catalogOverride !== null) return catalogOverride;
  if (catalogCache !== null) return catalogCache;
  const entry = agyRunnerEntry('model-list');
  try {
    const out = execFileSync(process.execPath, [entry], {
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(out) as { models?: unknown };
    catalogCache = normalizeAgyModels(parsed.models);
  } catch {
    catalogCache = { groups: [] };
  }
  return catalogCache;
}

/** 思考深度值域 = 基线词表 ∪ 目录内各型号声明（顺序稳定，去重） */
export function agyEfforts(catalog: ModelCatalog = readAgyModelCatalog()): readonly string[] {
  const out = [...AGY_EFFORTS_BASE];
  for (const g of catalog.groups) {
    for (const m of g.models) {
      for (const e of m.reasoningEfforts ?? []) if (!out.includes(e)) out.push(e);
    }
  }
  return out;
}

export interface AgyVersionInfo {
  version: string;
}

let versionCache: AgyVersionInfo | null | undefined;
let versionOverride: AgyVersionInfo | null | undefined;

export function setAgyVersionOverride(v: AgyVersionInfo | null | undefined): void {
  versionOverride = v;
}

export function resetAgyVersionCache(): void {
  versionCache = undefined;
}

function envWithPath(pathEnv: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'path') delete env[key];
  }
  env.PATH = pathEnv;
  return env;
}

/** `agy --version` 探测（未装/不可执行/输出无版本号 = null；agy 无钉死的版本窗口） */
export function agyVersionInfo(pathEnv?: string): AgyVersionInfo | null {
  if (versionOverride !== undefined) return versionOverride;
  if (versionCache !== undefined && pathEnv === undefined) return versionCache;
  const plan = spawnPlan('agy', ['--version'], { pathEnv });
  try {
    const out = execFileSync(plan.file, plan.args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15_000,
      windowsHide: true,
      ...(pathEnv !== undefined ? { env: envWithPath(pathEnv) } : {}),
      ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    const m = /(?<!\S)v?(\d+\.\d+\.\d+[^\s]*)/.exec(out);
    const info = m === null ? null : { version: m[1]! };
    if (pathEnv === undefined) versionCache = info;
    return info;
  } catch {
    if (pathEnv === undefined) versionCache = null;
    return null;
  }
}

/** agy 可执行在场性（PATH 解析，与 spawn 同一信任链） */
export function agyInstalled(pathEnv?: string): boolean {
  return resolveExecutable('agy', { pathEnv }) !== null;
}

let authCache: boolean | undefined;
let authOverride: boolean | undefined;

export function setAgyAuthOverride(v: boolean | undefined): void {
  authOverride = v;
  authCache = undefined;
}

export function resetAgyAuthCache(): void {
  authCache = undefined;
}

/** 登录态探测（`agy login --status` 退出码；只作发起处提示，不读密钥、不代登录） */
export function agyLoggedIn(pathEnv?: string): boolean {
  if (authOverride !== undefined) return authOverride;
  if (authCache !== undefined && pathEnv === undefined) return authCache;
  const plan = spawnPlan('agy', ['login', '--status'], { pathEnv });
  try {
    execFileSync(plan.file, plan.args, {
      stdio: 'ignore',
      timeout: 15_000,
      windowsHide: true,
      ...(pathEnv !== undefined ? { env: envWithPath(pathEnv) } : {}),
      ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    if (pathEnv === undefined) authCache = true;
    return true;
  } catch {
    if (pathEnv === undefined) authCache = false;
    return false;
  }
}
