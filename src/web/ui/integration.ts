/**
 * 集成状态行（读面呈现推导）：Integration JSON → 徽章数组——纯函数零 DOM（node:test 可直接
 * 单测）。徽章语义 = 绿（已进）/ 蓝（在途或已物化）/ 红（已关闭）/ 琥珀（分歧需注意）/
 * 默认灰（未发生或未知）；判定来源与失败原因全走 title 悬停，不占版面。
 */
import type { Integration } from '../../repo/integration.ts';

export interface IntegrationChip {
  label: string;
  /** 徽章色类（b-green/b-blue/b-red/b-amber/''） */
  cls: string;
  /** 悬停全文：判定来源 / 失败原因 / 指引 */
  title: string;
  /** PR 链接（存在即可点开） */
  href?: string;
}

const ORIGIN_VIEW = '（origin 视角 = 项目源仓库）';

/**
 * 徽章按出口形态分发（ADR-018 同一探测驱动呈现）：有 origin = PR 工作流形态，只出远程组
 * （合入/推送/PR——本地 main 只是快进镜像，物化/合入对账对它无意义）；无 origin = 纯本地
 * 形态，只出本地组（origin/PR 概念对无 origin 副本不适用）；未探测（into 路径未知/探测在途）
 * = 全组照旧——远程组不依赖 into 恒可得，本地组唯一成员「本地未知」是指路徽章。
 */
function scopeChips(d: Integration, chips: IntegrationChip[], localChip: IntegrationChip, intoOrigin?: boolean | null): IntegrationChip[] {
  if (intoOrigin === true) return chips;
  if (intoOrigin === false) return [localChip];
  return [...chips, localChip];
}

/** 未探测到 origin 时只提供选副本、取分支等方向明确的操作。 */
export function deliveryAction(urlSource: boolean, origin: boolean | null, data: Integration | null, target: string) {
  if (urlSource || origin === true) {
    const pr = data?.origin.pr;
    if (pr && pr.state !== 'CLOSED') return 'view';
    return data?.origin.mergedIntoBase === 'yes' ? 'done' : 'pr';
  }
  if (origin === null) return 'choose';
  return data?.local?.target === target && data.local.mergedIntoBranch === 'yes' ? 'done' : 'merge';
}

export type ExitKind = 'fetch' | 'merge' | 'pr';
export function exitLabels(intoOrigin: boolean | null, target = 'main'): {
  label: Record<ExitKind, string>;
  pending: Record<ExitKind, string>;
} {
  if (intoOrigin === true) {
    return {
      label: { fetch: '只取分支到本地', merge: '检出测试分支', pr: '推送并开 PR' },
      pending: { fetch: '取回中…', merge: '检出中…', pr: '推送开 PR 中…' },
    };
  }
  return {
    label: { fetch: '只取分支到本地', merge: `合并进 ${target}`, pr: '推送并开 PR' },
    pending: { fetch: '取回中…', merge: '合并中…', pr: '推送开 PR 中…' },
  };
}

export function integrationChips(d: Integration, intoOrigin?: boolean | null): IntegrationChip[] {
  if (!d.present) return [];
  const originNotes = d.origin.notes.join('\n');
  const chips: IntegrationChip[] = [];

  // 合入 main：绿 = 已进（title 注明判定来源），灰 = 未进/未知
  if (d.origin.mergedIntoBase === 'yes') {
    chips.push({
      label: `已合入 ${d.base}`,
      cls: 'b-green',
      title:
        d.origin.mergedVia === 'pr'
          ? `判定来源：PR 已合并（平台权威事实，squash/rebase 合并也计入）\n基线：${d.base}${ORIGIN_VIEW}`
          : `mainline 已在 ${d.base} 历史内（git ancestry）${ORIGIN_VIEW}`,
    });
  } else if (d.origin.mergedIntoBase === 'no') {
    chips.push({
      label: `未合入 ${d.base}`,
      cls: '',
      title: `mainline 尚未出现在 ${d.base} 历史内${ORIGIN_VIEW}${originNotes !== '' ? `\n${originNotes}` : ''}`,
    });
  } else {
    chips.push({ label: '合入未知', cls: '', title: originNotes !== '' ? originNotes : `合入状态暂不可判定${ORIGIN_VIEW}` });
  }

  // 远程 / PR：PR 存在即权威（蕴含已推送）；无 PR 才看 ls-remote 兜底三态
  if (d.origin.pr !== null) {
    const pr = d.origin.pr;
    const word = pr.state === 'OPEN' ? 'open' : pr.state === 'MERGED' ? '已合并' : '已关闭';
    const cls = pr.state === 'OPEN' ? 'b-blue' : pr.state === 'MERGED' ? 'b-green' : 'b-red';
    chips.push({
      label: `PR #${pr.number} ${word}`,
      cls,
      title: `PR 状态来自 gh（远程权威）${pr.state === 'OPEN' ? '——分支已推送远程，等待合并' : ''}`,
      href: pr.url,
    });
  } else if (d.origin.pushed === 'yes') {
    chips.push({
      label: '已推送·未开 PR',
      cls: 'b-blue',
      title: '分支已在 origin，但 gh 未查到对应 PR——可能建 PR 失败或手动推送，可在 CLI 补开（gh pr create）或直接合并',
    });
  } else if (d.origin.pushed === 'no') {
    chips.push({
      label: '未推送',
      cls: '',
      title: `分支不在 origin${ORIGIN_VIEW}——推送只发生在显式 pr 出口（明示才推）`,
    });
  } else if (d.origin.pushed === 'diverged') {
    chips.push({ label: 'origin 分支不一致', cls: 'b-amber', title: originNotes !== '' ? originNotes : 'origin 分支 tip 与 mainline 不一致' });
  } else {
    chips.push({ label: '远程未知', cls: '', title: originNotes !== '' ? originNotes : '推送状态暂不可判定' });
  }

  // 本地视角：merge 出口的对账（into 缺席时用一枚灰徽章指路，不静默缺席）
  const loc = d.local;
  const lnotes = loc !== null ? loc.notes.join('\n') : '';
  let localChip: IntegrationChip;
  if (loc === null) {
    localChip = {
      label: '本地未知',
      cls: '',
      title: '选择本地工作副本后，可查看分支和合并状态',
    };
  } else if (loc.mergedIntoBranch === 'yes') {
    localChip = {
      label: `本地 ${loc.target} 已合入`,
      cls: 'b-green',
      title: `mainline 已合入工作副本 ${loc.into} 的 ${loc.target}`,
    };
  } else if (loc.materialized === 'yes') {
    localChip = {
      label: '已取回分支',
      cls: 'b-blue',
      title: `run/<id>/mainline 已同步到 ${loc.into}，尚未合入 ${loc.target}。确认改动后可点「合并进 ${loc.target}」`,
    };
  } else if (loc.materialized === 'no' && loc.mergedIntoBranch === 'no') {
    localChip = {
      label: '未取回分支',
      cls: '',
      title: `工作副本 ${loc.into} 尚未取回或合并该分支${lnotes !== '' ? `\n${lnotes}` : ''}`,
    };
  } else {
    localChip = { label: '本地未知', cls: '', title: lnotes !== '' ? lnotes : '本地视角暂不可判定' };
  }

  return scopeChips(d, chips, localChip, intoOrigin);
}
