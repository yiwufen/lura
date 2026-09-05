/**
 * SSE 订阅（run 详情页）：事件只当通知，收到即防抖 refetch——前端不复制 fold，
 * 状态推导只有一份（ADR-011 决策 2）。onerror 不接管：EventSource 原生自动重连，
 * 断连静默由页面级保险轮询兜底。终态/离开视图由调用方 close() 停订阅。
 */
export class RunEvents {
  private readonly es: EventSource;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private alive = true;

  constructor(url: string, onNotify: () => void, debounceMs = 200) {
    this.es = new EventSource(url);
    this.es.onmessage = () => {
      if (!this.alive) return;
      if (this.timer !== undefined) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = undefined;
        if (this.alive) onNotify();
      }, debounceMs);
    };
  }

  close(): void {
    this.alive = false;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.es.close();
  }
}
