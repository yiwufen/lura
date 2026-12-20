/**
 * 隔离纪律（T38.6）：评估起的每个产品进程都带隔离的 DSH_HOME；真跑没有备好料的隔离 dsh home 就不发起。
 * 备料的端到端（产品的 presets install + doctor --verify，需要真 dsh 与 pnpm）不进套件，见实录 §8.93。
 * 零 token：被拒的单元走不到启动产品那一步；PATH 上的 dsh 是桩。
 */
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { dshHomeOf, isolatedEnv } from '../eval/launch.ts';
import { realDshHome, seedDshHome } from '../eval/isolate.ts';
import { runUnit } from '../eval/runner.ts';
import { buildSeed, loadSeeds } from '../eval/seeds.ts';
import { stubDshOnPath } from './helpers.ts';

stubDshOnPath();

const ROOT = join(import.meta.dirname, '..');
const PROFILE = join('profiles', 'orchestra-node');

function workDir(t: TestContext, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-iso-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 目录确实存在才返回 true；不存在返回 false。不吞别的异常 */
function existsDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

test('eval isolate: 产品进程的环境必带隔离 DSH_HOME——调用方的 DSH_HOME 不继承，其余环境原样透传', () => {
  const env = isolatedEnv('/eval/home', { DSH_HOME: '/real/.dsh', PATH: '/bin', KEEP: '1' });
  assert.equal(env.DSH_HOME, dshHomeOf('/eval/home'));
  assert.equal(env.DSH_HOME, join('/eval/home', 'dsh'));
  assert.equal(env.PATH, '/bin');
  assert.equal(env.KEEP, '1');
  // 缺省基于当前进程环境：同样覆盖
  assert.equal(isolatedEnv('/eval/home').DSH_HOME, join('/eval/home', 'dsh'));
});

test('eval isolate: 真实 dsh home 的定位与 dsh、产品同一约定——显式 DSH_HOME 优先，否则 ~/.dsh', () => {
  assert.equal(realDshHome({ DSH_HOME: '/custom/.dsh' }), '/custom/.dsh');
  assert.equal(realDshHome({}), join(homedir(), '.dsh'));
});

test('eval isolate: provider 配置与凭据只读拷入隔离 dsh home，凭据权限 0600；真实侧缺什么就报什么', async (t) => {
  const dir = workDir(t, 'seed');
  const real = join(dir, 'real');
  const seed = (name: string, skipCredentials = false): ReturnType<typeof seedDshHome> => {
    const iso = join(dir, name, 'dsh');
    return seedDshHome({ dshHome: iso, realDshHome: real, skipCredentials });
  };
  const isoFile = (name: string): string => join(dir, name, 'dsh', '.credentials.yaml');
  const mode = (file: string): number => statSync(file).mode & 0o777;

  // 真实侧只有凭据：报缺 provider 配置，凭据照拷
  mkdirSync(join(real, '.hidden'), { recursive: true });
  writeFileSync(join(real, '.credentials.yaml'), 'k: v\n');
  chmodSync(join(real, '.credentials.yaml'), 0o644);
  const noPatch = seed('no-patch');
  assert.equal(noPatch.issues.length, 1);
  assert.match(noPatch.issues[0]!, /没有 provider 配置/);
  assert.equal(readFileSync(isoFile('no-patch'), 'utf8'), 'k: v\n');
  await t.test('凭据权限 0600', { skip: process.platform === 'win32' ? 'win32 的 chmodSync 不改 mode：评估器改用 ACL 收紧凭据时恢复（归属：eval/isolate.ts 的 seedDshHome）' : false }, () => {
    assert.equal(mode(isoFile('no-patch')), 0o600, '拷入的凭据不得沿用真实侧的宽权限');
  });

  // 两侧都在：零缺口；--skip-credentials 只拷配置
  mkdirSync(join(real, PROFILE), { recursive: true });
  writeFileSync(join(real, PROFILE, 'cordis.patch.yml'), '[]\n');
  assert.deepEqual(seed('full').issues, []);
  assert.equal(readFileSync(join(dir, 'full', 'dsh', PROFILE, 'cordis.patch.yml'), 'utf8'), '[]\n');
  assert.deepEqual(seed('no-creds', true).issues, []);
  assert.equal(existsDir(isoFile('no-creds')), false, '--skip-credentials 不得拷凭据');

  // 真实侧没有凭据：如实报缺，不伪造
  rmSync(join(real, '.credentials.yaml'));
  const noCreds = seed('no-creds-real');
  assert.equal(noCreds.issues.length, 1);
  assert.match(noCreds.issues[0]!, /没有凭据文件/);
  assert.equal(existsDir(isoFile('no-creds-real')), false);
});

test('eval runner: 真跑没带备好料的隔离 dsh home——不启动产品、不记台账', async (t) => {
  const seed = (await loadSeeds()).find((s) => s.id === 'paginate-edges')!;
  const work = workDir(t, 'gate');
  const built = await buildSeed(seed, work);
  const ledger = join(work, 'ledger.jsonl');
  writeFileSync(ledger, '');
  const bare = join(work, 'bare-dsh');
  mkdirSync(bare, { recursive: true });
  for (const [tag, dshHome] of [['absent', undefined], ['unprepared', bare]] as const) {
    const r = await runUnit({
      repo: ROOT,
      workDir: work,
      unit: `eval-iso-${tag}`,
      task: seed.task,
      graph: 'code-loop',
      expect: 'pass',
      oracle: seed.oracle,
      source: built.src,
      baseSha: built.baseSha,
      fake: false,
      ledgerFile: ledger,
      dshHome,
    });
    assert.equal(r.invalid.length, 1, tag);
    assert.match(r.invalid[0]!, /必须带备好料的隔离 dsh home/, tag);
    assert.equal(r.facts.status, null, tag);
    assert.equal(existsDir(join(work, 'home', 'projects')), false, `${tag}：被拒的单元不应注册项目`);
  }
  assert.equal(readFileSync(ledger, 'utf8'), '', '被拒的单元不记台账');
});
