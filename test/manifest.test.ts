/**
 * ADR-023（B 形态）：preset 安装清单与漂移对账。
 * 断言落在不变量层——清单 = 安装时刻内容基线；漂移 = 清单内条目缺失/哈希不符；
 * 清单外新增不算（sidecar 先例）；无清单/坏清单 = 无基线跳过（诚实降级）。
 */
import { join } from 'node:path';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import {
  MANIFEST_FILE,
  manifestDrift,
  writeManifest,
  type PresetManifest,
} from '../src/nodespec/manifest.ts';
import { installPresets, repoPresetsDir } from '../src/nodespec/install.ts';
import { tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

function makePreset(t: TestContext): string {
  const presetsDir = join(tmpRoot(t), 'presets');
  const dir = join(presetsDir, 'demo');
  mkdirSync(join(dir, 'skills'), { recursive: true });
  writeFileSync(join(dir, 'node-spec.yml'), 'id: demo\nversion: 1.0.0\n');
  writeFileSync(join(dir, 'node.patch.yml'), '- id: system-prompt\n');
  writeFileSync(join(dir, 'skills', 'craft.md'), '# craft\n');
  return presetsDir;
}

test('manifest: install 落清单——全量文件递归入册、清单自身不计入、记安装来源', (t) => {
  const presetsDir = makePreset(t);
  writeManifest(join(presetsDir, 'demo'), '9.9.9');
  const m = JSON.parse(readFileSync(join(presetsDir, 'demo', MANIFEST_FILE), 'utf8')) as PresetManifest;
  strictEqual(m.installed_from, '9.9.9');
  deepStrictEqual(Object.keys(m.files).sort(), ['node-spec.yml', 'node.patch.yml', 'skills/craft.md']);
  ok(Object.values(m.files).every((h) => /^[0-9a-f]{64}$/.test(h)));
});

test('manifest: 干净副本对账无漂移', (t) => {
  const presetsDir = makePreset(t);
  writeManifest(join(presetsDir, 'demo'));
  strictEqual(manifestDrift(presetsDir, 'demo'), null);
});

test('manifest: 清单内文件被改 = 漂移（哈希不符）', (t) => {
  const presetsDir = makePreset(t);
  writeManifest(join(presetsDir, 'demo'));
  writeFileSync(join(presetsDir, 'demo', 'node.patch.yml'), '- id: system-prompt\n  config: {persona: 被改过}\n');
  const d = manifestDrift(presetsDir, 'demo')!;
  ok(d !== null);
  deepStrictEqual(d.issues, ['node.patch.yml（哈希不符）']);
});

test('manifest: 清单内文件被删 = 漂移（缺失）', (t) => {
  const presetsDir = makePreset(t);
  writeManifest(join(presetsDir, 'demo'));
  rmSync(join(presetsDir, 'demo', 'skills', 'craft.md'));
  const d = manifestDrift(presetsDir, 'demo')!;
  deepStrictEqual(d.issues, ['skills/craft.md（缺失）']);
});

test('manifest: 清单外新增文件不算漂移（preset 目录容忍 sidecar 先例）', (t) => {
  const presetsDir = makePreset(t);
  writeManifest(join(presetsDir, 'demo'));
  writeFileSync(join(presetsDir, 'demo', 'notes.sidecar'), 'x');
  strictEqual(manifestDrift(presetsDir, 'demo'), null);
});

test('manifest: 无清单/坏清单/坏条目 = 无基线或跳过，不构成漂移', (t) => {
  const presetsDir = makePreset(t);
  // 无清单（存量安装）
  strictEqual(manifestDrift(presetsDir, 'demo'), null);
  // 坏 JSON
  writeManifest(join(presetsDir, 'demo'));
  writeFileSync(join(presetsDir, 'demo', MANIFEST_FILE), '{oops');
  strictEqual(manifestDrift(presetsDir, 'demo'), null);
  // 坏形：files 非对象
  writeFileSync(join(presetsDir, 'demo', MANIFEST_FILE), JSON.stringify({ installed_from: '1', files: 'x' }));
  strictEqual(manifestDrift(presetsDir, 'demo'), null);
  // 坏条目：越界路径跳过（清单也是可编辑数据，不构成漂移事实）
  writeFileSync(
    join(presetsDir, 'demo', MANIFEST_FILE),
    JSON.stringify({ installed_from: '1', files: { '../outside.yml': 'deadbeef' } }),
  );
  strictEqual(manifestDrift(presetsDir, 'demo'), null);
});

test('manifest: installPresets 为每个安装目录落清单且对账干净', (t) => {
  const home = tmpRoot(t);
  const res = installPresets({ home, presetsDir: repoPresetsDir() });
  ok(res.installed.length > 0);
  for (const id of res.installed) {
    const m = JSON.parse(readFileSync(join(res.presetsDir, id, MANIFEST_FILE), 'utf8')) as PresetManifest;
    ok(typeof m.installed_from === 'string' && m.installed_from.length > 0, `${id}: installed_from 非空`);
    strictEqual(manifestDrift(res.presetsDir, id), null, `${id}: 安装即基线，对账应干净`);
  }
});
