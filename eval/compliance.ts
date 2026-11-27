/**
 * ADR-027 字段遵从度（机械读、零 token）：判据对账纪律落地后，各制品应带的固定节与字段到底出场了没有。
 * 只认字面：规格的「任务原文对账表」「歧义与假设」，验证报告的 `reservations` / `unverified`，
 * 思路制品的「歧义解读」「已知限制」。出场不等于内容可靠——遵从度只回答「带没带」。
 */
export interface ComplianceInput {
  spec: string | null;
  /** 验证节点的 test-report.json 原文 */
  reports: readonly string[];
  /** 生产者节点的思路制品（approach.md）原文 */
  approaches: readonly string[];
}

export interface Compliance {
  /** 规格带任务原文对账表；没有规格为 null */
  specTable: boolean | null;
  /** 规格带歧义与假设节 */
  specAmbiguity: boolean | null;
  /** 每份验证报告都带 reservations 与 unverified 两个字段（空数组也算带）；没有报告为 null */
  reportFields: boolean | null;
  /** 每份思路制品都带歧义解读与已知限制；没有思路制品为 null */
  approachSections: boolean | null;
}

export function complianceOf(input: ComplianceInput): Compliance {
  const spec = input.spec;
  return {
    specTable: spec === null ? null : /对账表/.test(spec),
    specAmbiguity: spec === null ? null : /歧义与假设/.test(spec),
    reportFields:
      input.reports.length === 0
        ? null
        : input.reports.every((text) => {
            try {
              const report = JSON.parse(text) as Record<string, unknown>;
              return 'reservations' in report && 'unverified' in report;
            } catch {
              return false;
            }
          }),
    approachSections:
      input.approaches.length === 0 ? null : input.approaches.every((text) => /歧义解读/.test(text) && /已知限制/.test(text)),
  };
}
