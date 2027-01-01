import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { builtinGraphDir, registeredGraphDir, resolveGraphFile } from '../graph/resolve.ts';
import { parseGraph, type PresetRef } from '../graph/schema.ts';
import { resolvePreset } from '../graph/validate.ts';
import { dshEnvIssues, dshVersionInfo, profilePatchPathIn } from '../nodespec/dshmodels.ts';
import { missingNodePatch } from '../nodespec/install.ts';
import { credentialFile, dshHome } from '../nodespec/profile.ts';
import { loadRegistry, type Registry } from '../nodespec/registry.ts';
import { defaultHome } from '../repo/project.ts';
import { codexLoggedIn } from '../nodespec/codexmodels.ts';
import { agyLoggedIn } from '../nodespec/agymodels.ts';
import { effectiveNodeRuntime, getRuntime, involvedRuntimes, type RuntimeId } from '../nodespec/runtime.ts';
import type { NodeParamSet } from '../events/fold.ts';
import type { InputVisionCheck } from './input-vision.ts';

export type LaunchBlock =
  | { kind: 'dsh-missing' }
  | { kind: 'dsh-version-unconfirmed' }
  | { kind: 'parameters'; message: string }
  | { kind: 'runtime-missing'; runtime: RuntimeId }
  | { kind: 'graph-unavailable' }
  | { kind: 'registry-unreadable' }
  | { kind: 'version-unsupported'; version: string }
  | { kind: 'preset-missing' | 'preset-version' | 'patch-missing'; preset: string; bundled: boolean };
export type LaunchWarning =
  | 'windows-full-access'
  | 'version-unknown'
  | 'legacy-settings'
  | 'config-elsewhere'
  | 'credentials-unconfirmed'
  | 'codex-auth-unconfirmed'
  | 'agy-auth-unconfirmed';
export interface RuntimeLaunchCheck {
  block?: LaunchBlock;
  warnings: LaunchWarning[];
  nodes: string[];
  enhanced: boolean;
}

export interface LaunchCheck {
  block?: LaunchBlock;
  warnings: LaunchWarning[];
  /** 本次检查的节点运行时（ADR-032 / ADR-040）；图工坊恒为 dsh */
  runtime: RuntimeId;
  runtimes?: RuntimeId[];
  runtimeChecks?: Partial<Record<RuntimeId, RuntimeLaunchCheck>>;
  modelWarnings?: string[];
  customHome?: string;
  customPresets?: string;
  customDshHome?: string;
  /** 含图片时的节点视觉能力预检；缺席 = 本次未请求或旧服务端不提供。 */
  inputVision?: InputVisionCheck;
}

interface CheckOptions {
  home: string;
  presetsDir?: string;
  bundledDir?: string;
  dshHome?: string;
  pathEnv?: string;
  studio?: boolean;
  graph?: string;
  allowFile?: boolean;
  runtime?: RuntimeId;
  params?: NodeParamSet;
  enforceRuntimeVersion?: boolean;
}

export function launchGraphSource(opts: CheckOptions): { file: string; text: string } {
  const ref = opts.graph || 'compose';
  const file = opts.allowFile && opts.graph && existsSync(ref) ? ref : resolveGraphFile(ref, [
    { dir: registeredGraphDir(opts.home), source: 'registered' },
    { dir: builtinGraphDir(), source: 'builtin' },
  ]).file;
  return { file, text: readFileSync(file, 'utf8') };
}

function checkTemplates(opts: CheckOptions, refs: PresetRef[]): LaunchBlock | undefined {
  const dir = opts.presetsDir ?? join(opts.home, 'presets');
  let registry: Registry;
  try {
    registry = loadRegistry(dir, opts.bundledDir);
  } catch {
    return { kind: 'registry-unreadable' };
  }
  // 图工坊直接用构图模板，不经过任务图解析。
  if (opts.studio) {
    const composerDir = registry.dirs.get('composer');
    if (composerDir === undefined) return { kind: 'preset-missing', preset: 'composer', bundled: false };
    return missingNodePatch(composerDir)
      ? { kind: 'patch-missing', preset: 'composer', bundled: registry.sources.get('composer') === 'bundled' }
      : undefined;
  }
  for (const ref of refs) {
    const { spec, problem } = resolvePreset(registry, ref);
    const kind = problem ?? (missingNodePatch(registry.presetDir(ref.id)) ? 'patch-missing' : undefined);
    if (kind) {
      // 随包 id 不会再缺（随包永远在场）；bundled 只标「该 id 由随包供给」，定制副本坏形 bundled=false
      return { kind, preset: ref.raw, bundled: registry.sources.get(ref.id) === 'bundled' };
    }
  }
  return undefined;
}

