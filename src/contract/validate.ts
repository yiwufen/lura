import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../repo/git.ts';
import { INPUT_DIR } from '../task-input/contract.ts';
import type { NodeSpec, OutputConvention } from '../nodespec/schema.ts';

/**
 * 收集时契约验证（roadmap T2.3，design §8.4 第②步 / implementation §6.6）：
 * 输出存在性、git 信道非空 diff、证据伴随、verdict 产物 schema——全部确定性检查，零 token。
 */

/** file 输出满足性（design §13.1 v6 增补）：单文件 = 路径存在；multiple = 目录存在、
 *  顶层仅常规文件（子目录 = 未声明的嵌套内容）且 ≥1 个 */
function fileOutputProblems(o: OutputConvention, worktree: string): string[] {
  const p = o.path as string;
  if (!o.multiple) {
    return existsSync(join(worktree, p)) ? [] : [`expected file missing at ${p}`];
  }
  const dir = join(worktree, p);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return [`expected directory missing at ${p}`];
  }
  const items = readdirSync(dir);
  const sub = items.find((n) => statSync(join(dir, n)).isDirectory());
  if (sub !== undefined) {
    return [`directory ${p} must contain only regular files (subdirectory '${sub}' present)`];
  }
  return items.length > 0 ? [] : [`directory ${p} is empty (multiple output requires at least one file)`];
}

/** 可选输出缺席判定（design §13.1 可选输出增补）：缺席合法，契约不判缺失 */
function optionalAbsent(o: OutputConvention, worktree: string): boolean {
  return o.optional === true && o.path !== undefined && !existsSync(join(worktree, o.path));
}

export interface ContractInput {
  spec: NodeSpec;
  worktree: string;
  /** git 信道：实例分支；无 git 输出时可为 null */
  branch: string | null;
  /** diff 对照端（调用方传 run 起点——传递面生产者携带上游变更即满足；design §8.4② 2026-09-06 修订） */
  baseCommit: string;
  /** 有 on:fail 路由指入时必填：verdict 载体输出名（implementation §6.8） */
  verdictOutput: string | null;
}

export interface ContractResult {
  ok: boolean;
  problems: string[];
  /** verdict 载体合法时给出结论；red = 路由事实（design §10.4），不是失败 */
  verdict: 'green' | 'red' | null;
}

export async function validateContract(repoDir: string, input: ContractInput): Promise<ContractResult> {
  const problems: string[] = [];
  const spec = input.spec;

  if (input.branch !== null) {
    const inputDiff = await git(['diff', '--name-only', input.baseCommit, input.branch, '--', INPUT_DIR], {
      gitDir: repoDir,
    });
    if (inputDiff.split('\n').some((path) => path === INPUT_DIR || path.startsWith(`${INPUT_DIR}/`))) {
      problems.push(`user input: ${INPUT_DIR}/ must never be committed to a delivery branch`);
    }
  }

  for (const [name, o] of Object.entries(spec.outputs)) {
    if (o.channel === 'file') {
      if (!o.path) {
        problems.push(`outputs.${name}: file channel requires path`);
      } else if (!optionalAbsent(o, input.worktree)) {
        problems.push(...fileOutputProblems(o, input.worktree).map((m) => `outputs.${name}: ${m}`));
      }
    } else if (input.branch === null) {
      problems.push(`outputs.${name}: git channel requires the instance branch`);
    }
  }

  for (const [name, o] of Object.entries(spec.outputs)) {
    if (o.channel !== 'git' || input.branch === null) continue;
    const stat = await git(['diff', '--stat', input.baseCommit, input.branch], { gitDir: repoDir }).catch(() => null);
    if (stat === null || stat.trim().length === 0) {
      problems.push(`outputs.${name}: branch ${input.branch} has empty diff vs base ${input.baseCommit}`);
    }
  }

  for (const [type, rule] of Object.entries(spec.evidence)) {
    const target = spec.outputs[rule.requires];
    if (!target) {
      problems.push(`evidence.${type}: requires '${rule.requires}' which is not an output`);
    } else if (target.channel === 'file' && target.path) {
      // 主制品是可选输出且缺席时，伴随要求不成立（design §13.1 可选输出增补）
      const main = spec.outputs[type];
      if (main !== undefined && optionalAbsent(main, input.worktree)) continue;
      problems.push(
        ...fileOutputProblems(target, input.worktree).map((m) => `evidence.${type}: companion '${rule.requires}' ${m}`),
      );
    }
  }

  let verdict: 'green' | 'red' | null = null;
  if (input.verdictOutput !== null) {
    const o = spec.outputs[input.verdictOutput];
    if (!o || o.channel !== 'file' || !o.path) {
      problems.push(`verdict: '${input.verdictOutput}' is not a file-channel output`);
    } else if (o.multiple) {
      problems.push(`verdict: '${input.verdictOutput}' must be a single-file output (multiple directory output cannot carry verdict)`);
    } else {
      const file = join(input.worktree, o.path);
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as { verdict?: unknown };
        if (parsed.verdict !== 'green' && parsed.verdict !== 'red') {
          problems.push(`verdict: ${o.path} must carry verdict ∈ {green, red}`);
        } else {
          verdict = parsed.verdict;
        }
      } catch {
        problems.push(`verdict: ${o.path} is not parseable JSON with a verdict field`);
      }
    }
  }

  return { ok: problems.length === 0, problems, verdict };
}
