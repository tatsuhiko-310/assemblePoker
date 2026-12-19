// 戦闘ログ配列の再生（倍速・スキップ）。ゲージや HP はすべてログの時刻 t から求める（§16-1）。
import type { LogEntry, Side, UnitSnapshot } from '../rules/battle';
import { BALANCE } from '../rules/constants';

export interface FighterState {
  snap: UnitSnapshot;
  hp: number;
  lastAct: number;
  readyAt: Record<string, number>;
  flash: number; // 最後に被弾した時刻
  firing: number; // 最後に撃った時刻
}

export interface ReplayFrame {
  t: number;
  round: number;
  fighters: Partial<Record<Side, FighterState>>;
  downs: Record<Side, number>;
  lines: { t: number; text: string; side: Side | null; tone: 'hit' | 'miss' | 'ko' | 'info' }[];
  done: boolean;
  winner: Side | 'draw' | null;
}

const PAUSE_AFTER_KO = 1.2; // 撃破演出の間（ログ時刻ではなく再生時間）

export class Replay {
  private i = 0;
  private frame: ReplayFrame;
  /** ログ時刻 */
  t = 0;
  speed = 1;
  private pause = 0;
  readonly endT: number;

  constructor(
    private log: LogEntry[],
    private names: Record<string, string>,
  ) {
    this.frame = { t: 0, round: 0, fighters: {}, downs: { A: 0, B: 0 }, lines: [], done: false, winner: null };
    this.endT = log.length ? log[log.length - 1].t : 0;
    this.consume(0);
  }

  private name(id: string) {
    return this.names[id] ?? id;
  }

  private consume(upto: number): boolean {
    const f = this.frame;
    let sawKo = false;
    while (this.i < this.log.length && this.log[this.i].t <= upto + 1e-9) {
      const e = this.log[this.i++];
      switch (e.kind) {
        case 'round':
          f.round = e.round;
          for (const side of ['A', 'B'] as Side[]) {
            const prev = f.fighters[side];
            const snap = e[side];
            f.fighters[side] = { snap, hp: snap.hp, lastAct: e.t, readyAt: {}, flash: -9, firing: -9 };
            if (!prev || prev.snap.unit !== snap.unit) f.lines.push({ t: e.t, text: `${snap.name} 出撃`, side, tone: 'info' });
          }
          break;
        case 'act': {
          const a = f.fighters[e.actor];
          if (a) a.lastAct = e.t;
          break;
        }
        case 'fire': {
          const a = f.fighters[e.actor];
          const d = f.fighters[e.actor === 'A' ? 'B' : 'A'];
          if (a) {
            a.firing = e.t;
            if (e.reloadUntil != null) a.readyAt[e.slot] = e.reloadUntil;
          }
          if (d) {
            d.hp = e.targetHp;
            if (e.hit) d.flash = e.t;
          }
          const wname = { assault: 'アサルト', ballista: 'バリスタ', beam: 'ビーム', cannon: 'カノン' }[e.weapon];
          const res = e.hit && e.resisted > 0.05 ? `（耐性 −${Math.round(e.resisted)}）` : '';
          f.lines.push({
            t: e.t,
            side: e.actor,
            tone: e.hit ? 'hit' : 'miss',
            text: `${this.name(e.unit)} ${wname}Mk.${String(e.mk).padStart(2, '0')} → ${e.hit ? `命中 ${Math.round(e.damage)}ダメージ${res}` : '回避された'}`,
          });
          break;
        }
        case 'ko':
          f.downs[e.side]++;
          f.lines.push({ t: e.t, side: e.side, tone: 'ko', text: `${this.name(e.unit)} 撃破！` });
          sawKo = true;
          break;
        case 'timeout':
          f.lines.push({ t: e.t, side: null, tone: 'info', text: `${BALANCE.battle.timeLimitSeconds}秒経過 — 残HP割合で判定` });
          break;
        case 'heal': {
          const h = f.fighters[e.side];
          if (h) h.hp = e.hp;
          f.lines.push({ t: e.t, side: e.side, tone: 'info', text: `${this.name(e.unit)} 応急修理 +${Math.round(e.amount)}` });
          break;
        }
        case 'end':
          f.done = true;
          f.winner = e.winner;
          break;
      }
    }
    return sawKo;
  }

  /** 実時間 dt 秒ぶん進める */
  advance(dt: number): ReplayFrame {
    if (this.frame.done) return this.current();
    if (this.pause > 0) {
      this.pause -= dt;
      return this.current();
    }
    this.t = Math.min(this.endT, this.t + dt * this.speed);
    if (this.consume(this.t)) this.pause = PAUSE_AFTER_KO;
    return this.current();
  }

  skip(): ReplayFrame {
    this.t = this.endT;
    this.pause = 0;
    this.consume(Infinity);
    return this.current();
  }

  current(): ReplayFrame {
    this.frame.t = this.t;
    return this.frame;
  }
}

export function atbRatio(f: FighterState, t: number): number {
  return Math.max(0, Math.min(1, (t - f.lastAct) / f.snap.interval));
}

export function reloadRatio(f: FighterState, slot: string, reload: number, t: number): number {
  const ready = f.readyAt[slot];
  if (ready == null) return 1;
  return Math.max(0, Math.min(1, 1 - (ready - t) / reload));
}
