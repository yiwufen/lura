import { defineConfig } from 'tsup';

// 单入口 host ESM。@deepseek-ai/* 仅作 devDeps 的类型引用（import type 编译即擦除），
// 无运行时值依赖故无需 bundle。sourcemap 保持开（node-plugin 同款）：实测 sources 为
// 相对路径（../src/index.ts）、无绝对路径进产物，不威胁跨机字节重建（已验证）。
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'node22',
  platform: 'node',
});
