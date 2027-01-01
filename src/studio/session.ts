/**
 * 构图会话机制层（M22，ADR-013）：每轮一次受管 headless 进程（或 FAKE 桩），cwd=`<home>/studio/<id>/`。
 * 状态 = 产物文件（.dsh-outputs/graph.yml——验证同一 loadGraph 无豁免）+ 会话档（dsh/桩自写，
 * 每轮一档）；轮次号从档数推导，用户消息历史从档拼接——磁盘零额外状态文件。
 * 上下文机械重组（决策 2）：首条 = composer 完成标准 + roster/可用图素材面 + 机器事实
 * （事实行渲染复用 job/compose.ts 单一实现，与 run 侧同一段行文——ADR-010 2026-09-19 增补）；
 * 后续轮 = 现状事实（图工件原文 + 上轮验证结果）+ 用户消息——事实注入非指令打回。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadGraph } from '../graph/loader.ts';
import { graphCatalog } from '../graph/resolve.ts';
import { graphCatalogLines, rosterEntries, rosterLines, type GraphCatalogEntry, type RosterEntry } from '../job/compose.ts';
import { checkRuntimeTarget } from '../scheduler/params.ts';
import { realNodeExecutable } from '../scheduler/exec.ts';
import { escalateKill } from '../scheduler/process.ts';
import { spawnPlan } from '../pathenv.ts';
import { missingNodePatch } from '../nodespec/install.ts';
import { packageRoot } from '../pkgroot.ts';
import type { Registry } from '../nodespec/registry.ts';
import { listSessionArchives, dshSessionsDir } from '../web/dshsessions-io.ts';

export const STUDIO_ARTIFACT = '.dsh-outputs/graph.yml';
export const STUDIO_DECISION = '.dsh-outputs/routing-decision.json';

export function studioDir(home: string): string {
  return join(home, 'studio');
}

/** FAKE 桩档根（会话目录本地，dsh 同布局——读路径 listSessionArchives 换根复用；ADR-013 决策 6 修订） */
export function studioArchiveRoot(sessionDir: string): string {
  return join(sessionDir, '.dsh-sessions');
}

/** FAKE_STUDIO 桩入口（src/dist 双形态，镜像 loop.ts FAKE_SCRIPT 判别） */
export function studioFakeEntry(): string {
  return import.meta.filename.endsWith('.ts')
    ? join(packageRoot(), 'src', 'fake', 'studio.ts')
    : join(packageRoot(), 'dist', 'fake', 'studio.js');
}

export interface StudioTurnResult {
  turn: number;
  exitCode: number | null;
  timedOut: boolean;
  /** headless 契约：stdout = 末条 assistant 消息；失败时 stderr 供归因 */
  reply: string;
  stderr: string;
}

export interface StudioArtifact {
  present: boolean;
  valid: boolean;
  /** 验证失败 = loadGraph 错误原文（编号清单，呈现即打回面） */
  errors?: string;
  graphId?: string;
  decision?: unknown;
}

/** 读会话目录工件并过同一静态验证（无豁免）；decision 可选（能 parse 则带） */
export function readArtifact(dir: string, registry: Registry): StudioArtifact {
  const file = join(dir, STUDIO_ARTIFACT);
  if (!existsSync(file)) return { present: false, valid: false };
  const content = readFileSync(file, 'utf8');
  try {
    const g = loadGraph(content, registry, { ctx: file });
    let decision: unknown;
    try {
      decision = JSON.parse(readFileSync(join(dir, STUDIO_DECISION), 'utf8')) as unknown;
    } catch {
      // 决策记录缺失不拦图（可选制品）
    }
    return { present: true, valid: true, graphId: g.id, ...(decision !== undefined ? { decision } : {}) };
  } catch (e) {
    return { present: true, valid: false, errors: (e as Error).message };
  }
}

/** 每轮 task 文本组装（纯函数）：first = 人格完成标准 + 素材面（roster + 可用图）+ 机器事实；后续 = 现状事实 + 用户消息 */
export function buildTaskText(opts: {
  first: boolean;
  turn: number;
  userMessage: string;
  composerCompletion: string;
  roster: readonly RosterEntry[];
  catalog: readonly GraphCatalogEntry[];
  facts: string;
  currentGraph: string | null;
  lastValidation: string;
}): string {
  const lines: string[] = [`（构图会话第 ${opts.turn} 轮。工作目录即当前目录；图写 ${STUDIO_ARTIFACT}、决策记录写 ${STUDIO_DECISION}。）`];
  if (opts.first) {
    lines.push('', opts.composerCompletion, '', ...rosterLines(opts.roster), '', ...graphCatalogLines(opts.catalog));
    lines.push('', `机器事实（结构粒度决策的输入信号，权衡由你判断）：${opts.facts}`);
  } else {
    lines.push('', `当前图（${STUDIO_ARTIFACT}，维持现状即不动它）：`, opts.currentGraph ?? '（尚无）');
    lines.push('', `上轮静态验证：${opts.lastValidation}`);
  }
  lines.push('', `用户消息：${opts.userMessage}`);
  return `${lines.join('\n')}\n`;
}

export class StudioSession {
  readonly id: string;
  readonly dir: string;
  private readonly home: string;
  private readonly registry: Registry;
  private readonly sessionsDir: string;
  private readonly dshHome: string | undefined;
  private readonly fake: boolean;
  private readonly fakePlan: readonly string[];
  /** 轮内尝试计数（失败轮不落档 → 轮号不增；FAKE 桩按 attempt 区分首试/重试——fail 只首试触发） */
  private readonly attempts = new Map<number, number>();

