/**
 * agy 宿主命令解析（测试缝：ORCH_AGY_CMD_JSON = [file, ...preArgs]，缺省 PATH 上的 agy）。
 * preArgs 是子命令之前的前置参数——acp、models 与 -p 黑盒形态共用同一命令前缀。
 */
export interface AgyCommand {
  file: string;
  preArgs: readonly string[];
}

export function resolveAgyCommand(env: Record<string, string | undefined> = process.env): AgyCommand {
  const raw = env['ORCH_AGY_CMD_JSON'];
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
  return { file: 'agy', preArgs: [] };
}
