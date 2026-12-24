// 通信層。オンライン（WebSocket）とソロ（ブラウザ内で部屋を動かす）を同じ形で扱う。
import type { ClientMsg, RoomView, ServerMsg } from '../game/protocol';
import { Room, CPU_NAMES, type RoomState } from '../game/room';
import type { Tuning } from '../rules/params';

export interface Connection {
  send(msg: ClientMsg): void;
  onMessage: (msg: ServerMsg) => void;
  onStatus: (status: 'connecting' | 'open' | 'closed') => void;
  close(): void;
  readonly solo: boolean;
}

function tokenFor(code: string): string {
  const key = `dungeon-tavern:token:${code}`;
  try {
    let t = localStorage.getItem(key);
    if (!t) {
      t = crypto.randomUUID();
      localStorage.setItem(key, t);
    }
    return t;
  } catch {
    return ((window as unknown as { __dtToken?: string }).__dtToken ??= crypto.randomUUID());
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
    setTimeout(() => this.connect(), 0);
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
      ws.send(JSON.stringify({ type: 'join', name: this.name, token: tokenFor(this.code) } satisfies ClientMsg));
      clearInterval(this.ping);
      this.ping = window.setInterval(() => this.send({ type: 'ping' }), 20000);
    };
    ws.onmessage = (ev) => {
      try {
        this.onMessage(JSON.parse(ev.data));
      } catch {
        /* 壊れたメッセージは無視 */
      }
    };
    ws.onclose = () => {
      clearInterval(this.ping);
      if (this.closed) return;
      this.onStatus('closed');
      // 切れても同じトークンで入り直せば席に戻れる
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

export async function createRoom(): Promise<string> {
  const res = await fetch('/api/create', { method: 'POST' });
  const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
  if (!res.ok || !data.code) throw new Error(data.error ?? '部屋を作れませんでした');
  return data.code;
}

export async function roomExists(code: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/room?code=${encodeURIComponent(code)}`);
    const data = (await res.json()) as { exists?: boolean; stage?: string; error?: string };
    if (!res.ok) return { ok: false, error: data.error };
    if (!data.exists) return { ok: false, error: 'その合言葉の部屋は見つかりません' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'サーバーにつながりません' };
  }
}

/** ソロ：ブラウザの中で部屋を動かし、席0を自分、残りを CPU にする */
export class LocalConnection implements Connection {
  onMessage: (msg: ServerMsg) => void = () => {};
  onStatus: (status: 'connecting' | 'open' | 'closed') => void = () => {};
  readonly solo = true;
  room: Room;
  debug = true;
  private timer: number | undefined;
  private closed = false;

  constructor(name: string, tuning: Tuning, restore?: RoomState) {
    const now = Date.now();
    if (restore) {
      this.room = new Room(restore);
      // 保存時の締め切りは古いので張り直す
      this.room.s.timerKey = '';
      this.room.afterChange(now);
    } else {
      this.room = Room.create('SOLO', true, (Math.random() * 2 ** 32) >>> 0, now, tuning);
      this.room.join('me', name, now);
      const names = [...CPU_NAMES].sort(() => Math.random() - 0.5);
      for (let i = 1; i < tuning.players; i++) {
        this.room.handle(0, { type: 'addCpu' }, now);
        this.room.s.members[i].name = names[i - 1];
      }
      this.room.handle(0, { type: 'start' }, now);
    }
    setTimeout(() => {
      this.onStatus('open');
      this.emit();
    }, 0);
  }

  view(): RoomView {
    return this.room.view(0, { debug: this.debug });
  }

  send(msg: ClientMsg) {
    if (msg.type === 'ping' || msg.type === 'join') return;
    const err = this.room.handle(0, msg, Date.now());
    if (err) this.onMessage({ type: 'error', message: err });
    this.emit();
  }

  private emit() {
    if (this.closed) return;
    this.onMessage({ type: 'room', room: this.view() });
    clearTimeout(this.timer);
    const w = this.room.nextWake();
    if (w == null) return;
    this.timer = window.setTimeout(() => {
      this.room.runDue(Date.now());
      this.emit();
    }, Math.max(0, w - Date.now()));
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
  }
}
