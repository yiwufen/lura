/**
 * @lura/codex-node-runner：Codex 运行时的节点可执行体（ADR-032）。
 * 调用契约：argv[2] = job 文本（单个 argv 元素）；配置经 env（ORCH_CODEX_*）；
 * 上行 NODE_AGENT_EVENTS_FILE、下行 NODE_AGENT_CTRL_SOCKET 与 dsh 插件同形。
 */
import { runBridge } from './bridge.ts';

function env(name: string): string | undefined {
  const v = process.env[name];
  return v !== undefined && v.length > 0 ? v : undefined;
}

const jobText = process.argv[2];
if (jobText === undefined) {
  process.stderr.write('usage: codex-node-runner <job-text>\n');
  process.exit(2);
}

const sandbox = env('ORCH_CODEX_SANDBOX');
const code = await runBridge({
  jobText,
  inputDir: env('NODE_AGENT_INPUT_DIR'),
  eventsFile: env('NODE_AGENT_EVENTS_FILE'),
  ctrlSocket: env('NODE_AGENT_CTRL_SOCKET'),
  model: env('ORCH_CODEX_MODEL'),
  effort: env('ORCH_CODEX_EFFORT'),
  sandbox: sandbox === 'danger-full-access' ? 'danger-full-access' : 'workspace-write',
  repoDir: env('ORCH_CODEX_REPO_DIR'),
  persona: env('ORCH_CODEX_PERSONA'),
});
process.exit(code);
