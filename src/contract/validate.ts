import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../repo/git.ts';
import type { NodeSpec } from '../nodespec/schema.ts';

/**
 * 收集时契约验证（roadmap T2.3，design §8.4 第②步 / implementation §6.6 第三行）：
 * 输出存在性、git 信道非空 diff、证据伴随、verdict 产物 schema——全部确定性检查，零 token。
 */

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

  for (const [name, o] of Object.entries(spec.outputs)) {
    if (o.channel === 'file') {
      if (!o.path) {
        problems.push(`outputs.${name}: file channel requires path`);
      } else if (!existsSync(join(input.worktree, o.path))) {
        problems.push(`outputs.${name}: expected file missing at ${o.path}`);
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
    } else if (target.channel === 'file' && target.path && !existsSync(join(input.worktree, target.path))) {
      problems.push(`evidence.${type}: companion '${rule.requires}' missing at ${target.path}`);
    }
  }

  let verdict: 'green' | 'red' | null = null;
  if (input.verdictOutput !== null) {
    const o = spec.outputs[input.verdictOutput];
    if (!o || o.channel !== 'file' || !o.path) {
      problems.push(`verdict: '${input.verdictOutput}' is not a file-channel output`);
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
