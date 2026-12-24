// Durable Object：1部屋＝1インスタンス。山札・手札・伏せ札はここだけが持ち、
// 各接続には viewFor() で「その人が見てよいものだけ」を送る。時間の経過は alarm で進める。
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './worker';
import { ROOM } from '../rules/params';
import { Room, type RoomState } from '../game/room';
import type { ClientMsg, ServerMsg } from '../game/protocol';

interface Conn {
  /** 席はメンバーの増減で詰められるので、トークンで覚えておく */
  token: string | null;
}

function randomSeed(): number {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return b[0];
}

export class TavernRoom extends DurableObject<Env> {
  private room: Room | null = null;
  private conns = new Map<WebSocket, Conn>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<RoomState>('room');
      if (saved) {
        this.room = new Room(saved);
        // 再起動直後は誰も接続していない
        const now = Date.now();
        saved.members.forEach((m, i) => {
          if (!m.cpu && m.connected) this.room!.setConnected(i, false, now);
        });
      }
    });
  }

  private alive(now: number): boolean {
    const r = this.room;
    if (!r) return false;
    return r.humansConnected() || now - r.s.touchedAt < ROOM.disposeMs;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const now = Date.now();
    const code = url.searchParams.get('code') ?? '';

    if (url.pathname === '/reserve') {
      if (this.alive(now)) return new Response('busy', { status: 409 });
      this.room = Room.create(code, false, randomSeed(), now);
      await this.persist(now);
      return new Response('ok');
    }

    if (url.pathname === '/status') {
      const r = this.room;
      const ok = !!r && this.alive(now);
      return Response.json({ exists: ok, stage: ok ? r!.s.stage : null, seats: ok ? r!.s.members.length : 0 });
    }

    if (url.pathname === '/ws') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      this.conns.set(server, { token: null });
      server.addEventListener('message', (ev) => void this.onMessage(server, ev.data));
      const onClose = () => void this.onClose(server);
      server.addEventListener('close', onClose);
      server.addEventListener('error', onClose);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('not found', { status: 404 });
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* 切断済み */
    }
  }

  private broadcast() {
    const r = this.room;
    if (!r) return;
    for (const [ws, c] of this.conns) {
      const seat = this.seatOf(c);
      if (seat != null) this.send(ws, { type: 'room', room: r.view(seat) });
    }
  }

  private seatOf(c: Conn): number | null {
    if (!c.token || !this.room) return null;
    const i = this.room.s.members.findIndex((m) => m.token === c.token);
    return i >= 0 ? i : null;
  }

  private async onMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const now = Date.now();
    let msg: ClientMsg;
    try {
      msg = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
    } catch {
      return;
    }
    const conn = this.conns.get(ws);
    if (!conn) return;
    if (msg.type === 'ping') {
      this.send(ws, { type: 'pong' });
      return;
    }
    const r = this.room;
    if (msg.type === 'join') {
      if (!r || !this.alive(now)) {
        this.send(ws, { type: 'error', message: 'その合言葉の部屋は見つかりません' });
        return;
      }
      const token = String(msg.token || crypto.randomUUID());
      const res = r.join(token, String(msg.name ?? ''), now);
      if ('error' in res) {
        this.send(ws, { type: 'error', message: res.error });
        return;
      }
      // 同じ席の古い接続は切り離す
      for (const [other, c] of this.conns) if (other !== ws && c.token === token) c.token = null;
      conn.token = token;
      await this.afterChange(now);
      return;
    }
    const seat = this.seatOf(conn);
    if (seat == null || !r) return;
    const err = r.handle(seat, msg, now);
    if (err) this.send(ws, { type: 'error', message: err });
    await this.afterChange(now);
  }

  private async onClose(ws: WebSocket) {
    const c = this.conns.get(ws);
    this.conns.delete(ws);
    const r = this.room;
    const seat = c ? this.seatOf(c) : null;
    if (!c || seat == null || !r) return;
    if ([...this.conns.values()].some((x) => x.token === c.token)) return;
    const now = Date.now();
    r.setConnected(seat, false, now);
    await this.afterChange(now);
  }

  private async afterChange(now: number) {
    this.room?.runDue(now);
    this.broadcast();
    await this.persist(now);
  }

  private async persist(now: number) {
    const r = this.room;
    if (!r) return;
    await this.ctx.storage.put('room', r.s);
    const times: number[] = [];
    const w = r.nextWake();
    if (w != null) times.push(w);
    if (r.s.stage === 'lobby' && r.s.members.some((m) => !m.cpu && !m.connected)) times.push(now + ROOM.lobbyDropMs);
    times.push(r.s.touchedAt + ROOM.disposeMs);
    await this.ctx.storage.setAlarm(Math.max(now + 30, Math.min(...times)));
  }

  async alarm() {
    const now = Date.now();
    const r = this.room;
    if (!r) return;
    if (!r.humansConnected() && now - r.s.touchedAt >= ROOM.disposeMs) {
      for (const ws of this.conns.keys()) ws.close(1000, 'disposed');
      this.conns.clear();
      this.room = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    r.dropStale(now);
    await this.afterChange(now);
  }
}
