// CPU。自分の手札・公開済みの場・聞いたヒントだけを使い、場の分布を厳密に計算して判断する。
import { sum } from '../rules/cards';
import type { Hint } from '../rules/hints';
import type { RandomFn } from '../rules/random';
import { boardTotalDist, bustRate, equity, opponentHandDist } from './odds';
import type { Action } from './table';
import type { TableView } from './view';

/** CPU が聞いたヒントは台詞から中身を読み取る（客の口調で種類が分かる） */
export function parseHint(line: string): Hint | null {
  let m = line.match(/^奥にいるのは (\d+) だ/);
  if (m) return { kind: 'exact', value: Number(m[1]), line };
  m = line.match(/^合わせて (\d+) から (\d+)/);
  if (m) return { kind: 'band', lo: Number(m[1]), hi: Number(m[2]), line };
  if (line.startsWith('荒れてる')) return { kind: 'rough', high: true, line };
  if (line.startsWith('大したこと')) return { kind: 'rough', high: false, line };
  if (line.includes('偶数だ')) return { kind: 'parity', even: true, line };
  if (line.includes('奇数だ')) return { kind: 'parity', even: false, line };
  return null;
}

export interface BotThought {
  bust: number;
  equity: number;
}

export function think(v: TableView, seat: number): BotThought {
  const me = v.players[seat];
  const H = sum(me.hand ?? []);
  const hint = v.myHint ? parseHint(v.myHint.line) : null;
  const dist = boardTotalDist(v.board, hint);
  const opponents = v.players.filter((p, i) => i !== seat && !p.out && !p.folded).length;
  return { bust: bustRate(H, dist), equity: equity(H, dist, opponentHandDist(me.hand ?? []), Math.max(1, opponents)) };
}

/** 酒を頼むか。頼むなら客の番号 */
export function botDrink(v: TableView, seat: number, rand: RandomFn): number | null {
  const me = v.players[seat];
  if (v.phase !== 'bet' || me.drank !== null || me.folded || me.allIn || me.out) return null;
  if (me.chips <= v.drinkPrice * 5) return null;
  const { bust } = think(v, seat);
  // 生死が読めないときだけ、強気なほど頼みやすい
  if (bust < 0.12 || bust > 0.88) return null;
  const a = v.tuning.aggression / 100;
  if (rand() > 0.1 + 0.2 * a) return null;
  return Math.floor(rand() * v.patrons.length);
}

/** 残機1つの重さをゴールドに換算する（残機が少ないほど重い） */
function lifeValue(chips: number, lives: number): number {
  // 1機＝持ち金の9割、2機＝3割強、3機＝2割弱、5機＝1割弱
  return (chips * 0.9) / Math.pow(Math.max(1, lives), 1.5);
}

export function botAct(v: TableView, seat: number, rand: RandomFn): Action {
  const L = v.legal;
  if (!L) return { type: 'fold' };
  const me = v.players[seat];
  const a = v.tuning.aggression / 100;
  const { bust, equity: eq } = think(v, seat);
  const pot = v.pot;
  const toCall = L.call;
  // ショーダウンで落ちたときに失う残機の重さ（見込み）
  const lifeRisk = bust * lifeValue(me.chips + me.bet, me.lives);
  // 残機の少ない相手がいるほど、強く張って降ろしにいく
  const rivals = v.players.filter((p, i) => i !== seat && !p.out && !p.folded);
  const pressure = rivals.length ? rivals.filter((p) => p.lives <= 1).length / rivals.length + rivals.filter((p) => p.lives === 2).length / rivals.length / 3 : 0;
  // 自分の残機が少ないと、ハッタリは控える（コールされて落ちれば終わり）
  const caution = me.lives <= 1 ? 0.4 : 1;
  const bluff = rand() < (a * 0.18 + pressure * 0.25) * (1 - bust) * caution;
  const sizeTo = (frac: number) => {
    const want = v.currentBet + Math.max(v.minRaise, Math.round(pot * frac));
    return Math.min(L.raiseMax, Math.max(L.raiseMin, want));
  };
  const strong = 0.62 - 0.15 * a;
  const press = pressure > 0.3 ? 0.5 : 0;
  if (toCall === 0) {
    if (L.canRaise && (eq > strong || bluff)) return { type: 'raise', to: sizeTo(0.4 + 0.5 * a + press + (eq > 0.85 ? 0.4 : 0)) };
    // このまま進むと落ちて残機を失う見込みが大きいなら、タダでも降りる
    if (eq * pot < lifeRisk * 0.8 && bust > 0.55) return { type: 'fold' };
    return { type: 'check' };
  }
  const odds = toCall / (pot + toCall);
  // 払う額が持ち分に対して大きいほど慎重に
  const commit = toCall / Math.max(1, me.chips + me.bet);
  // 残機を失う見込みも、払う額に足して考える
  const oddsL = (toCall + lifeRisk) / (pot + toCall);
  if (eq < Math.max(odds * (0.9 + commit * 0.6 - a * 0.2), oddsL * (0.9 - a * 0.2)) && !bluff) return { type: 'fold' };
  if (L.canRaise && eq > strong + 0.12 && rand() < 0.5 + 0.4 * a) return { type: 'raise', to: sizeTo(0.6 + 0.5 * a + press) };
  return { type: 'call' };
}
