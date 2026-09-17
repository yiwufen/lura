/**
 * 路径与 spawn 词汇收口点（docs/platform-adaptation.md P0/刀 C；ADR-020）：PATH 解析、
 * file URL 转换、可执行解析与 spawn 方言的唯一居所。平台差异（path.delimiter、PATHEXT、
 * .cmd/.bat 的 cmd.exe 包装）只允许出现在本文件——调用方手写 split(':') 或直接 spawn
 * .cmd 即跑偏。解析函数纯参数化（platform/pathEnv/pathExt 可注入），双平台语义同测。
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** PATH 环境变量 → 非空目录列表（分隔符按平台取 path.delimiter） */
export function pathEntries(pathEnv?: string): string[] {
  return (pathEnv ?? process.env.PATH ?? '').split(delimiter).filter((d) => d.length > 0);
}

/** 名字在 PATH 上的首个目录（join(dir, name) 存在）；找不到 = null */
export function firstOnPath(name: string, pathEnv?: string): string | null {
  for (const dir of pathEntries(pathEnv)) {
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** file:// URL → 本地路径（标准 API，正确解码百分号编码）；非 file:// 原样返回；
 *  坏形（如非法 host，标准 API 会抛）退回剥前缀，维持既有行为 */
export function filePathOf(raw: string): string {
  if (!raw.startsWith('file://')) return raw;
  try {
    return fileURLToPath(raw);
  } catch {
    return raw.slice('file://'.length);
  }
}

export interface ResolveOpts {
  platform?: NodeJS.Platform;
  pathEnv?: string;
  /** win32 可执行扩展名序列（';' 分隔，即 PATHEXT）；缺省 '.COM;.EXE;.BAT;.CMD' */
  pathExt?: string;
}

const WIN_SCRIPT_EXT = new Set(['.cmd', '.bat']);
const WIN_EXEC_EXT = new Set(['.com', '.exe', '.cmd', '.bat']);
const WIN_EXTS_DEFAULT = '.COM;.EXE;.BAT;.CMD';

function hasDirComponent(name: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? /[\\/]/.test(name) : name.includes('/');
}

/**
 * 可执行名 → 绝对路径。含目录成分的名字视为显式路径自负（存在性校验后原样返回）；
 * 裸名按 PATH 解析——POSIX 逐目录找 join(dir, name)；win32 对无后缀名按 PATHEXT 序列
 * 展开逐目录查找（自带可执行后缀则单名查找），末位裸名兜底。分隔符按 platform 参数
 * 取（与宿主解耦，双平台语义任意宿主同测）。解析不到 = null，调用方保持既有错误面
 * （spawn 诚实失败），不静默换语义。
 */
export function resolveExecutable(name: string, opts?: ResolveOpts): string | null {
  const platform = opts?.platform ?? process.platform;
  if (hasDirComponent(name, platform)) return existsSync(name) ? name : null;
  const sep = platform === 'win32' ? ';' : ':';
  const dirs = (opts?.pathEnv ?? process.env.PATH ?? '')
    .split(sep)
    .filter((d) => d.length > 0);
  const findSingle = (n: string): string | null => {
    for (const dir of dirs) {
      const p = join(dir, n);
      if (existsSync(p)) return p;
    }
    return null;
  };
  if (platform !== 'win32') {
    return findSingle(name);
  }
  const rawExt = extname(name).toLowerCase();
  if (WIN_EXEC_EXT.has(rawExt)) {
    return findSingle(name);
  }
  const exts = (opts?.pathExt ?? process.env.PATHEXT ?? WIN_EXTS_DEFAULT)
    .split(';')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  for (const dir of dirs) {
    for (const e of exts) {
      const p = join(dir, name + e);
      if (existsSync(p)) return p;
    }
  }
  // 裸名兜底（无扩展名可执行文件；win32 上能否执行由 spawn 诚实判定）
  return findSingle(name);
}

export interface SpawnPlan {
  file: string;
  args: string[];
  /** win32 .cmd/.bat 包装时置位——spawn/execFile 调用方必须透传（命令行拼装归本函数） */
  windowsVerbatimArguments?: boolean;
}

/**
 * npm 生成的 .cmd shim 实质是 `node <bin.js> %*`：从 shim 文本抽出目标 .js 绝对路径，
 * 供 spawnPlan 用 node 直启。抽取失败（非 npm 形态/目标不存在）→ null，走 cmd.exe 包装回落。
 * 直启消除 cmd 中间层——无控制台父（detached CLI）下 cmd 链会触发 Windows Terminal 的
 * console handoff 新窗口（CREATE_NO_WINDOW 拦不住孙辈分配，2026-09-12 实测），且白付 conhost 税。
 */
function tryResolveNpmShimNodeEntry(shimPath: string): string | null {
  try {
    const text = readFileSync(shimPath, 'utf8');
    const m = /"([^"]+\.js)"/.exec(text);
    if (m === null) return null;
    // npm shim 两种引用形态（余区首段均为分隔符）：内联 `%~dp0\...` 与变量 `%dp0%\...`
    // （CALL :find_dp0 的 SET dp0=%~dp0，值带尾反斜杠）——都归一为 shim 目录
    const target = m[1]!.replace(/^%(?:~dp0|dp0)%?/i, dirname(shimPath));
    if (existsSync(target)) return target;
    // existsSync 问的是真实文件系统、不随 platform 参数走：shim 文本按 win32 反斜杠书写，
    // 分隔符不认的宿主（platform 注入跑在 POSIX）看不到字面路径。win32 上原样必命中，此路空操作。
    const normalized = target.replace(/\\/g, '/');
    return existsSync(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

/**
 * spawn 方言：把（可执行名 + argv）解析为可直接 spawn 的形态。win32 上解析到 .cmd/.bat 时
 * 优先 node 直启（npm shim 抽取，见上）；抽取失败回落 `cmd.exe /d /c` 包装——Node 对脚本
 * shim 的无 shell spawn 恒 EINVAL（CVE-2024-27980 安全限制）。包装形态（实测钉死）：
 * verbatim 单参整行，外层一对引号供 cmd /c 规则 2 剥离，内层参数含空格或 cmd 元字符
 * （& ( ) ^ | < > ! "）时引号化——经 npm shim 型 cmd→node 转发的 argv 还原已全场景实测；
 * 参数含 % 走 cmd 变量展开，属已知边界（npm shim 透传同风险）。其余目标（含 .exe 与
 * POSIX 全部）原样透传。
 */
export function spawnPlan(file: string, args: readonly string[], opts?: ResolveOpts): SpawnPlan {
  const platform = opts?.platform ?? process.platform;
  if (platform !== 'win32') return { file, args: [...args] };
  const resolved = hasDirComponent(file, platform) ? file : (resolveExecutable(file, opts) ?? file);
  if (!WIN_SCRIPT_EXT.has(extname(resolved).toLowerCase())) {
    return { file: resolved, args: [...args] };
  }
  const direct = tryResolveNpmShimNodeEntry(resolved);
  if (direct !== null) {
    return { file: process.execPath, args: [direct, ...args] };
  }
  const q = (s: string): string => (s.length > 0 && !/[\s"&()^|<>%!]/.test(s) ? s : `"${s}"`);
  return {
    file: 'cmd.exe',
    args: ['/d', '/c', `"${[q(resolved), ...args.map(q)].join(' ')}"`],
    windowsVerbatimArguments: true,
  };
}

/**
 * PATH 上的可执行名 → 真实入口候选（PATH 优先序）：win32 解析到 .cmd/.bat 时 npm shim
 * 抽出的目标 .js 排在 shim 本体 realpath 之前——shim 是全局 bin 目录里的脚本副本，
 * 从它上溯不到所属包（POSIX npm bin 是符号链接，realpath 已落包内，两者天然互恰）。
 * 与 resolveExecutable 的首中即返不同：逐目录不短路，允许后续目录补命中——供
 * 「入口 → 所属包根」类消费（dshmodels.findDshPackageRoot）；解析不到 = 空数组。
 */
export function commandEntryCandidates(name: string, opts?: ResolveOpts): string[] {
  const platform = opts?.platform ?? process.platform;
  const sep = platform === 'win32' ? ';' : ':';
  const dirs = (opts?.pathEnv ?? process.env.PATH ?? '').split(sep).filter((d) => d.length > 0);
  const out: string[] = [];
  for (const dir of dirs) {
    const entry = resolveExecutable(name, { platform, pathEnv: dir, pathExt: opts?.pathExt });
    if (entry === null) continue;
    if (WIN_SCRIPT_EXT.has(extname(entry).toLowerCase())) {
      const direct = tryResolveNpmShimNodeEntry(entry);
      if (direct !== null) out.push(direct);
    }
    try {
      out.push(realpathSync(entry));
    } catch {
      // 竞态消失：跳过该候选
    }
  }
  return out;
}
