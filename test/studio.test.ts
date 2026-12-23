import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { tmpRoot, stubDshOnPath } from './helpers.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { packageRoot } from '../src/pkgroot.ts';
import {
  StudioSession,
  buildTaskText,
  newStudioSessionId,
  studioArchiveRoot,
  studioDir,
  readArtifact,
} from '../src/studio/session.ts';
import { listSessionArchives, readSessionSnapshot } from '../src/web/dshsessions-io.ts';
import { projectKey, scanZstdFrames } from '../src/web/dshsessions.ts';

/** M22 构图会话机制（ADR-013）：FAKE 桩进程级全链——轮次协议/工件验证/多档拼接/定稿入库 */

stubDshOnPath();
const PRESETS = join(packageRoot(), 'presets');
const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

const sh = (file: string, args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: 60_000 }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });

test('studio FAKE 全链：三轮对话（ok→invalid→fix）→ 工件验证绿红绿 → 多档拼接 → 定稿入注册处', async (t) => {
  const root = tmpRoot(t);
  const home = join(root, 'home');
  const dshHome = join(root, 'dsh-home');
  mkdirSync(dshHome, { recursive: true });
  const registry = loadRegistry(PRESETS);

  const session = new StudioSession({
    id: newStudioSessionId(),
    home,
    registry,
    dshHome,
    fake: true,
    fakePlan: ['ok', 'invalid', 'fix'],
  });

  // 第 1 轮：首条 task（人格+素材面）→ 好图 → 验证绿
  const r1 = await session.send('做一个登录功能');
  assert.equal(r1.exitCode, 0, r1.stderr);
  assert.ok(r1.reply.includes('single@1.0.0'), r1.reply);
  assert.equal(r1.turn, 1);
  assert.equal(r1.artifact.present, true);
  assert.equal(r1.artifact.valid, true, JSON.stringify(r1.artifact));
  assert.equal(r1.artifact.graphId, 'single@1.0.0');
  assert.equal((r1.artifact.decision as { form?: string }).form, 'single');
  assert.equal(session.turns(), 1, '每轮一档');
  assert.ok(existsSync(join(session.dir, '.dsh-outputs', 'graph.yml')), '工件落在会话目录');

  // 第 2 轮：坏图 → 验证红 + loadGraph 错误原文（编号清单）
  const r2 = await session.send('改成带测试节点的线性流');
  assert.equal(r2.turn, 2);
  assert.equal(r2.artifact.valid, false, '坏图必须红（无豁免）');
  assert.ok(r2.artifact.errors!.includes('rejected'), r2.artifact.errors);
  assert.ok(r2.artifact.errors!.includes('preset'), r2.artifact.errors);

  // 第 3 轮：修正 → 绿
  const r3 = await session.send('preset 引用写错了，修回来');
  assert.equal(r3.artifact.valid, true);
  assert.equal(r3.artifact.graphId, 'single@1.0.0');
  assert.equal(session.turns(), 3);

  // 会话档多档拼接（ADR-013 决策 4）：按 createdAt 序拼 foldChatRows = 连续聊天
  const archives = listSessionArchives(studioArchiveRoot(session.dir), session.dir);
  assert.equal(archives.length, 3);
  const rows = archives.flatMap((a) => readSessionSnapshot(a.file).rows);
  assert.equal(rows.filter((r) => r.kind === 'user').length, 3, '每档一条 user 行');
  assert.ok(rows.some((r) => r.kind === 'user' && r.text.includes('登录功能')), 'task 原文入档');
  assert.ok(rows.some((r) => r.kind === 'assistant' && r.text.includes('修正')), '回复入档');

  // 档格式 = 与真 dsh 同格式的 zstd 多帧（§8.43：明文档会令真轮全根级编码检查即拒）
  const turn1File = join(session.dir, '.dsh-sessions', projectKey(session.dir), 'studio-001', 'session.jsonl.zstd');
  assert.ok(existsSync(turn1File), '桩档为 .jsonl.zstd，落会话目录本地根');
  assert.ok(!existsSync(join(session.dir, '.dsh-sessions', projectKey(session.dir), 'studio-001', 'session.jsonl')), '无明文档残留');
  // 桩档不进 dsh 会话根（2026-09-06 实测：真 dsh 对会话根跨目录重名 id 拒启动，桩固定 id 只能住私有根）
  assert.ok(!existsSync(join(dshHome, 'sessions', projectKey(session.dir))), '桩档零泄漏入 DSH_HOME');
  const frames = scanZstdFrames(readFileSync(turn1File)).frames;
  assert.ok(frames.length >= 2, `至少两帧（header 独立帧），实得 ${frames.length}`);
  const headerText = zstdDecompressSync(readFileSync(turn1File).subarray(frames[0]!.start, frames[0]!.end)).toString('utf8');
  assert.equal(headerText.indexOf('\n'), headerText.length - 1, '首帧仅 header 行（唯一 \\n 在末尾——dsh 硬约束）');
  assert.ok(headerText.includes('"version":0') && headerText.includes(`"id":"studio-001"`), headerText);

  // 定稿入库：spawn CLI graphs register（registerGraphContent 执法复用）
  const reg = await sh(process.execPath, [
    CLI, 'graphs', 'register', join(session.dir, '.dsh-outputs', 'graph.yml'),
    '--home', home, '--presets', PRESETS,
  ]);
  assert.equal(reg.code, 0, reg.stderr + reg.stdout);
  assert.ok(reg.stdout.includes('registered: single@1.0.0'), reg.stdout);
  assert.ok(existsSync(join(home, 'graphs', 'single@1.0.0.yml')), '入注册处');

  // 幂等：重复定稿同内容 = 跳过
  const again = await sh(process.execPath, [
    CLI, 'graphs', 'register', join(session.dir, '.dsh-outputs', 'graph.yml'),
    '--home', home, '--presets', PRESETS,
  ]);
  assert.equal(again.code, 0);
  assert.ok(again.stdout.includes('already registered'), again.stdout);
});

