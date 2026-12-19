// 7枚 → 役判定・キッカー比較（§8-5）
import { type Card, mkLabel } from './cards';

export const HAND_NAMES = [
  'ハイカード',
  'ワンペア',
  'ツーペア',
  'スリーカード',
  'ストレート',
  'フラッシュ',
  'フルハウス',
  'フォーカード',
  'ストレートフラッシュ',
] as const;

export interface HandRank {
  /** 0=ハイカード … 8=ストレートフラッシュ */
  category: number;
  /** 役を構成する札→キッカーの順に並んだ比較用ランク（Mk.01 は 14） */
  tiebreak: number[];
  /** 最強の5枚 */
  cards: Card[];
  /** 役を構成する札（ハイライト用） */
  madeCards: Card[];
  name: string;
  /** 型番つきの表示用ラベル */
  label: string;
}

/** 役判定上のランク。Mk.01 は最強（14） */
export function rankValue(mk: number): number {
  return mk === 1 ? 14 : mk;
}

function rankLabel(v: number): string {
  return mkLabel(v === 14 ? 1 : v);
}

function evaluate5(cards: Card[]): { category: number; tiebreak: number[]; made: Card[] } {
  const vals = cards.map((c) => rankValue(c.mk)).sort((a, b) => b - a);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const uniq = [...new Set(vals)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
    else if (uniq[0] === 14 && uniq[1] === 5 && uniq[4] === 2) straightHigh = 5; // Mk.01-02-03-04-05
  }
  // 枚数→ランクの降順でグループ化
  const counts = new Map<number, number>();
  for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const order = groups.map((g) => g[0]);
  const madeOf = (ranks: number[]) => cards.filter((c) => ranks.includes(rankValue(c.mk)));

  if (straightHigh && flush) return { category: 8, tiebreak: [straightHigh], made: cards };
  if (groups[0][1] === 4) return { category: 7, tiebreak: order, made: madeOf([order[0]]) };
  if (groups[0][1] === 3 && groups[1][1] === 2) return { category: 6, tiebreak: order, made: cards };
  if (flush) return { category: 5, tiebreak: vals, made: cards };
  if (straightHigh) return { category: 4, tiebreak: [straightHigh], made: cards };
  if (groups[0][1] === 3) return { category: 3, tiebreak: order, made: madeOf([order[0]]) };
  if (groups[0][1] === 2 && groups[1][1] === 2) return { category: 2, tiebreak: order, made: madeOf([order[0], order[1]]) };
  if (groups[0][1] === 2) return { category: 1, tiebreak: order, made: madeOf([order[0]]) };
  return { category: 0, tiebreak: vals, made: [cards.find((c) => rankValue(c.mk) === vals[0])!] };
}

function compareRaw(a: { category: number; tiebreak: number[] }, b: { category: number; tiebreak: number[] }): number {
  if (a.category !== b.category) return a.category - b.category;
  for (let i = 0; i < Math.max(a.tiebreak.length, b.tiebreak.length); i++) {
    const d = (a.tiebreak[i] ?? 0) - (b.tiebreak[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function describe(category: number, tb: number[], _cards: Card[]): string {
  const name = HAND_NAMES[category];
  switch (category) {
    case 8:
    case 4: {
      const high = tb[0];
      const seq = high === 5 ? [1, 2, 3, 4, 5] : [high - 4, high - 3, high - 2, high - 1, high];
      return `${name}（${seq.map((v, i) => (i === 0 ? rankLabel(v) : String(v === 14 ? 1 : v).padStart(2, '0'))).join('-')}）`;
    }
    case 7:
    case 3:
    case 1:
      return `${name} (${rankLabel(tb[0])})`;
    case 6:
      return `${name} (${rankLabel(tb[0])} / ${rankLabel(tb[1])})`;
    case 2:
      return `${name} (${rankLabel(tb[0])} / ${rankLabel(tb[1])})`;
    case 5:
      return `${name} (${rankLabel(tb[0])}高)`;
    default:
      return `${name} (${rankLabel(tb[0])})`;
  }
}

/** 5〜7枚から最強の5枚で役を判定する */
export function evaluateHand(cards: Card[]): HandRank {
  if (cards.length < 5) {
    // ショーダウン前の途中経過表示用：枚数が足りないときはそのまま評価（ペア等のみ）
    const vals = cards.map((c) => rankValue(c.mk)).sort((a, b) => b - a);
    const counts = new Map<number, number>();
    for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1);
    const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    const order = groups.map((g) => g[0]);
    let category = 0;
    if (groups[0]?.[1] === 4) category = 7;
    else if (groups[0]?.[1] === 3) category = 3;
    else if (groups[0]?.[1] === 2 && groups[1]?.[1] === 2) category = 2;
    else if (groups[0]?.[1] === 2) category = 1;
    const madeRanks = category === 2 ? [order[0], order[1]] : category > 0 ? [order[0]] : [vals[0]];
    return {
      category,
      tiebreak: category ? order : vals,
      cards,
      madeCards: cards.filter((c) => madeRanks.includes(rankValue(c.mk))),
      name: HAND_NAMES[category],
      label: describe(category, category ? order : vals, cards),
    };
  }
  let best: { category: number; tiebreak: number[]; made: Card[]; cards: Card[] } | null = null;
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            const r = evaluate5(five);
            if (!best || compareRaw(r, best) > 0) best = { ...r, cards: five };
          }
  const r = best!;
  return {
    category: r.category,
    tiebreak: r.tiebreak,
    cards: r.cards,
    madeCards: r.made,
    name: HAND_NAMES[r.category],
    label: describe(r.category, r.tiebreak, r.cards),
  };
}

/** 正なら a の勝ち、負なら b の勝ち、0 は完全一致（ハンド無効） */
export function compareHands(a: HandRank, b: HandRank): number {
  return compareRaw(a, b);
}

/** 高速版：比較用の数値のみ（CPU のモンテカルロ用） */
export function handScore(cards: Card[]): number {
  let best = -1;
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const r = evaluate5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            let s = r.category;
            for (let i = 0; i < 5; i++) s = s * 16 + (r.tiebreak[i] ?? 0);
            if (s > best) best = s;
          }
  return best;
}

/** キッカー表示（役を構成しない札の型番、降順） */
export function kickerLabels(h: HandRank): string[] {
  const made = new Set(h.madeCards.map((c) => c.id));
  return h.cards
    .filter((c) => !made.has(c.id))
    .map((c) => rankValue(c.mk))
    .sort((a, b) => b - a)
    .map(rankLabel);
}
