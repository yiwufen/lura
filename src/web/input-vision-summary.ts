import type { InputVisionCheck } from './input-vision.ts';

export function inputVisionSummary(check: InputVisionCheck): string {
  if (check.imageDelivery === 'blocked') {
    return '当前运行环境无法把图片发送给模型。请安装节点增强组件，或移除图片。';
  }
  if ((check.withoutVision ?? 0) > 0) {
    return `有 ${check.withoutVision} 个节点使用的模型不支持图片输入，可改选支持图片的模型，或移除图片。`;
  }
  return '';
}
