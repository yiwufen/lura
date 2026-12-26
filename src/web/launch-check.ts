import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { builtinGraphDir, registeredGraphDir, resolveGraphFile } from '../graph/resolve.ts';
import { parseGraph, type PresetRef } from '../graph/schema.ts';
import { resolvePreset } from '../graph/validate.ts';
import { dshEnvIssues, dshVersionInfo, profilePatchPathIn } from '../nodespec/dshmodels.ts';
import { missingNodePatch } from '../nodespec/install.ts';
import { credentialFile, dshHome } from '../nodespec/profile.ts';
import { loadRegistry, type Registry } from '../nodespec/registry.ts';
import { resolveExecutable } from '../pathenv.ts';
import { defaultHome } from '../repo/project.ts';
import { codexInstalled, codexLoggedIn, codexVersionInfo } from '../nodespec/codexmodels.ts';
import { agyInstalled, agyLoggedIn, agyVersionInfo } from '../nodespec/agymodels.ts';
import type { RuntimeId } from '../nodespec/runtime.ts';
import type { InputVisionCheck } from './input-vision.ts';

export type LaunchBlock =
  | { kind: 'dsh-missing' }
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
export interface LaunchCheck {
  block?: LaunchBlock;
  warnings: LaunchWarning[];
  /** 本次检查的节点运行时（ADR-032 / ADR-040）；图工坊恒为 dsh */
  runtime: RuntimeId;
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
}

function requiredPresets(opts: CheckOptions): PresetRef[] {
  const ref = opts.graph || 'compose';
  const file = opts.allowFile && opts.graph && existsSync(ref) ? ref : resolveGraphFile(ref, [
    { dir: registeredGraphDir(opts.home), source: 'registered' },
    { dir: builtinGraphDir(), source: 'builtin' },
  ]).file;
  return Object.values(parseGraph(readFileSync(file, 'utf8')).nodes).map(n => n.preset);
}

function checkTemplates(opts: CheckOptions): LaunchBlock | undefined {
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
  let refs: PresetRef[];
  try {
    refs = requiredPresets(opts);
  } catch {
    return { kind: 'graph-unavailable' };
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
  if (runtime === 'codex') {
    if (!codexInstalled(opts.pathEnv)) return { ...result, block: { kind: 'runtime-missing', runtime: 'codex' } };
  } else if (runtime === 'agy') {
    if (!agyInstalled(opts.pathEnv)) return { ...result, block: { kind: 'runtime-missing', runtime: 'agy' } };
  } else {
    if (!resolveExecutable('dsh', { pathEnv: opts.pathEnv })) return { ...result, block: { kind: 'dsh-missing' } };
    const ver = dshVersionInfo(opts.pathEnv);
    if (ver && !ver.supported) return { ...result, block: { kind: 'version-unsupported', version: ver.version } };
  }
  const block = checkTemplates(opts);
  if (block) return { ...result, block };
  if (runtime === 'codex') {
    // studio 恒 dsh，不会走到这里；登录态只作发起处提示（不读密钥、不代登录）；
    // 版本不可读与 CLI checkRealAssets 同口径告警
    if (codexVersionInfo(opts.pathEnv) === null) result.warnings.push('version-unknown');
    if (!codexLoggedIn(opts.pathEnv)) result.warnings.push('codex-auth-unconfirmed');
    return result;
  }
  if (runtime === 'agy') {
    if (agyVersionInfo(opts.pathEnv) === null) result.warnings.push('version-unknown');
    if (!agyLoggedIn(opts.pathEnv)) result.warnings.push('agy-auth-unconfirmed');
    return result;
  }
  const ver = dshVersionInfo(opts.pathEnv);
  if (!opts.studio) {
    const issues = dshEnvIssues({ profilePatch: profilePatchPathIn(home), dshHomeDir: home }, ver);
    for (const issue of issues) {
      if (issue.kind !== 'version-unsupported') result.warnings.push(issue.kind);
    }
  }
  // 凭据与版本可判定性对 studio（dsh 会话）同样成立——与运行时拆分前的口径一致
  if (!credentialFile(home).present) result.warnings.push('credentials-unconfirmed');
  if (!ver) result.warnings.push('version-unknown');
  return result;
}
