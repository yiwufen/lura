/**
 * 节点运行时适配器（ADR-032）：preset 仍是唯一节点形态，运行时（harness）是 run 级执行基座。
 * 适配器只做三件事——探测（安装/版本/增强可用）、模型目录与思考深度词表（读侧与执行同源）、
 * 把 job 文本与模型/深度/沙箱映射为 NodeExecutable。调度、预算执法、事件折叠、契约登记、
 * 制品搬运全部复用，零分叉；不新增节点类型、图机制或事件类型。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { NodeExecutable } from '../scheduler/process.ts';
import { graphNodePermissionMode } from '../scheduler/process.ts';
import { realNodeExecutable } from '../scheduler/exec.ts';
import type { NodeSpec } from './schema.ts';
import {
  type ModelCatalog,
  catalogIds,
  readModelCatalog,
  resolveModelComposite,
  splitComposite,
  dshVersionInfo,
} from './dshmodels.ts';
import { agentBaseModel, REASONING_EFFORTS, writeNodeModelOverride } from './install.ts';
import { enhancedProfileReady } from './profile.ts';
import { readPresetPersona } from './persona.ts';
import {
  CODEX_PROVIDER,
  codexEfforts,
  codexInstalled,
  codexRunnerEntry,
  codexVersionInfo,
  readCodexModelCatalog,
} from './codexmodels.ts';
import {
  AGY_PROVIDER,
  agyEfforts,
  agyInstalled,
  agyRunnerEntry,
  agyVersionInfo,
  readAgyModelCatalog,
} from './agymodels.ts';
import { resolveExecutable } from '../pathenv.ts';
import { codexImageArgs } from '../../packages/codex-node-runner/src/input.ts';
import { agyHeadlessArgs } from '../../packages/agy-node-runner/src/bridge.ts';
import { INPUT_DIR } from '../task-input/contract.ts';
import { nativeInputImagePaths } from '../task-input/node.ts';

export const RUNTIME_IDS = ['dsh', 'codex', 'agy'] as const;
export type RuntimeId = (typeof RUNTIME_IDS)[number];

/** run 级运行时解析（缺省 dsh；未知值 fail-loud——不静默回落） */
export function parseRuntimeId(value: string | undefined): RuntimeId {
  if (value === undefined) return 'dsh';
  if (value === 'dsh' || value === 'codex' || value === 'agy') return value;
  throw new Error(`unknown runtime '${value}'（已知：${RUNTIME_IDS.join(', ')}）`);
}

export interface RuntimeProbe {
  id: RuntimeId;
  installed: boolean;
  version: string | null;
  /** dsh：版本窗口；codex / agy：无钉死窗口（可执行且版本可读 = true）；不可判定 = null */
  supported: boolean | null;
  /** 增强件在场（dsh = orchestra-node profile；codex / agy = 随包桥接） */
  enhanced: boolean;
}

export interface RuntimeExecutableOptions {
  /** 该 preset 的实际来源目录（注册表给：随包或用户目录，ADR-036） */
  presetDir: string;
  /** job 文本恒为单个 argv 元素（指针纪律） */
  jobText: string;
  /** 节点进程 cwd（本次物化的 worktree） */
  cwd: string;
  enhanced: boolean;
  /** 节点有效型号（复合 id，已按运行时目录解析）；undefined = 运行时目录的全局缺省档（适配器解析并显式钉住；
   *  目录无缺省 = 交运行时自身配置） */
  model?: string;
  effort?: string;
  /** 运行时私有装配目录（随 worktree GC 自清） */
  agentDir: string;
  /** Git 输出节点的额外写根（POSIX 沙箱用；Windows 全权限时省略） */
  workspace?: { spec: Pick<NodeSpec, 'outputs'>; repoDir: string };
}

export interface RuntimeExecutable {
  exe: NodeExecutable;
  env: Record<string, string>;
}

export interface RuntimeAdapter {
  readonly id: RuntimeId;
  probe(opts?: { pathEnv?: string }): RuntimeProbe;
  /** 思考深度值域（`--node-effort` 校验源） */
  efforts(): readonly string[];
  modelCatalog(): ModelCatalog;
  /** 运行时的缺省档（覆盖链末端，spawn 时显式钉住；型号缺席 = 运行时自身配置缺省） */
  baseModel(): { provider: string; model: string; reasoningEffort?: string };
  executable(opts: RuntimeExecutableOptions): RuntimeExecutable;
}

