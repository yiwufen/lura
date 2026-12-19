/**
 * codex 宿主命令解析（测试缝：ORCH_CODEX_CMD_JSON = [file, ...preArgs]，缺省 PATH 上的 codex）。
 * preArgs 是子命令之前的前置参数——app-server 与 exec 两个形态共用同一命令前缀。
 */
export interface CodexCommand {
  file: string;
  preArgs: readonly string[];
}

export function resolveCodexCommand(env: Record<string, string | undefined> = process.env): CodexCommand {
  const raw = env['ORCH_CODEX_CMD_JSON'];
  if (raw !== undefined && raw.trim().length > 0) {
    try {
      const v = JSON.parse(raw) as unknown;
      if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string')) {
        const [file, ...preArgs] = v as string[];
        return { file: file!, preArgs };
      }
    } catch {
      // 坏形回落默认命令
    }
  }
  return { file: 'codex', preArgs: [] };
}
