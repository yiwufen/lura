const data = new Map<string, string>();

/** 回调式读取：未命中时 callback 收到 Error，命中时收到 null 与值。 */
export function get(key: string, callback: (err: Error | null, value?: string) => void): void {
  if (!data.has(key)) {
    callback(new Error(`missing key: ${key}`));
    return;
  }
  callback(null, data.get(key));
}

export function set(key: string, value: string): void {
  data.set(key, value);
}
