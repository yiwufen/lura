/**
 * Codex 运行时的模型目录与探测（ADR-032 决策 5）：事实源 = `codex app-server` 的
 * `model/list`（握手零模型调用），经随包 helper 子进程同步读取。provider 固定 `codex`，
 * 复合 id `codex/<model>`；目录不可读 = 空目录诚实降级，不造假数据。
 * 缓存：进程内一次（CLI 单发；web 常驻由重启刷新）；测试缝可覆盖/重置。
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { packageRoot } from '../pkgroot.ts';
import { resolveExecutable, spawnPlan } from '../pathenv.ts';
import type { ModelCatalog } from './dshmodels.ts';

export const CODEX_PROVIDER = 'codex';

/** 基线思考深度词表（Codex `model_reasoning_effort` 公开取值）；目录可读时与型号声明并集 */
export const CODEX_EFFORTS_BASE: readonly string[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];

/** 随包 codex 运行时入口（src 开发态 / dist 发布态双形态，镜像 FAKE_SCRIPT 判别） */
export function codexRunnerEntry(kind: 'runner' | 'model-list'): string {
  const dev = import.meta.filename.endsWith('.ts');
  const base = dev
    ? join(packageRoot(), 'packages', 'codex-node-runner', 'src')
    : join(packageRoot(), 'dist', 'codex-node-runner');
  const name = kind === 'runner' ? 'index' : 'model-list';
  return join(base, dev ? `${name}.ts` : `${name}.js`);
}

interface WireModel {
  id?: unknown;
  displayName?: unknown;
  inputModalities?: unknown;
  supportedReasoningEfforts?: unknown;
  isDefault?: unknown;
}

/** model/list 线形 → 目录（坏条目丢弃；空 = 诚实空目录） */
export function normalizeCodexModels(value: unknown): ModelCatalog {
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
      const r = m as WireModel;
      if (typeof r.id !== 'string' || r.id.length === 0) continue;
      const modalities = Array.isArray(r.inputModalities)
        ? r.inputModalities.filter((x): x is string => typeof x === 'string')
        : [];
      const efforts = Array.isArray(r.supportedReasoningEfforts)
        ? r.supportedReasoningEfforts.flatMap((x) => {
            if (typeof x === 'string') return [x];
            if (typeof x === 'object' && x !== null) {
              const o = x as { reasoningEffort?: unknown; effort?: unknown };
              if (typeof o.reasoningEffort === 'string') return [o.reasoningEffort];
              if (typeof o.effort === 'string') return [o.effort];
            }
            return [];
          })
        : [];
      models.push({
        id: r.id,
        ...(typeof r.displayName === 'string' && r.displayName.length > 0 ? { name: r.displayName } : {}),
        inputModalities: modalities,
        ...(efforts.length > 0 ? { reasoningEfforts: efforts } : {}),
        ...(r.isDefault === true ? { isDefault: true } : {}),
      });
    }
  }
  return { groups: models.length > 0 ? [{ provider: CODEX_PROVIDER, models }] : [] };
}

let catalogCache: ModelCatalog | null = null;
let catalogOverride: ModelCatalog | null = null;

/** 测试缝：注入目录（null 还原真探测） */
export function setCodexModelCatalogOverride(v: ModelCatalog | null): void {
  catalogOverride = v;
  catalogCache = null;
}

export function resetCodexModelCatalogCache(): void {
  catalogCache = null;
}

/** Codex 环境模型目录（model/list；helper 失败/超时 = 空目录） */
export function readCodexModelCatalog(): ModelCatalog {
  if (catalogOverride !== null) return catalogOverride;
  if (catalogCache !== null) return catalogCache;
  const entry = codexRunnerEntry('model-list');
  try {
    const out = execFileSync(process.execPath, [entry], {
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(out) as { models?: unknown };
    catalogCache = normalizeCodexModels(parsed.models);
  } catch {
    catalogCache = { groups: [] };
  }
  return catalogCache;
}

/** 思考深度值域 = 基线词表 ∪ 目录内各型号声明（顺序稳定，去重） */
export function codexEfforts(catalog: ModelCatalog = readCodexModelCatalog()): readonly string[] {
  const out = [...CODEX_EFFORTS_BASE];
  for (const g of catalog.groups) {
    for (const m of g.models) {
      for (const e of m.reasoningEfforts ?? []) if (!out.includes(e)) out.push(e);
    }
  }
  return out;
}

export interface CodexVersionInfo {
  version: string;
}

let versionCache: CodexVersionInfo | null | undefined;
let versionOverride: CodexVersionInfo | null | undefined;

/** 测试缝：版本探测覆盖（undefined 还原真探测） */
export function setCodexVersionOverride(v: CodexVersionInfo | null | undefined): void {
  versionOverride = v;
}

export function resetCodexVersionCache(): void {
  versionCache = undefined;
}

/** `codex --version` 探测（未装/不可执行 = null；codex 无钉死的版本窗口） */
export function codexVersionInfo(pathEnv?: string): CodexVersionInfo | null {
  if (versionOverride !== undefined) return versionOverride;
  if (versionCache !== undefined) return versionCache;
  const plan = spawnPlan('codex', ['--version'], { pathEnv });
  try {
    const out = execFileSync(plan.file, plan.args, {
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true,
      ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    const m = /codex-cli\s+(\S+)/i.exec(out) ?? /(?<!\S)(\d+\.\d+\.\d+[^\s]*)/.exec(out);
    // 只有形如版本号的输出才算可读：空输出（占位脚本/静默 shim）或警告行等任意文本 ≠ 版本——
    // 版本缺席 = 不可判定，由 probe 如实报 supported:false，doctor / 发车处给「无法核实版本」
    versionCache = m === null ? null : { version: m[1]! };
  } catch {
    versionCache = null;
  }
  return versionCache;
}

/** codex 可执行在场性（PATH 解析，与 spawn 同一信任链） */
export function codexInstalled(pathEnv?: string): boolean {
  return resolveExecutable('codex', { pathEnv }) !== null;
}

let authCache: boolean | undefined;
let authOverride: boolean | undefined;

/** 测试缝：登录态覆盖（undefined 还原真探测） */
export function setCodexAuthOverride(v: boolean | undefined): void {
  authOverride = v;
  authCache = undefined;
}

export function resetCodexAuthCache(): void {
  authCache = undefined;
}

/** 登录态探测（`codex login status` 退出码；只作发起处提示，不读密钥、不代登录） */
export function codexLoggedIn(pathEnv?: string): boolean {
  if (authOverride !== undefined) return authOverride;
  if (authCache !== undefined) return authCache;
  const plan = spawnPlan('codex', ['login', 'status'], { pathEnv });
  try {
    execFileSync(plan.file, plan.args, {
      stdio: 'ignore',
      timeout: 15_000,
      windowsHide: true,
      ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    authCache = true;
  } catch {
    authCache = false;
  }
  return authCache;
}
