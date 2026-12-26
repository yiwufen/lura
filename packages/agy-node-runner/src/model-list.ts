/**
 * Antigravity 模型目录 helper（ADR-040）：
 * 优先与 `agy acp` 握手（initialize → session/new，零模型调用）提取模型清单、默认档、思考深度与图片输入能力；
 * ACP 不可达或返回空目录时，回落运行 `agy models` 解析可用 slug；均失败返回非零退出码。
 */
import { execFile, spawn } from 'node:child_process';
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
      8_000,
    );
    const promptImageCapable = extractAcpPromptImageCapable(init);
    const session = await rpc.request('session/new', { cwd: process.cwd(), mcpServers: [] }, 8_000);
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

function fetchViaCli(cmd: AgyCommand): Promise<ExtractedAgyCatalog | null> {
  const plan = spawnPlan(cmd.file, [...cmd.preArgs, 'models']);
  return new Promise((resolve) => {
    execFile(
      plan.file,
      plan.args,
      {
        encoding: 'utf8',
        timeout: 8_000,
        windowsHide: true,
        ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      },
      (err, stdout) => {
        if (err !== null) {
          resolve(null);
          return;
        }
        const models = parseAgyModelsText(stdout);
        resolve(models.length > 0 ? { models, efforts: [], promptImageCapable: null } : null);
      },
    );
  });
}

// 8s(init) + 8s(session/new) + 8s(CLI 回退) = 24s < 25s 看门狗 < 调用方 30s 限时
const timer = setTimeout(() => {
  process.stderr.write('agy model-list 超时\n');
  process.exit(1);
}, 25_000);
timer.unref?.();

const cmd = resolveAgyCommand();
const acpCatalog = await fetchViaAcp(cmd);
const result = acpCatalog !== null && acpCatalog.models.length > 0 ? acpCatalog : await fetchViaCli(cmd);
clearTimeout(timer);

if (result === null) {
  process.stderr.write('agy model-list 失败：agy acp 与 agy models 均未返回可用目录\n');
  process.exit(1);
}

process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(0));