/** 与 doctor 一样只检查文件；不可将 profile 内容或密钥返回浏览器。 */
export function checkLaunch(opts: CheckOptions): LaunchCheck {
  // 图工坊（studio）是 dsh 专属会话机制（ADR-013），运行时恒为 dsh
  const runtime: RuntimeId = opts.studio ? 'dsh' : (opts.runtime ?? 'dsh');
  const home = opts.dshHome ?? dshHome();
  const result: LaunchCheck = { warnings: [], runtime };
  if (opts.dshHome !== undefined || process.env.DSH_HOME) result.customDshHome = resolve(home);
  if (resolve(opts.home) !== resolve(defaultHome())) result.customHome = resolve(opts.home);
  if (opts.presetsDir !== undefined) result.customPresets = resolve(opts.presetsDir);
  let nodes: { name: string }[] = [];
  let refs: PresetRef[] = [];
  if (!opts.studio) {
    try {
      const graph = parseGraph(launchGraphSource(opts).text);
      nodes = Object.keys(graph.nodes).map(name => ({ name }));
      refs = Object.values(graph.nodes).map(n => n.preset);
    } catch {
      return { ...result, block: { kind: 'graph-unavailable' } };
    }
  }

  const runtimes = involvedRuntimes(opts.studio ? null : { nodes }, runtime, opts.params);
  const runtimeChecks: Partial<Record<RuntimeId, RuntimeLaunchCheck>> = {};
  for (const id of runtimes) {
    const names = nodes.filter(n => effectiveNodeRuntime(runtime, opts.params, n.name) === id).map(n => n.name);
    runtimeChecks[id] = checkRuntime(id, names, opts, home);
  }
  result.runtimes = runtimes;
  result.runtimeChecks = runtimeChecks;
  result.warnings = [...new Set(runtimes.flatMap(id => runtimeChecks[id]!.warnings))];
  result.block = runtimes.map(id => runtimeChecks[id]!.block).find(block => block !== undefined)
    ?? checkTemplates(opts, refs);
  return result;
}

function checkRuntime(runtime: RuntimeId, nodes: string[], opts: CheckOptions, home: string): RuntimeLaunchCheck {
  const probe = getRuntime(runtime).probe({ pathEnv: opts.pathEnv, dshHome: opts.dshHome });
  const result: RuntimeLaunchCheck = { nodes, warnings: [], enhanced: probe.enhanced };
  if (!probe.installed) {
    result.block = runtime === 'dsh' ? { kind: 'dsh-missing' } : { kind: 'runtime-missing', runtime };
    return result;
  }
  if (runtime === 'codex') {
    if (probe.version === null) result.warnings.push('version-unknown');
    if (!codexLoggedIn(opts.pathEnv)) result.warnings.push('codex-auth-unconfirmed');
    return result;
  }
  if (runtime === 'agy') {
    if (probe.version === null) result.warnings.push('version-unknown');
    if (!agyLoggedIn(opts.pathEnv)) result.warnings.push('agy-auth-unconfirmed');
    return result;
  }
  const ver = dshVersionInfo(opts.pathEnv);
  if (ver && !ver.supported) return { ...result, block: { kind: 'version-unsupported', version: ver.version } };
  if (!ver && opts.enforceRuntimeVersion) return { ...result, block: { kind: 'dsh-version-unconfirmed' } };
  if (!opts.studio) {
    const issues = dshEnvIssues({ profilePatch: profilePatchPathIn(home), dshHomeDir: home }, ver);
    for (const issue of issues) {
      if (issue.kind !== 'version-unsupported') result.warnings.push(issue.kind);
    }
  }
  if (!credentialFile(home).present) result.warnings.push('credentials-unconfirmed');
  if (!ver) result.warnings.push('version-unknown');
  return result;
}
