// CPU：自分の手札2枚と公開情報だけを見て判断する
import { type Card, POOL } from '../rules/cards';
import { bestRating } from '../rules/build';
import type { RandomFn } from '../rules/random';
import type { Action, Table } from './table';

/** 公開済みの場のカード */
export function visibleBoard(t: Table): Card[] {
  const n = t.s.street === 0 ? 0 : t.s.street + 2;
  return t.s.phase === 'bet' ? t.s.board.slice(0, n) : t.s.board;
}

/** 見えていないカードを配り直して、自分の機体の評価値が最上位になる割合を見積もる */
export function estimateEquity(t: Table, seat: number, rand: RandomFn, samples = 120): number {
  const s = t.s;
  const ch = t.chassisOf(seat);
  const me = s.seats[seat].hole;
  const board = visibleBoard(t);
  const known = new Set([...me, ...board].map((c) => c.id));
  const rest = POOL.filter((c) => !known.has(c.id));
  const oppSeats = s.seats.map((_, i) => i).filter((i) => i !== seat && t.inHand(i));
  const opps = oppSeats.length;
  const need = 5 - board.length;
  let score = 0;
  for (let k = 0; k < samples; k++) {
    const deck = [...rest];
    const take = need + opps * 2;
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(rand() * (deck.length - i));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const full = [...board, ...deck.slice(0, need)];
    const mine = bestRating([...me, ...full], ch, s.tuning);
    let best = 0;
    let ties = 0;
    for (let o = 0; o < opps; o++) {
      const r = bestRating([deck[need + o * 2], deck[need + o * 2 + 1], ...full], t.chassisOf(oppSeats[o]), s.tuning);
      if (r > best) best = r;
      if (Math.abs(r - mine) < 1e-9) ties++;
    }
    if (mine > best + 1e-9) score += 1;
    else if (Math.abs(mine - best) < 1e-9) score += 1 / (ties + 1);
  }
  return score / samples;
}

export function decide(t: Table, seat: number, rand: RandomFn): Action {
  const s = t.s;
  const l = t.legal(seat)!;
  const p = s.seats[seat];
  const players = s.seats.filter((_, i) => t.inHand(i)).length;
  const eq = estimateEquity(t, seat, rand);
  const pot = t.pot();
  const toCall = l.call ?? 0;
  const potOdds = toCall / (pot + toCall || 1);
  const fair = 1 / players;
  const bb = s.tuning.bb;
  const noise = (rand() - 0.5) * 0.12;
  const strength = eq + noise;
  const short = p.chips <= bb * 6;

  // 強い：レイズ（短いスタックはオールイン）
  if (strength > Math.min(0.85, fair * 1.7) && (l.raiseMin != null || short)) {
    if (short || l.raiseMin == null) return { type: 'allin' };
    const target = Math.round((s.currentBet + pot * (0.5 + rand() * 0.5)) / 100) * 100;
    const to = Math.max(l.raiseMin, Math.min(l.raiseMax!, target));
    return to >= l.raiseMax! ? { type: 'allin' } : { type: 'raise', to };
  }
  // ときどきブラフ
  if (l.check && l.raiseMin != null && rand() < 0.08) return { type: 'raise', to: l.raiseMin };
  if (l.check) return { type: 'check' };
  // コールの判断：ポットオッズ＋少しの余裕
  if (strength > potOdds + 0.04 || (toCall <= bb && strength > fair * 0.6)) return { type: 'call' };
  if (short && strength > fair * 0.9) return { type: 'allin' };
  return { type: 'fold' };
}