test('studio buildTaskText：首条含完成标准/素材面；后续轮注入现状事实（图原文+验证结果），无指令性打回', () => {
  const roster = [{ preset: 'req-analyst@1.0.0', consumes: [], produces: ['spec'] }];
  const catalog = [{ id: 'dev-flow@1.3.0', file: '/pkg/graphs/dev-flow@1.3.0.yml', source: 'builtin' }];
  const first = buildTaskText({
    first: true,
    turn: 1,
    userMessage: '做个图',
    composerCompletion: '你是图作曲 agent……（完成标准原文）',
    roster,
    catalog,
    facts: '并发槽 4、总内存 16 GB',
    currentGraph: null,
    lastValidation: '',
  });
  assert.ok(first.includes('完成标准原文') && first.includes('req-analyst@1.0.0') && first.includes('并发槽 4'));
  assert.ok(first.includes('可用图（'), '可用图清单进首条（ADR-010 增补第五信号）');
  assert.ok(first.includes('- dev-flow@1.3.0（builtin）：/pkg/graphs/dev-flow@1.3.0.yml'), '与 run 侧同一段行文');
  assert.ok(first.includes('用户消息：做个图'));
  assert.ok(first.includes('.dsh-outputs/graph.yml'), '产物落点约定送达');

  const later = buildTaskText({
    first: false,
    turn: 3,
    userMessage: '改成流式',
    composerCompletion: 'x',
    roster,
    catalog,
    facts: '',
    currentGraph: 'graph: single@1.0.0\n…',
    lastValidation: '未通过：graph broken@1.0.0 rejected (2 errors)…',
  });
  assert.ok(later.includes('当前图（.dsh-outputs/graph.yml'));
  assert.ok(later.includes('graph: single@1.0.0'));
  assert.ok(later.includes('未通过：graph broken@1.0.0 rejected'), '验证错误原文随轮携带（agent 可见）');
  assert.ok(!later.includes('必须'), '事实注入非指令打回——不含强制修正措辞');
  assert.ok(!later.includes('可用图（'), '素材面只在首条，后续轮只带现状事实');
  assert.ok(later.includes('用户消息：改成流式'));
});

test('studio 真会话前置缺失如实拒绝；无产物工件诚实呈现', async (t) => {
  const root = tmpRoot(t);
  const home = join(root, 'home');
  // ADR-025：前置收敛为节点组装叠加；ADR-036：随包自带 composer——只有用户目录里不完整的定制副本才会缺 node.patch.yml
  const userDir = join(root, 'presets');
  mkdirSync(join(userDir, 'composer'), { recursive: true });
  writeFileSync(join(userDir, 'composer', 'node-spec.yml'), readFileSync(join(PRESETS, 'composer', 'node-spec.yml')));
  const registry = loadRegistry(userDir);
  assert.equal(registry.sources.get('composer'), 'user', '夹具：无清单、缺 node.patch.yml 的定制副本优先生效');
  assert.throws(
    () => new StudioSession({ id: 'st1', home, registry, fake: false }),
    /composer node\.patch\.yml/,
    '真会话前置（composer node.patch.yml）缺失即拒',
  );
  const artifact = readArtifact(join(root, 'nowhere'), registry);
  assert.equal(artifact.present, false, '无工件 = present:false');
});

test('studio FAKE fail 行为：真轮秒死形态（stderr 死因 + exit 1 + 零落盘）', async (t) => {
  const root = tmpRoot(t);
  const home = join(root, 'home');
  const dshHome = join(root, 'dsh-home');
  mkdirSync(dshHome, { recursive: true });
  const registry = loadRegistry(PRESETS);

  const session = new StudioSession({
    id: newStudioSessionId(),
    home,
    registry,
    dshHome,
    fake: true,
    fakePlan: ['ok', 'fail', 'ok'],
  });
  const r1 = await session.send('先来一轮好的');
  assert.equal(r1.exitCode, 0);
  assert.equal(session.turns(), 1);

  const r2 = await session.send('这轮触发秒死');
  assert.equal(r2.exitCode, 1, '非零退出');
  assert.ok(r2.stderr.includes('.jsonl') && r2.stderr.includes('zstd'), r2.stderr);
  assert.equal(session.turns(), 1, '失败轮不落档');
  assert.equal(r2.artifact.graphId, 'single@1.0.0', '工件保持上轮态（产物=状态源）');

  const r3 = await session.send('恢复再来一轮');
  assert.equal(r3.exitCode, 0);
  assert.equal(session.turns(), 2);
});
