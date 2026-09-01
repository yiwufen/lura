import { defineConfig } from 'tsup';

// 单入口 host ESM。@deepseek-ai/* 仅作 devDeps 的类型引用（import type 编译即擦除），
// 当前无运行时值依赖故无需 bundle；若未来引入 dsh 运行时值（如 createUserMessage），
// 必须打进 dist 且不得进 dependencies——profile 内出现第二份实例会把服务 symbol
// 解析分裂到不同模块实例上（fin-trace 实证：link 安装通过而 npm 安装崩溃）。
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'node22',
  platform: 'node',
});
