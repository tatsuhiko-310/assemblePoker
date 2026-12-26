// CPU。自分から見えるものだけで、装備を買うか・挑むかを期待値で決める。
import type { Hint } from '../rules/hints';
import type { RandomFn } from '../rules/random';
import { estimate, estimateWithOneMore, type Situation } from './odds';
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

/** その席から見た状況 */
export function situation(v: TableView, seat: number): Situation {
  const me = v.players[seat];
  // まだ撤退していない相手は挑んでくるものとみなす（挑むと決めた相手はもちろん）
  const rivals = v.players.filter((p, i) => i !== seat && !p.out && !p.folded).map((p) => p.equipCount);
  return { board: v.board, hand: me.hand ?? [], equip: me.equip ?? [], hint: v.myHint ? parseHint(v.myHint.line) : null, rivals };
}

/** 酒を頼むか。頼むなら客の番号 */
export function botDrink(v: TableView, seat: number, rand: RandomFn): number | null {
  const me = v.players[seat];
  if ((v.phase !== 'shop' && v.phase !== 'decide') || me.drank !== null || me.folded || me.out) return null;
  if (me.chips < v.drinkPrice + v.entryFee + 6 || v.reward < 16) return null;
  const { clear } = estimate(situation(v, seat), rand, 60);
  // 踏破できるかどうか読めないときだけ、強気なほど頼みやすい
  if (clear < 0.2 || clear > 0.8) return null;
  const a = v.tuning.aggression / 100;
  if (rand() > 0.15 + 0.25 * a) return null;
  return Math.floor(rand() * v.patrons.length);
}

export function botAct(v: TableView, seat: number, rand: RandomFn): Action {
  const L = v.legal;
  if (!L) return { type: 'pass' };
  const a = v.tuning.aggression / 100;
  const sit = situation(v, seat);
  const now = estimate(sit, rand);
  if (L.phase === 'decide') {
    if (!L.canGo) return { type: 'retreat' };
    // 期待できる報酬が入場料を上回れば挑む（強気なほど甘く見る）
    return now.win * v.reward * (0.85 + 0.3 * a) > L.entry ? { type: 'go' } : { type: 'retreat' };
  }
  if (!L.canBuy) return { type: 'pass' };
  // 入場料を払えなくなる買い方はしない
  const me = v.players[seat];
  if (me.chips - L.price < L.entry) return { type: 'pass' };
  const more = estimateWithOneMore(sit, rand);
  const gain = (more.win - now.win) * v.reward * (0.85 + 0.3 * a) - L.price;
  return gain > 0 ? { type: 'buy' } : { type: 'pass' };
}
