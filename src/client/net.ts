// 通信層。オンライン（WebSocket）とソロ（ブラウザ内の LocalHost）を同じインターフェースで扱う。
import type { ClientMsg, ServerMsg } from '../game/protocol';

export interface Connection {
  send(msg: ClientMsg): void;
  onMessage: (msg: ServerMsg) => void;
  onStatus: (status: 'connecting' | 'open' | 'closed') => void;
  close(): void;
  readonly solo: boolean;
}

function tokenFor(code: string): string {
  const key = `sd-token-${code}`;
  try {
    let t = localStorage.getItem(key);
    if (!t) {
      t = crypto.randomUUID();
      localStorage.setItem(key, t);
    }
    return t;
  } catch {
    return (window as unknown as { __sdToken?: string }).__sdToken ??= crypto.randomUUID();
  }
}

export class WsConnection implements Connection {
  onMessage: (msg: ServerMsg) => void = () => {};
  onStatus: (status: 'connecting' | 'open' | 'closed') => void = () => {};
  readonly solo = false;
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private ping: number | undefined;

  constructor(
    private code: string,
    private name: string,
  ) {
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    this.onStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?code=${encodeURIComponent(this.code)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.onStatus('open');
      ws.send(JSON.stringify({ type: 'join', code: this.code, name: this.name, token: tokenFor(this.code) } satisfies ClientMsg));
      clearInterval(this.ping);
      this.ping = window.setInterval(() => this.send({ type: 'ping' }), 20000);
    };
    ws.onmessage = (ev) => {
      try {
        this.onMessage(JSON.parse(ev.data));
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      clearInterval(this.ping);
      if (this.closed) return;
      this.onStatus('closed');
      // 60秒以内の再接続で復帰できる（§12-6）
      const delay = Math.min(5000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close() {
    this.closed = true;
    clearInterval(this.ping);
    this.ws?.close();
  }
}

export async function createRoom(handCount: number): Promise<string> {
  const res = await fetch('/api/create', { method: 'POST', body: JSON.stringify({ handCount }), headers: { 'content-type': 'application/json' } });
  const data = (await res.json()) as { code?: string; error?: string };
  if (!res.ok || !data.code) throw new Error(data.error ?? '部屋を作れませんでした');
  return data.code;
}