const dshRuntime: RuntimeAdapter = {
  id: 'dsh',
  probe: ({ pathEnv } = {}) => {
    const installed = resolveExecutable('dsh', { pathEnv }) !== null;
    const ver = dshVersionInfo(pathEnv);
    return {
      id: 'dsh',
      installed,
      version: ver?.version ?? null,
      supported: ver?.supported ?? null,
      enhanced: enhancedProfileReady(),
    };
  },
  efforts: () => REASONING_EFFORTS,
  modelCatalog: () => readModelCatalog(),
  baseModel: () => {
    const base = agentBaseModel();
    const { reasoningEffort } = base;
    return {
      provider: base.provider,
      model: base.model,
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    };
  },
  executable: (o) => {
    // ADR-016/025：spawn 期恒生成 agent-default-model 单 entry patch（无覆盖 = base 档原样）
    const overridePatch = writeNodeModelOverride(o.agentDir, {
      ...(o.model !== undefined ? { model: o.model } : {}),
      ...(o.effort !== undefined ? { effort: o.effort } : {}),
    });
    const permissionMode = graphNodePermissionMode();
    return {
      exe: realNodeExecutable({
        presetDir: o.presetDir,
        jobText: o.jobText,
        profile: o.enhanced ? 'orchestra-node' : 'headless',
        overridePatch,
        workspace: o.workspace,
      }),
      // ORCH_NODE 恒注入（防递归闸 1，implementation §10.2）；权限只在真实节点子进程环境设置
      env: { ORCH_NODE: '1', ...(permissionMode ? { DSH_PERMISSION_MODE: permissionMode } : {}) },
    };
  },
};

/** codex 全局缺省档的型号段：`model/list` 的 isDefault——发起期能力校验、`models` 标注与节点 spawn 三处同一事实源；
 *  目录不可读或无 isDefault = undefined（诚实省略，交宿主自身配置） */
function codexDefaultModelId(): string | undefined {
  return readCodexModelCatalog().groups.find((g) => g.provider === CODEX_PROVIDER)?.models.find((m) => m.isDefault)?.id;
}

const codexRuntime: RuntimeAdapter = {
  id: 'codex',
  probe: ({ pathEnv } = {}) => {
    const installed = codexInstalled(pathEnv);
    const ver = installed ? codexVersionInfo(pathEnv) : null;
    return {
      id: 'codex',
      installed,
      version: ver?.version ?? null,
      supported: installed ? ver !== null : false,
      enhanced: existsSync(codexRunnerEntry('runner')),
    };
  },
  efforts: () => codexEfforts(),
  modelCatalog: () => readCodexModelCatalog(),
  baseModel: () => ({ provider: CODEX_PROVIDER, model: codexDefaultModelId() ?? '' }),
  executable: (o) => {
    // run 覆盖已由 loop 解析成复合 id；codex 运行时只认 codex provider（他域型号 = 配置错误，fail-loud）
    const split = o.model === undefined ? null : splitComposite(o.model);
    if (o.model !== undefined && split === null) {
      throw new Error(`codex 运行时：型号 '${o.model}' 须为 <provider>/<型号> 复合形态`);
    }
    if (split !== null && split[0] !== CODEX_PROVIDER) {
      throw new Error(
        `codex 运行时不提供 provider '${split[0]}'（型号 '${o.model}'）——请改选 codex/<型号> 或用 --node-model 覆盖`,
      );
    }
    // 覆盖链末端（ADR-016 决策 4 / ADR-032 修订三）：无覆盖 = 运行时目录的全局缺省档，由适配器解析并显式钉住，
    // 与发起期能力校验同一事实源；不把缺省解析委托给宿主进程去读自身配置（~/.codex/config.toml 可被外部工具
    // 随时改写，委托即「Lura 展示并校验的型号」与「宿主执行的型号」分叉）。目录不可读 = 诚实省略。
    const model = split?.[1] ?? codexDefaultModelId();
    const persona = readPresetPersona(o.presetDir);
    // Windows 与 ADR-031 修订一同理：多写根在当前执行器下不可用，统一全权限
    const sandbox = graphNodePermissionMode() ?? 'workspace-write';
    if (o.enhanced) {
      // 适配器完整拥有 ORCH_CODEX_*：未设项显式置空串（runner 的 env() 视为缺席），不从父进程环境继承——
      // 继承面若带 ORCH_CODEX_MODEL / ORCH_CODEX_REPO_DIR，节点会跑在 Lura 未解析、未展示、未校验的型号或写根上
      return {
        exe: { file: process.execPath, args: [codexRunnerEntry('runner'), o.jobText] },
        env: {
          ORCH_NODE: '1',
          ORCH_CODEX_MODEL: model ?? '',
          ORCH_CODEX_EFFORT: o.effort ?? '',
          ORCH_CODEX_SANDBOX: sandbox,
          ORCH_CODEX_REPO_DIR: sandbox === 'workspace-write' ? (o.workspace?.repoDir ?? '') : '',
          ORCH_CODEX_PERSONA: persona ?? '',
        },
      };
    }
    // 不带 --ephemeral：会话由 Codex 落盘（ADR-032 修订四），与桥接路径同一口径
    const args = ['exec', '-C', o.cwd];
    if (sandbox === 'workspace-write' && o.workspace?.repoDir !== undefined) {
      args.push('--add-dir', o.workspace.repoDir, '-c', 'sandbox_workspace_write.network_access=true');
    }
    args.push('-s', sandbox);
    if (model !== undefined) args.push('-m', model);
    if (o.effort !== undefined) args.push('-c', `model_reasoning_effort=${o.effort}`);
    if (persona !== undefined) args.push('-c', `developer_instructions=${persona}`);
    const inputDir = join(o.cwd, INPUT_DIR);
    if (!o.enhanced && existsSync(join(inputDir, 'manifest.json'))) args.push(...codexImageArgs(inputDir));
    args.push('--skip-git-repo-check', o.jobText);
    return { exe: { file: 'codex', args }, env: { ORCH_NODE: '1' } };
  },
};