  constructor(opts: {
    id: string;
    home: string;
    /** 注册表按 id 给 composer 的来源目录（随包或用户目录，ADR-036） */
    registry: Registry;
    /** $DSH_HOME 语义（真会话 spawn env 注入与真档读根）；缺省 ~/.dsh；FAKE 档与 DSH_HOME 无关（落会话目录本地） */
    dshHome?: string;
    fake: boolean;
    fakePlan?: readonly string[];
  }) {
    this.id = opts.id;
    this.home = opts.home;
    this.dir = join(studioDir(opts.home), opts.id);
    this.registry = opts.registry;
    this.dshHome = opts.dshHome;
    this.sessionsDir = dshSessionsDir(opts.dshHome);
    this.fake = opts.fake;
    this.fakePlan = opts.fakePlan ?? [];
    if (!this.fake) {
      // composer 随包自带；只有用户目录里不完整的定制副本才会缺 node.patch.yml
      const dir = this.registry.dirs.get('composer');
      const patch = dir === undefined ? undefined : missingNodePatch(dir);
      if (dir === undefined || patch !== undefined) {
        throw new Error(
          dir === undefined
            ? '真会话前置缺失（composer 不在注册表）——随包自带 composer，检查安装是否完整'
            : `真会话前置缺失（composer node.patch.yml：${patch}）——补齐该副本的 node.patch.yml，或删掉用户目录里的 composer 副本改用随包版本`,
        );
      }
    }
  }

  /** 已完成轮数 = 会话档档数（每轮一档；档缺失轮次归零——产物仍可读）。FAKE 档在会话目录本地根，真档在 dsh 会话根 */
  turns(): number {
    return listSessionArchives(studioArchiveRoot(this.dir), this.dir).length
      + listSessionArchives(this.sessionsDir, this.dir).length;
  }

  artifact(): StudioArtifact {
    return readArtifact(this.dir, this.registry);
  }

  /** 发一轮：组装 task → spawn 受管子进程（回合完成 = 进程退出）→ 回读工件验证 */
  async send(userMessage: string, opts: { timeoutMs?: number } = {}): Promise<StudioTurnResult & { artifact: StudioArtifact }> {
    if (!this.fake) checkRuntimeTarget('dsh', 'composer', { dshHome: this.dshHome });
    mkdirSync(this.dir, { recursive: true });
    const turn = this.turns() + 1;
    const prev = this.artifact();
    const spec = this.registry.specs.get('composer');
    const task = buildTaskText({
      first: turn === 1,
      turn,
      userMessage,
      ...(spec !== undefined ? { composerCompletion: spec.completion } : { composerCompletion: '（composer preset 未安装——完成标准缺失，按图 schema 自行约束）' }),
      roster: rosterEntries(this.registry),
      catalog: graphCatalog(this.home),
      facts: `本会话离线呈现，并发/内存/预算不设约束`,
      currentGraph: prev.present ? readFileSync(join(this.dir, STUDIO_ARTIFACT), 'utf8') : null,
      lastValidation: prev.present ? (prev.valid ? `通过（图 id ${prev.graphId}）` : `未通过：${prev.errors}`) : '（尚无产物）',
    });

    const result = await this.runProcess(task, turn, opts.timeoutMs ?? 1_800_000);
    return { ...result, artifact: this.artifact() };
  }

  private runProcess(task: string, turn: number, timeoutMs: number): Promise<StudioTurnResult> {
    // dshHome 显式注入时透传子进程（真会话读 settings/写档同根；FAKE 桩不读 DSH_HOME）
    const baseEnv = { ...process.env, ...(this.dshHome !== undefined ? { DSH_HOME: this.dshHome } : {}) };
    const attempt = (this.attempts.get(turn) ?? 0) + 1;
    this.attempts.set(turn, attempt);
    const exe = this.fake
      ? {
        file: process.execPath,
        args: [studioFakeEntry(), task],
        env: {
          ...baseEnv,
          FAKE_STUDIO_TURN: String(turn),
          FAKE_STUDIO_ATTEMPT: String(attempt),
          FAKE_STUDIO_PLAN: JSON.stringify(this.fakePlan),
        },
      }
      : (() => {
        const e = realNodeExecutable({ presetDir: this.registry.presetDir('composer'), jobText: task });
        return { file: e.file, args: e.args, env: baseEnv };
      })();
    return new Promise((resolve) => {
      const plan = spawnPlan(exe.file, exe.args);
      const child: ChildProcess = spawn(plan.file, plan.args, {
        cwd: this.dir,
        env: exe.env as NodeJS.ProcessEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      let out = '';
      let err = '';
      let timedOut = false;
      child.stdout?.on('data', (d: Buffer) => {
        out += d.toString('utf8');
      });
      child.stderr?.on('data', (d: Buffer) => {
        err += d.toString('utf8');
      });
      const timer = setTimeout(() => {
        timedOut = true;
        escalateKill(child);
      }, timeoutMs);
      child.on('error', (e: Error) => {
        clearTimeout(timer);
        resolve({ turn, exitCode: null, timedOut, reply: '', stderr: `spawn 失败：${e.message}` });
      });
      child.on('close', (code: number | null) => {
        clearTimeout(timer);
        resolve({ turn, exitCode: code, timedOut, reply: out.trim(), stderr: err.trim() });
      });
    });
  }
}

/** 新会话 id（时间序可读）；目录创建由首次 send 落（无轮次的空目录不呈现） */
export function newStudioSessionId(): string {
  return `st${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
