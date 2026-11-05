/** EventSource giả cho jsdom: ghi lại kết nối SSE và cho test phát sự kiện như backend. */
export class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  closed = false;
  private listeners = new Map<string, Set<(event: MessageEvent) => void>>();

  constructor(url: string | URL) {
    this.url = String(url);
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    this.closed = true;
  }

  /** Phát một sự kiện SSE tới mọi kết nối đang mở. */
  static emit(type: string, data: unknown = {}) {
    for (const source of FakeEventSource.instances.filter(s => !s.closed)) {
      source.listeners.get(type)?.forEach(l => l(new MessageEvent(type, { data: JSON.stringify(data) })));
    }
  }

  static reset() {
    FakeEventSource.instances = [];
  }
}
