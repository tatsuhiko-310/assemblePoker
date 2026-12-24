// 場の最終合計 F の分布と、手札合計 H の勝率を厳密に計算する。
// 共倒れ率（デバッグ表示）と CPU の判断で共用する。
import { ADVENTURER, BOARD_SIZE, DUNGEON, sum } from '../rules/cards';
import { hintLikelihood, type Hint } from '../rules/hints';

/** 公開済みの場 shown と（あれば）ヒントから、F の確率分布を返す。添字が F */
export function boardTotalDist(shown: readonly number[], hint: Hint | null, liarRate: number): number[] {
  const counts: number[] = [];
  for (let n = DUNGEON.min; n <= DUNGEON.max; n++) counts[n] = DUNGEON.copies;
  for (const c of shown) counts[c]--;
  let left = (DUNGEON.max - DUNGEON.min + 1) * DUNGEON.copies - shown.length;
  const k = BOARD_SIZE - shown.length;
  const base = sum(shown);
  const dist = new Array<number>(DUNGEON.max * BOARD_SIZE + 1).fill(0);
  const slot: number[] = [];
  let total = 0;
  const rec = (depth: number, w: number, s: number) => {
    if (depth === k) {
      let weight = w;
      // 最後の2枚（5枚目・6枚目）がヒントの対象
      if (hint) weight *= hintLikelihood(hint, slot[k - 2], slot[k - 1], liarRate);
      if (weight > 0) {
        dist[s] += weight;
        total += weight;
      }
      return;
    }
    for (let n = DUNGEON.min; n <= DUNGEON.max; n++) {
      if (counts[n] <= 0) continue;
      const p = counts[n] / left;
      counts[n]--;
      left--;
      slot[depth] = n;
      rec(depth + 1, w * p, s + n);
      counts[n]++;
      left++;
    }
  };
  // ヒントは伏せた2枚が未公開のときだけ意味がある
  if (k < 2) hint = null;
  rec(0, 1, base);
  if (total > 0) for (let i = 0; i < dist.length; i++) dist[i] /= total;
  return dist;
}

/** 手札が H のとき、場に届かない確率 */
export function bustRate(H: number, dist: readonly number[]): number {
  let p = 0;
  for (let F = H + 1; F < dist.length; F++) p += dist[F];
  return p;
}

/** 自分の手札を除いた冒険者山札から2枚引いたときの合計の分布 */
export function opponentHandDist(myHand: readonly number[]): number[] {
  const deck: number[] = [];
  const used = [...myHand];
  for (let n = ADVENTURER.min; n <= ADVENTURER.max; n++)
    for (let i = 0; i < ADVENTURER.copies; i++) {
      const j = used.indexOf(n);
      if (j >= 0) used.splice(j, 1);
      else deck.push(n);
    }
  const d = new Array<number>(ADVENTURER.max * 2 + 1).fill(0);
  let tot = 0;
  for (let i = 0; i < deck.length; i++)
    for (let j = i + 1; j < deck.length; j++) {
      d[deck[i] + deck[j]]++;
      tot++;
    }
  return d.map((x) => x / tot);
}

/**
 * 手札 H で、相手 opponents 人（独立とみなす）と勝負したときの期待取り分（0〜1）。
 * 場に届いたうえで、相手が誰も「場以上かつ自分より近い」にならなければ勝ち。同点は折半。
 */
export function equity(H: number, dist: readonly number[], opp: readonly number[], opponents: number): number {
  let eq = 0;
  for (let F = 0; F < dist.length && F <= H; F++) {
    const pF = dist[F];
    if (pF === 0) continue;
    let better = 0;
    for (let h = F; h < H; h++) better += opp[h] ?? 0;
    const tie = opp[H] ?? 0;
    const clear = 1 - better - tie;
    // 同点の相手 t 人と山分け：Σ C(n,t) tie^t clear^(n−t) / (t+1)
    let share = 0;
    for (let t = 0; t <= opponents; t++) share += (binom(opponents, t) * tie ** t * clear ** (opponents - t)) / (t + 1);
    eq += pF * share;
  }
  return eq;
}

function binom(n: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}
