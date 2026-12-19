// ソロモード：ブラウザ内で Match エンジンを動かし、席1を CPU が担当する。
import { Match, type MatchState } from '../game/match';
import { botAct } from '../game/bot';
import { createRng } from '../rules/random';
import type { ClientMsg, ServerMsg } from '../game/protocol';
import type { Connection } from './net';

const CPU_NAMES = ['ジャンク屋ゴウ', 'スクラップ卿', '鉄くずのミナ', 'ボルト商会'];

export class LocalHost implements Connection {
  onMessage: (msg: ServerMsg) => void = () => {};
  onStatus: (status: 'connecting' | 'open' | 'closed') => void = () => {};
  readonly solo = true;
  match: Match;
  private timer: number | undefined;
  private rng = createRng((Math.random() * 2 ** 32) >>> 0);
  private closed = false;

  constructor(name: string, handCount: number, restore?: MatchState) {
    if (restore) this.match = new Match(restore);
    else {
      this.match = Match.create({ code: 'SOLO', seed: (Math.random() * 2 ** 32) >>> 0, handCount, useTimeouts: false });
      this.match.join(0, name);
      this.match.join(1, CPU_NAMES[Math.floor(Math.random() * CPU_NAMES.length)]);
    }
    setTimeout(() => {
      this.onStatus('open');
      this.onMessage({ type: 'joined', seat: 0, code: 'SOLO' });
      if (!restore) this.match.handle(0, { type: 'ready' }, Date.now());
      this.emit();
    }, 0);
  }

  send(msg: ClientMsg) {
    if (msg.type === 'ping' || msg.type === 'join') return;
    const err = this.match.handle(0, msg, Date.now());
    if (err) this.onMessage({ type: 'error', message: err });
    this.emit();
  }

  private emit() {
    if (this.closed) return;
    this.onMessage({ type: 'state', view: this.match.view(0, Date.now()) });
    this.scheduleBot();
  }

  private scheduleBot() {
    clearTimeout(this.timer);
    const kind = this.match.pending(1);
    if (!kind) return;
    const delay = kind === 'bet' ? 700 + Math.random() * 900 : kind === 'result' || kind === 'ready-lobby' ? 50 : 900;
    this.timer = window.setTimeout(() => {
      const v = this.match.view(1, Date.now());
      const msg = botAct(v, this.match.pending(1), this.rng.next);
      if (msg) this.match.handle(1, msg, Date.now());
      this.emit();
    }, delay);
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
  }
}
