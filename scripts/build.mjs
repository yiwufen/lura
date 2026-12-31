#!/usr/bin/env node
/**
 * 跨平台构建脚本（兼容 Windows cmd.exe / PowerShell / POSIX）：
 * 清理 dist/ 并用 esbuild JS API 构建 CLI、Web UI 与三个节点运行时插件产物。
 */
import { copyFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const YAML_BANNER =
  "/*! 内联依赖：yaml — ISC License, Copyright (c) 2018 Eemeli Aro, https://github.com/eemeli/yaml */ import{createRequire}from'node:module';const require=createRequire(import.meta.url);";

rmSync(join(root, 'dist'), { recursive: true, force: true });

await Promise.all([
  build({
    entryPoints: ['src/cli.ts', 'src/fake/node.ts', 'src/fake/studio.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    minify: true,
    legalComments: 'inline',
    banner: { js: YAML_BANNER },
    outdir: 'dist',
    absWorkingDir: root,
  }),
  build({
    entryPoints: ['src/web/ui/main.ts', 'src/web/ui/index.html'],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    loader: { '.html': 'copy' },
    outdir: 'dist/web',
    absWorkingDir: root,
  }),
  build({
    entryPoints: ['packages/node-plugin/src/index.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'inline',
    outfile: 'packages/node-plugin/dist/index.js',
    absWorkingDir: root,
  }),
  build({
    entryPoints: ['packages/codex-node-runner/src/index.ts', 'packages/codex-node-runner/src/model-list.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    minify: true,
    legalComments: 'inline',
    outdir: 'dist/codex-node-runner',
    absWorkingDir: root,
  }),
  build({
    entryPoints: ['packages/agy-node-runner/src/index.ts', 'packages/agy-node-runner/src/model-list.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    minify: true,
    legalComments: 'inline',
    outdir: 'dist/agy-node-runner',
    absWorkingDir: root,
  }),
]);

copyFileSync(join(root, 'brand/svg/mark-badge.svg'), join(root, 'dist/web/favicon.svg'));
