import type { RuntimeId } from '../nodespec/runtime-id.ts';
import { budgetTokens } from '../scheduler/budget.ts';
import { fmtTokens } from '../scheduler/nodeevents.ts';

interface UsageBucket {
  total: string;
  totalTokens: number;
  covered: number;
  of: number;
}

interface UsageAccumulator {
  tokens: Record<string, number>;
  covered: number;
  of: number;
}

const accumulator = (): UsageAccumulator => ({ tokens: {}, covered: 0, of: 0 });

function include(bucket: UsageAccumulator, tokens?: Record<string, number>): void {
  bucket.of++;
  if (tokens === undefined) return;
  bucket.covered++;
  for (const key of ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
    bucket.tokens[key] = (bucket.tokens[key] ?? 0) + (tokens[key] ?? 0);
  }
}

function summarize(bucket: UsageAccumulator): UsageBucket {
  return {
    total: fmtTokens(bucket.tokens), totalTokens: budgetTokens(bucket.tokens),
    covered: bucket.covered, of: bucket.of,
  };
}

export function summarizeUsage(
  insts: Iterable<{ runtime?: RuntimeId; model?: string; usage?: { tokens: Record<string, number> } }>,
  defaultRuntime: RuntimeId,
) {
  const total = accumulator();
  const runtimes = new Map<RuntimeId, { usage: UsageAccumulator; models: Map<string | null, UsageAccumulator> }>();
  for (const inst of insts) {
    include(total, inst.usage?.tokens);
    // Pending instances count toward overall coverage, but have no dispatch attribution yet.
    if (inst.runtime === undefined && inst.usage === undefined) continue;
    const runtime = inst.runtime ?? defaultRuntime;
    let group = runtimes.get(runtime);
    if (!group) {
      group = { usage: accumulator(), models: new Map() };
      runtimes.set(runtime, group);
    }
    const model = inst.model ?? null;
    let modelUsage = group.models.get(model);
    if (!modelUsage) {
      modelUsage = accumulator();
      group.models.set(model, modelUsage);
    }
    include(group.usage, inst.usage?.tokens);
    include(modelUsage, inst.usage?.tokens);
  }
  return {
    ...summarize(total),
    byRuntime: [...runtimes].map(([runtime, group]) => ({ runtime, ...summarize(group.usage) })),
    byModel: [...runtimes].flatMap(([runtime, group]) =>
      [...group.models].map(([model, usage]) => ({ runtime, model, ...summarize(usage) }))),
  };
}

export const unrecordedModel = '默认模型 / 未记录';

export function usageBreakdownLines(usage: ReturnType<typeof summarizeUsage>): string[] {
  const lines: string[] = [];
  const line = (label: string, bucket: UsageBucket) =>
    `  ${label}  ${bucket.covered > 0 ? bucket.total : '未报告用量'}  覆盖 ${bucket.covered}/${bucket.of} 实例`;
  if (usage.byRuntime.length > 1) {
    lines.push(...usage.byRuntime.map(row => line(row.runtime, row)));
  }
  if (usage.byModel.length > 1) {
    lines.push(...usage.byModel.map(row => line(`${row.runtime} · ${row.model ?? unrecordedModel}`, row)));
  }
  return lines;
}
