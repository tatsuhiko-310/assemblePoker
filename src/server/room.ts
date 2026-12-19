// Durable Object: MatchRoom（§12-1）
// 2接続を保持し、Match エンジンでフェイズ進行・乱数生成・役判定・戦闘計算を行う。
// 制限時間・切断・破棄は setAlarm() で管理する。
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './worker';
import { BALANCE } from '../rules/constants';
import { Match, type MatchState } from '../game/match';
import type { ClientMsg, Seat, ServerMsg } from '../game/protocol';

interface Persisted {
  match: MatchState | null;
  tokens: [string | null, string | null];
  reservedAt: number | null;
}

interface Conn {
  seat: Seat | null;
}

function randomSeed(): number {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return b[0];
}

export class MatchRoom extends DurableObject<Env> {
  private match: Match | null = null;
  private tokens: [string | null, string | null] = [null, null];
  private reservedAt: number | null = null;
  private conns = new Map<WebSocket, Conn>();
  private disconnectedAt: [number | null, number | null] = [null, null];
  private lastSavedKey = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const p = await ctx.storage.get<Persisted>('room');
      if (p) {
        this.match = p.match ? new Match(p.match) : null;
        this.tokens = p.tokens;
        this.reservedAt = p.reservedAt;
        // 再起動直後は誰も接続していない扱い
        if (this.match) {
          const now = Date.now();
          for (const s of [0, 1] as Seat[]) {
            if (this.match.s.players[s].present) {
              this.match.setConnected(s, false);
              this.disconnectedAt[s] = now;
            }
          }
        }
      }
    });
  }

  private isActive(now: number): boolean {
    if (this.match && this.match.s.phase !== 'end' && this.match.s.players.some((p) => p.present)) return true;
    if (this.match?.s.phase === 'end' && this.match.s.endedAt && now - this.match.s.endedAt < BALANCE.room.disposeAfterEndMinutes * 60000)
      return true;
    if (this.reservedAt && now - this.reservedAt < BALANCE.room.reserveMinutes * 60000) return true;
    return false;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const now = Date.now();
    const code = url.searchParams.get('code') ?? '';

    if (url.pathname === '/reserve') {
      if (this.isActive(now)) return new Response('busy', { status: 409 });
      const hands = Number(url.searchParams.get('hands'));
      this.match = Match.create({ code, seed: randomSeed(), handCount: hands });
      this.tokens = [null, null];
      this.disconnectedAt = [null, null];
      this.reservedAt = now;
      await this.save(true);
      await this.schedule(now);
      return new Response('ok');
    }

    if (url.pathname === '/status') {
      const m = this.match;
      return Response.json({
        exists: !!m && this.isActive(now),
        phase: m?.s.phase ?? null,
        seatsTaken: m ? m.s.players.filter((p) => p.present).length : 0,
        handCount: m?.s.handCount ?? null,
      });
    }

    if (url.pathname === '/ws') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      this.conns.set(server, { seat: null });
      server.addEventListener('message', (ev) => {
        void this.onMessage(server, ev.data);
      });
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

  private broadcast(now: number) {
    if (!this.match) return;
    for (const [ws, c] of this.conns) {
      if (c.seat != null) this.send(ws, { type: 'state', view: this.match.view(c.seat, now) });
    }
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
    if (msg.type === 'join') {
      const m = this.match;
      if (!m || !this.isActive(now)) {
        this.send(ws, { type: 'error', message: 'その合い言葉の部屋は見つかりません' });
        return;
      }
      let seat = this.tokens.findIndex((t) => t && t === msg.token) as Seat | -1;
      if (seat === -1) {
        if (m.s.phase !== 'lobby') {
          this.send(ws, { type: 'error', message: 'この部屋はすでに対戦中です' });
          return;
        }
        seat = this.tokens.findIndex((t) => !t) as Seat | -1;
        if (seat === -1) {
          this.send(ws, { type: 'error', message: 'この部屋は満員です' });
          return;
        }
        this.tokens[seat] = String(msg.token || crypto.randomUUID());
        m.join(seat, String(msg.name ?? ''));
      }
      // 同じ席の古い接続は閉じる
      for (const [other, c] of this.conns) if (other !== ws && c.seat === seat) this.conns.set(other, { seat: null });
      conn.seat = seat;
      m.setConnected(seat, true);
      this.disconnectedAt[seat] = null;
      this.reservedAt = null;
      this.send(ws, { type: 'joined', seat, code: m.s.code });
      await this.afterChange(now);
      return;
    }
    if (conn.seat == null || !this.match) return;
    const err = this.match.handle(conn.seat, msg, now);
    if (err) this.send(ws, { type: 'error', message: err });
    await this.afterChange(now);
  }

  private async onClose(ws: WebSocket) {
    const c = this.conns.get(ws);
    this.conns.delete(ws);
    if (!c || c.seat == null || !this.match) return;
    const stillConnected = [...this.conns.values()].some((x) => x.seat === c.seat);
    if (stillConnected) return;
    const now = Date.now();
    this.match.setConnected(c.seat, false);
    this.disconnectedAt[c.seat] = now;
    await this.afterChange(now);
  }

  private async afterChange(now: number) {
    this.broadcast(now);
    await this.save(false);
    await this.schedule(now);
  }

  /** 永続化はフェイズ・ハンドの区切りでのみ行う（書き込み行数の節約、§12-2） */
  private async save(force: boolean) {
    const m = this.match;
    const key = m ? `${m.s.phase}:${m.s.handNo}:${m.s.players.map((p) => p.present).join()}` : 'none';
    if (!force && key === this.lastSavedKey) return;
    this.lastSavedKey = key;
    const p: Persisted = { match: m?.s ?? null, tokens: this.tokens, reservedAt: this.reservedAt };
    await this.ctx.storage.put('room', p);
  }

  private async schedule(now: number) {
    const times: number[] = [];
    const d = this.match?.nextDeadline();
    if (d != null) times.push(d);
    for (const t of this.disconnectedAt) if (t != null) times.push(t + BALANCE.timeouts.reconnect * 1000);
    if (this.match?.s.endedAt) times.push(this.match.s.endedAt + BALANCE.room.disposeAfterEndMinutes * 60000);
    if (this.reservedAt) times.push(this.reservedAt + BALANCE.room.reserveMinutes * 60000);
    if (times.length) await this.ctx.storage.setAlarm(Math.max(now + 50, Math.min(...times)));
    else await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    const now = Date.now();
    const m = this.match;
    if (m) {
      // 切断から60秒を超えたら残った側の勝利（§12-6）
      for (const s of [0, 1] as Seat[]) {
        const t = this.disconnectedAt[s];
        if (t != null && now - t >= BALANCE.timeouts.reconnect * 1000) {
          this.disconnectedAt[s] = null;
          if (m.s.phase === 'lobby') {
            // ロビーで抜けた場合は席を空ける
            m.s.players[s].present = false;
            m.s.players[s].ready = false;
            this.tokens[s] = null;
          } else m.forfeit(s, now);
        }
      }
      m.tick(now);
      // 終了後一定時間で状態を破棄し、コードを再利用可能にする
      if (m.s.endedAt && now - m.s.endedAt >= BALANCE.room.disposeAfterEndMinutes * 60000) {
        for (const ws of this.conns.keys()) ws.close(1000, 'disposed');
        this.conns.clear();
        this.match = null;
        this.tokens = [null, null];
        await this.ctx.storage.deleteAll();
        return;
      }
      if (this.reservedAt && now - this.reservedAt >= BALANCE.room.reserveMinutes * 60000 && !m.s.players.some((p) => p.present)) {
        this.match = null;
        this.reservedAt = null;
        await this.ctx.storage.deleteAll();
        return;
      }
    }
    await this.afterChange(now);
  }
}
