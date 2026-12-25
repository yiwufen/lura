/**
 * Antigravity 模型目录 helper（ADR-040）：
 * 优先与 `agy acp` 握手（initialize → session/new，零模型调用）提取模型清单、默认档、思考深度与图片输入能力；
 * ACP 不可达或返回空目录时，回落运行 `agy models` 解析可用 slug；均失败返回非零退出码。
 */
import { execFileSync, spawn } from 'node:child_process';
import { spawnPlan } from '../../../src/pathenv.ts';
import { AcpJsonRpc } from './rpc.ts';
import { resolveAgyCommand, type AgyCommand } from './command.ts';
import {
  extractAcpPromptImageCapable,
  extractAcpSessionCatalog,
  parseAgyModelsText,
  type ExtractedAgyCatalog,
} from './catalog.ts';

async function fetchViaAcp(cmd: AgyCommand): Promise<ExtractedAgyCatalog | null> {
  const plan = spawnPlan(cmd.file, [...cmd.preArgs, 'acp', '--process-per-session', '--disable-telemetry']);
  const child = spawn(plan.file, plan.args, {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
  const rpc = new AcpJsonRpc(child, () => {});
  try {
    const init = await rpc.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'lura', title: 'lura agy model list', version: '0.1.0' },
      },
      12_000,
    );
    const promptImageCapable = extractAcpPromptImageCapable(init);
    const session = await rpc.request('session/new', { cwd: process.cwd(), mcpServers: [] }, 12_000);
    return extractAcpSessionCatalog(session, promptImageCapable);
  } catch {
    return null;
  } finally {
    rpc.close();
    try {
      child.kill();
    } catch {
      // 已退出
    }
  }
}

function fetchViaCli(cmd: AgyCommand): ExtractedAgyCatalog | null {
  const plan = spawnPlan(cmd.file, [...cmd.preArgs, 'models']);
  try {
    const out = execFileSync(plan.file, plan.args, {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    const models = parseAgyModelsText(out);
    return models.length > 0 ? { models, efforts: [], promptImageCapable: null } : null;
  } catch {
    return null;
  }
}

const timer = setTimeout(() => {
  process.stderr.write('agy model-list 超时\n');
  process.exit(1);
}, 25_000);

const cmd = resolveAgyCommand();
const acpCatalog = await fetchViaAcp(cmd);
const result = acpCatalog !== null && acpCatalog.models.length > 0 ? acpCatalog : fetchViaCli(cmd);
clearTimeout(timer);

if (result === null) {
  process.stderr.write('agy model-list 失败：agy acp 与 agy models 均未返回可用目录\n');
  process.exit(1);
}

process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(0));
