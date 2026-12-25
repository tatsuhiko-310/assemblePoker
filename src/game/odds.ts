// 場の最終合計 F の分布と、手札合計 H の勝率を厳密に計算する。
// 共倒れ率（デバッグ表示）と CPU の判断で共用する。
import { ADVENTURER, BOSS_SIZE, DUNGEON, TRAP, TRAP_COUNT, TRAP_EXTRA, sum } from '../rules/cards';
import { hintLikelihood, type Hint } from '../rules/hints';

/** F の上限（道の最大 4+2×トラップ枚数 と ボス2枚がすべて 5 の場合） */
const F_MAX = DUNGEON.max * (4 + TRAP_COUNT * TRAP_EXTRA + BOSS_SIZE);

/**
 * 卓に見えている場 board（道の置かれた分＋ボス2枚。未公開は null、トラップは 0）と、
 * （あれば）ボスについてのヒントから、F の確率分布を返す。添字が F。
 * 伏せた道の札もトラップでありうる（その場合さらに2枚伸びる）。ボスは数字カードだけから出る。
 */
export function boardTotalDist(board: readonly (number | null)[], hint: Hint | null, liarRate: number): number[] {
  const pathPart = board.slice(0, board.length - BOSS_SIZE);
  const bossPart = board.slice(board.length - BOSS_SIZE);
  const counts: number[] = [];
  for (let n = DUNGEON.min; n <= DUNGEON.max; n++) counts[n] = DUNGEON.copies;
  let traps = TRAP_COUNT;
  for (const c of board) {
    if (c == null) continue;
    if (c === TRAP) traps--;
    else counts[c]--;
  }
  const base = sum(board.filter((c): c is number => c != null));
  const hiddenPath = pathPart.filter((c) => c == null).length;
  const bossKnown = bossPart.map((c) => c);
  // ボスが両方公開済みならヒントは関係ない
  const useHint = hint && bossKnown.some((c) => c == null) ? hint : null;

  const memo = new Map<string, Float64Array>();
  const key = (need: number, t: number) => `${need}|${t}|${counts.slice(DUNGEON.min).join(',')}`;
  // 道の残り need 枚（トラップでさらに伸びる）とボスの未公開分を引いたときの、加算分の分布（重み付き）
  const rec = (need: number): Float64Array => {
    const k = key(need, traps);
    const hit = memo.get(k);
    if (hit) return hit;
    const out = new Float64Array(F_MAX + 1);
    let nums = 0;
    for (let n = DUNGEON.min; n <= DUNGEON.max; n++) nums += counts[n];
    if (need > 0) {
      const total = nums + traps;
      for (let n = DUNGEON.min; n <= DUNGEON.max; n++) {
        if (counts[n] <= 0) continue;
        const p = counts[n] / total;
        counts[n]--;
        const sub = rec(need - 1);
        counts[n]++;
        for (let f = 0; f + n <= F_MAX; f++) if (sub[f]) out[f + n] += p * sub[f];
      }
      if (traps > 0) {
        const p = traps / total;
        traps--;
        const sub = rec(need - 1 + TRAP_EXTRA);
        traps++;
        for (let f = 0; f <= F_MAX; f++) if (sub[f]) out[f] += p * sub[f];
      }
    } else {
      // ボス：未公開の枠を数字カードから順に引く
      const slots = bossKnown;
      const unknown = slots.filter((c) => c == null).length;
      if (unknown === 0) out[0] = 1;
      else if (unknown === 1) {
        const known = slots.find((c) => c != null)!;
        for (let n = DUNGEON.min; n <= DUNGEON.max; n++) {
          if (counts[n] <= 0) continue;
          const [a, b] = slots[0] == null ? [n, known] : [known, n];
          const w = (counts[n] / nums) * (useHint ? hintLikelihood(useHint, a, b, liarRate) : 1);
          out[n] += w;
        }
      } else {
        for (let a = DUNGEON.min; a <= DUNGEON.max; a++) {
          if (counts[a] <= 0) continue;
          const pa = counts[a] / nums;
          counts[a]--;
          for (let b = DUNGEON.min; b <= DUNGEON.max; b++) {
            if (counts[b] <= 0) continue;
            const w = pa * (counts[b] / (nums - 1)) * (useHint ? hintLikelihood(useHint, a, b, liarRate) : 1);
            out[a + b] += w;
          }
          counts[a]++;
        }
      }
    }
    memo.set(k, out);
    return out;
  };
  const add = rec(hiddenPath);
  const dist = new Array<number>(F_MAX + 1).fill(0);
  let total = 0;
  for (let f = 0; f + base <= F_MAX; f++) {
    dist[f + base] = add[f];
    total += add[f];
  }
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
