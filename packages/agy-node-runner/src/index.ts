/**
 * @lura/agy-node-runner：Antigravity 运行时的节点可执行体（ADR-040）。
 * 调用契约：argv[2] = job 文本（单个 argv 元素）；配置经 env（ORCH_AGY_*）；
 * 上行 NODE_AGENT_EVENTS_FILE、下行 NODE_AGENT_CTRL_SOCKET、输入 NODE_AGENT_INPUT_DIR 与 dsh/codex 同形。
 */
import { runBridge } from './bridge.ts';

function env(name: string): string | undefined {
  const v = process.env[name];
  return v !== undefined && v.length > 0 ? v : undefined;
}

const jobText = process.argv[2];
if (jobText === undefined) {
  process.stderr.write('usage: agy-node-runner <job-text>\n');
  process.exit(2);
}

const sandbox = env('ORCH_AGY_SANDBOX');
const code = await runBridge({
  jobText,
  inputDir: env('NODE_AGENT_INPUT_DIR'),
  eventsFile: env('NODE_AGENT_EVENTS_FILE'),
  ctrlSocket: env('NODE_AGENT_CTRL_SOCKET'),
  model: env('ORCH_AGY_MODEL'),
  effort: env('ORCH_AGY_EFFORT'),
  sandbox: sandbox === 'danger-full-access' ? 'danger-full-access' : 'workspace-write',
  repoDir: env('ORCH_AGY_REPO_DIR'),
  persona: env('ORCH_AGY_PERSONA'),
});
process.exit(code);
