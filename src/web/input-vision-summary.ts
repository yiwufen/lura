import type { InputVisionCheck } from './input-vision.ts';

export function inputVisionSummary(check: InputVisionCheck): string {
  if (check.imageDelivery === 'blocked') {
    const targets = check.blockedRuntimes?.length
      ? `${check.blockedRuntimes.join('、')}${check.blockedNodes?.length ? `（节点 ${check.blockedNodes.join('、')}）` : ''}：`
      : '';
    return `${targets}当前运行环境无法把图片发送给模型。请启用对应的节点增强组件，或移除图片。`;
  }
  if ((check.withoutVision ?? 0) > 0) {
    return `有 ${check.withoutVision} 个节点使用的模型不支持图片输入${check.withoutVisionNames?.length ? `（${check.withoutVisionNames.join('、')}）` : ''}，可改选支持图片的模型，或移除图片。`;
  }
  return check.unknownNames?.length
    ? `无法确认以下节点的模型是否支持图片输入：${check.unknownNames.join('、')}。`
    : '';
}
