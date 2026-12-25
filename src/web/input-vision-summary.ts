import type { InputVisionCheck } from './input-vision.ts';

export function inputVisionSummary(check: InputVisionCheck): string {
  if (check.imageDelivery === 'blocked') {
    return 'dsh 黑盒模式无法确认图片已送达模型。请安装 orchestra-node 增强件，或移除图片附件。';
  }
  if (check.mode === 'automatic') return '自动图尚未形成，视觉能力会在规划后逐节点判断。上传图片不代表模型已经理解。';
  if (check.mode === 'unavailable') return `暂时无法统计节点视觉能力：${check.reason ?? '图不可读'}。发起时仍会执行需要视觉的节点检查。`;
  if ((check.withoutVision ?? 0) === 0 && (check.unknown ?? 0) === 0) {
    return `所选图 ${check.total ?? 0} 个节点的默认模型均声明支持图片；图片是否被正确理解仍需结合交付结果验收。`;
  }
  const parts: string[] = [];
  if ((check.withoutVision ?? 0) > 0) parts.push(`${check.withoutVision} 个未声明视觉能力`);
  if ((check.unknown ?? 0) > 0) parts.push(`${check.unknown} 个能力声明未知`);
  return `所选图 ${check.total ?? 0} 个节点中，${parts.join('，')}。这些节点只能读取图片路径与说明，不得声称已经查看图片。`;
}
