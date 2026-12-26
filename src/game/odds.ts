// 踏破の見込みをモンテカルロで見積もる。CPU の判断と、ソロのデバッグ表示で使う。
// 使うのは「その席から見えるもの」だけ：公開済みの魔物、自分の手札と装備、聞いたヒント、相手が買った装備の枚数。
import { BOSS_SIZE, adventurerDeck, dVal, dungeonDeck, equipDeck, margin } from '../rules/cards';
import { hintLikelihood, type Hint } from '../rules/hints';
import { shuffle, type RandomFn } from '../rules/random';

export interface Situation {
  board: readonly (number | null)[];
  hand: readonly number[];
  equip: readonly number[];
  hint: Hint | null;
  /** 一緒に挑みそうな相手が買った装備の枚数 */
  rivals: readonly number[];
}

export interface Odds {
  /** 自分が踏破できる確率 */
  clear: number;
  /** 報酬を取れる期待割合（山分けは按分） */
  win: number;
}

function removeOne(arr: number[], v: number) {
  const i = arr.indexOf(v);
  if (i >= 0) arr.splice(i, 1);
}

/** extra を足した装備で挑んだときの見込み。samples 回の試行で見積もる */
export function estimate(sit: Situation, rand: RandomFn, samples = 160, extra: number[] = []): Odds {
  const known = sit.board.filter((c): c is number => c != null);
  const deckRest = dungeonDeck().filter((c) => !known.includes(c));
  const hiddenIdx = sit.board.map((c, i) => (c == null ? i : -1)).filter((i) => i >= 0);
  const bossAt = sit.board.length - BOSS_SIZE;
  const advRest = adventurerDeck();
  for (const h of sit.hand) removeOne(advRest, h);
  const eqRest = equipDeck();
  for (const e of sit.equip) removeOne(eqRest, e);
  const mine = [...sit.equip, ...extra];
  let clear = 0;
  let win = 0;
  let weight = 0;
  for (let k = 0; k < samples; k++) {
    const rest = shuffle([...deckRest], rand);
    const d = [...sit.board] as number[];
    hiddenIdx.forEach((i, j) => (d[i] = rest[j]));
    // ヒント（ボス2枚の数字について）で重みづけ
    const w = sit.hint ? hintLikelihood(sit.hint, dVal(d[bossAt]), dVal(d[bossAt + 1])) : 1;
    if (w === 0) continue;
    weight += w;
    const m = margin(sit.hand, mine, d);
    if (m < 0) continue;
    clear += w;
    const adv = shuffle([...advRest], rand);
    const eq = shuffle([...eqRest], rand);
    let a = 0;
    let e = 0;
    let beaten = false;
    let ties = 0;
    for (const n of sit.rivals) {
      const om = margin([adv[a++], adv[a++]], eq.slice(e, e + n), d);
      e += n;
      if (om > m) {
        beaten = true;
        break;
      }
      if (om === m) ties++;
    }
    if (!beaten) win += w / (1 + ties);
  }
  if (weight === 0) return { clear: 0, win: 0 };
  return { clear: clear / weight, win: win / weight };
}

/** 装備をもう1枚買った場合の平均の見込み（中身は残りの装備山札からの平均） */
export function estimateWithOneMore(sit: Situation, rand: RandomFn, samples = 160): Odds {
  const eqRest = equipDeck();
  for (const e of sit.equip) removeOne(eqRest, e);
  // 中身の種類ごとに、残り枚数で重みづけする
  const kinds = [...new Set(eqRest)];
  let clear = 0;
  let win = 0;
  for (const kind of kinds) {
    const p = eqRest.filter((x) => x === kind).length / eqRest.length;
    const o = estimate(sit, rand, Math.max(24, Math.round(samples / 3)), [kind]);
    clear += p * o.clear;
    win += p * o.win;
  }
  return { clear, win };
}
