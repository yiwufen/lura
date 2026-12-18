import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { builtinGraphDir, registeredGraphDir, resolveGraphFile } from '../graph/resolve.ts';
import { parseGraph, type PresetRef } from '../graph/schema.ts';
import { resolvePreset } from '../graph/validate.ts';
import { dshEnvIssues, dshVersionInfo, knownGitSandboxLimit, profilePatchPathIn, type DshVersionInfo } from '../nodespec/dshmodels.ts';
import { needsGitOutput } from '../scheduler/exec.ts';
import { defaultWindowsDshEntry } from '../scheduler/process.ts';
import { missingNodePatch, nodePatchPath, repoPresetsDir } from '../nodespec/install.ts';
import { credentialFile, dshHome } from '../nodespec/profile.ts';
import { loadRegistry, type Registry } from '../nodespec/registry.ts';
import { firstOnPath, resolveExecutable } from '../pathenv.ts';
import { defaultHome } from '../repo/project.ts';

export type LaunchBlock =
  | { kind: 'dsh-missing' }
  | { kind: 'graph-unavailable' }
  | { kind: 'registry-unreadable' }
  | { kind: 'version-unsupported'; version: string }
  | { kind: 'preset-missing' | 'preset-version' | 'patch-missing'; preset: string; bundled: boolean };
export type LaunchWarning = 'git-default-limit' | 'planned-git-limit' | 'version-unknown' | 'legacy-settings' | 'config-elsewhere' | 'credentials-unconfirmed';
export interface LaunchCheck {
  block?: LaunchBlock;
  warnings: LaunchWarning[];
  customHome?: string;
  customPresets?: string;
  customDshHome?: string;
}

interface CheckOptions {
  home: string;
  presetsDir?: string;
  dshHome?: string;
  pathEnv?: string;
  studio?: boolean;
  graph?: string;
  allowFile?: boolean;
}

function requiredPresets(opts: CheckOptions): PresetRef[] {
  const ref = opts.graph || 'compose';
  const file = opts.allowFile && opts.graph && existsSync(ref) ? ref : resolveGraphFile(ref, [
    { dir: registeredGraphDir(opts.home), source: 'registered' },
    { dir: builtinGraphDir(), source: 'builtin' },
  ]).file;
  return Object.values(parseGraph(readFileSync(file, 'utf8')).nodes).map(n => n.preset);
}

function checkTemplates(opts: CheckOptions, ver: DshVersionInfo | null, warnings: LaunchWarning[]): LaunchBlock | undefined {
  const dir = opts.presetsDir ?? join(opts.home, 'presets');
  let registry: Registry;
  try {
    registry = loadRegistry(dir);
  } catch {
    return { kind: 'registry-unreadable' };
  }
  // 图工坊直接用构图模板，不经过任务图解析。
  if (opts.studio) {
    return missingNodePatch(dir, 'composer') ? { kind: 'patch-missing', preset: 'composer', bundled: true } : undefined;
  }
  let refs: PresetRef[];
  try {
    refs = requiredPresets(opts);
  } catch {
    return { kind: 'graph-unavailable' };
  }
  let git = false;
  let planning = false;
  for (const ref of refs) {
    const { spec, problem } = resolvePreset(registry, ref);
    if (spec?.environment.requires.includes('dsh') && !firstOnPath('dsh', opts.pathEnv)) {
      return { kind: 'dsh-missing' };
    }
    if (spec) {
      git ||= needsGitOutput(spec);
      planning ||= spec.produces.includes('graph');
    }
    const kind = problem ?? (missingNodePatch(dir, ref.id) ? 'patch-missing' : undefined);
    if (kind) {
      const bundled = existsSync(join(repoPresetsDir(), ref.id, 'node-spec.yml'));
      return { kind, preset: ref.raw, bundled };
    }
  }
  if ((git || planning) && knownGitSandboxLimit(ver, defaultWindowsDshEntry(opts.pathEnv),
    opts.dshHome ?? dshHome(), refs.map(ref => nodePatchPath(dir, ref.id)))) {
    warnings.push(git ? 'git-default-limit' : 'planned-git-limit');
  }
}

/** 与 doctor 一样只检查文件；不可将 profile 内容或密钥返回浏览器。 */
export function checkLaunch(opts: CheckOptions): LaunchCheck {
  const home = opts.dshHome ?? dshHome();
  const result: LaunchCheck = { warnings: [] };
  if (opts.dshHome !== undefined || process.env.DSH_HOME) result.customDshHome = resolve(home);
  if (resolve(opts.home) !== resolve(defaultHome())) result.customHome = resolve(opts.home);
  if (opts.presetsDir !== undefined) result.customPresets = resolve(opts.presetsDir);
  if (!resolveExecutable('dsh', { pathEnv: opts.pathEnv })) return { ...result, block: { kind: 'dsh-missing' } };
  const ver = dshVersionInfo(opts.pathEnv);
  if (ver && !ver.supported) return { ...result, block: { kind: 'version-unsupported', version: ver.version } };
  const block = checkTemplates(opts, ver, result.warnings);
  if (block) return { ...result, block };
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