/** agy 全局缺省档的型号段：ACP 目录的 isDefault——发起期校验、`models` 与 spawn 同源；不可读 = undefined */
function agyDefaultModelId(): string | undefined {
  return readAgyModelCatalog().groups.find((g) => g.provider === AGY_PROVIDER)?.models.find((m) => m.isDefault)?.id;
}

const agyRuntime: RuntimeAdapter = {
  id: 'agy',
  probe: ({ pathEnv } = {}) => {
    const installed = agyInstalled(pathEnv);
    const ver = installed ? agyVersionInfo(pathEnv) : null;
    return {
      id: 'agy',
      installed,
      version: ver?.version ?? null,
      supported: installed ? ver !== null : false,
      enhanced: existsSync(agyRunnerEntry('runner')),
    };
  },
  efforts: () => agyEfforts(),
  modelCatalog: () => readAgyModelCatalog(),
  baseModel: () => ({ provider: AGY_PROVIDER, model: agyDefaultModelId() ?? '' }),
  executable: (o) => {
    const split = o.model === undefined ? null : splitComposite(o.model);
    if (o.model !== undefined && split === null) {
      throw new Error(`agy 运行时：型号 '${o.model}' 须为 <provider>/<型号> 复合形态`);
    }
    if (split !== null && split[0] !== AGY_PROVIDER) {
      throw new Error(
        `agy 运行时不提供 provider '${split[0]}'（型号 '${o.model}'）——请改选 agy/<型号> 或用 --node-model 覆盖`,
      );
    }
    const model = split?.[1] ?? agyDefaultModelId();
    const persona = readPresetPersona(o.presetDir);
    const sandbox = graphNodePermissionMode() ?? 'workspace-write';
    if (o.enhanced) {
      return {
        exe: { file: process.execPath, args: [agyRunnerEntry('runner'), o.jobText] },
        env: {
          ORCH_NODE: '1',
          ORCH_AGY_MODEL: model ?? '',
          ORCH_AGY_EFFORT: o.effort ?? '',
          ORCH_AGY_SANDBOX: sandbox,
          ORCH_AGY_REPO_DIR: sandbox === 'workspace-write' ? (o.workspace?.repoDir ?? '') : '',
          ORCH_AGY_PERSONA: persona ?? '',
        },
      };
    }
    const inputDir = join(o.cwd, INPUT_DIR);
    if (existsSync(join(inputDir, 'manifest.json')) && nativeInputImagePaths(inputDir).length > 0) {
      throw new Error('agy 黑盒模式无法确认图片已送达模型；请确认 agy 桥接可用（不要带 --no-plugin），或移除图片附件');
    }
    const args = agyHeadlessArgs({
      jobText: o.jobText,
      sandbox,
      repoDir: sandbox === 'workspace-write' ? o.workspace?.repoDir : undefined,
      model,
      effort: o.effort,
      persona,
    });
    return { exe: { file: 'agy', args }, env: { ORCH_NODE: '1' } };
  },
};

const RUNTIMES: Record<RuntimeId, RuntimeAdapter> = { dsh: dshRuntime, codex: codexRuntime, agy: agyRuntime };

export function getRuntime(id: RuntimeId): RuntimeAdapter {
  return RUNTIMES[id];
}

/** 黑盒路径能否原样把图片送给模型（ADR-039 / ADR-040）：codex exec 有 --image；dsh 与 agy -p 不支持 */
export function runtimeSupportsBlackboxImages(id: RuntimeId): boolean {
  return id === 'codex';
}

/** 发起期能力拦截（ADR-016 修订四的运行时对偶）：needs-vision 节点的有效型号须有 image 声明 */
export function runtimeModelIds(runtime: RuntimeId): string[] {
  return catalogIds(getRuntime(runtime).modelCatalog());
}

/** 型号解析到运行时目录（裸 id → provider；复合原样）——读侧与 spawn 同源 */
export function resolveRuntimeModel(runtime: RuntimeId, model: string): string {
  const adapter = getRuntime(runtime);
  return resolveModelComposite(model, adapter.modelCatalog(), adapter.baseModel().provider);
}

/** 读侧：运行时全局缺省档的人读形态（models/doctor 展示；无缺省 = 空串） */
export function runtimeBaseModelLabel(runtime: RuntimeId): string {
  const b = getRuntime(runtime).baseModel();
  return `${b.provider}/${b.model}${b.reasoningEffort !== undefined ? ` (${b.reasoningEffort})` : ''}`;
}

