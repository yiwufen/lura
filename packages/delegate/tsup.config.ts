import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

// 单入口 host ESM。@deepseek-ai/* 仅作 devDeps 的类型引用（import type 编译即擦除），
// 无运行时值依赖故无需 bundle。sourcemap 保持开（node-plugin 同款）：sources 为相对路径
// （../src/index.ts），无绝对路径进产物。
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'node22',
  platform: 'node',
  // sourcesContent 原样嵌入源文件字节：core.autocrlf=true 的 Windows 检出是 CRLF，Linux 重建是 LF，
  // 同一源两种字节 → plugins/dsh-delegate 对账漂移（#179）。ts 源读入即归一为 LF，产物与检出平台无关。
  esbuildPlugins: [
    {
      name: 'lf-sources',
      setup(build) {
        build.onLoad({ filter: /\.ts$/ }, (args) => ({
          contents: readFileSync(args.path, 'utf8').replace(/\r\n/g, '\n'),
          loader: 'ts',
        }));
      },
    },
  ],
});
