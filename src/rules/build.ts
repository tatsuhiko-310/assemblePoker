// ロボットの組み立てと性能計算。すべて加算：S = S_base + ΣP_i + B_c + B_s + B_f
import { type Card, type Chassis, PARTS, matchesAffinity } from './cards';
import { BASE, BONUS_VALUES, PART_VALUES, type Stats, type Tuning, ZERO, addStats, rating } from './params';

export interface Build {
  /** 装備したカード（最大5枠。コアのみ2枚まで＝2枠） */
  cards: Card[];
  stats: Stats;
  base: Stats;
  parts: Stats;
  complete: boolean;
  suit: boolean;
  affinityCount: number;
  bonus: { complete: Stats; suit: Stats; affinity: Stats };
  rating: number;
}

const scaleRed = (s: Stats, t: Tuning): Stats => ({ ...s, red: s.red * t.reductionScale });

export function baseStats(ch: Chassis, t: Tuning): Stats {
  const std = BASE.standard;
  const b = BASE[ch.tendency];
  const spread = {
    mob: std.mob + (b.mob - std.mob) * t.tendencySpread,
    fire: std.fire + (b.fire - std.fire) * t.tendencySpread,
    hp: std.hp + (b.hp - std.hp) * t.tendencySpread,
    red: std.red + (b.red - std.red) * t.tendencySpread,
  };
  return scaleRed(
    { mob: spread.mob * t.baseScale, fire: spread.fire * t.baseScale, hp: spread.hp * t.baseScale, red: spread.red * t.baseScale },
    t,
  );
}

export function partValue(c: Card): Stats {
  if (c.part === 'core') return PART_VALUES.core;
  return PART_VALUES[c.part][c.kind as 'A' | 'B'];
}

/** コアは素体と同じスートのものしか組み込めない（他の部位はどのスートでも可） */
export function canEquip(c: Card, ch: Chassis): boolean {
  return c.part !== 'core' || c.suit === ch.suit;
}

/** 装備の組が枠のルールを満たすか（同じ部位は1つまで、コアのみ2枚まで、合計5枠。素体を渡すとコアのスートも見る） */
export function isValidLoadout(cards: Card[], ch?: Chassis): boolean {
  if (cards.length > 5) return false;
  if (ch && !cards.every((c) => canEquip(c, ch))) return false;
  const n: Record<string, number> = {};
  for (const c of cards) n[c.part] = (n[c.part] ?? 0) + 1;
  for (const p of PARTS) if ((n[p] ?? 0) > (p === 'core' ? 2 : 1)) return false;
  return true;
}

/** B_c：コアを除く4部位（右腕・左腕・エンジン・装甲）が揃っていれば成立。コアの有無は問わない */
export const COMPLETE_PARTS = ['rarm', 'larm', 'engine', 'armor'] as const;

export function computeBuild(cards: Card[], ch: Chassis, t: Tuning): Build {
  const base = baseStats(ch, t);
  let parts = ZERO;
  for (const c of cards) parts = addStats(parts, partValue(c));
  parts = scaleRed(parts, t);
  // B_c：コア以外の4部位が揃っている
  const complete = COMPLETE_PARTS.every((p) => cards.some((c) => c.part === p));
  // B_s：装備したカードのスートが全て同じ（最少枚数あり）
  const suit = cards.length >= t.suitMinCards && cards.every((c) => c.suit === cards[0].suit);
  // B_f：適正に合致するカード1枚ごと
  const affinityCount = cards.filter((c) => matchesAffinity(ch, c)).length;
  const bComplete = complete ? scaleRed(addStats(ZERO, BONUS_VALUES.complete, t.completeBonus), t) : ZERO;
  const bSuit = suit ? scaleRed(addStats(ZERO, BONUS_VALUES.suit, t.suitBonus), t) : ZERO;
  const per = addStats(ZERO, BONUS_VALUES.affinity, t.affinity);
  const bAff = scaleRed(addStats(ZERO, per, affinityCount), t);
  let stats = addStats(base, parts);
  stats = addStats(stats, bComplete);
  stats = addStats(stats, bSuit);
  stats = addStats(stats, bAff);
  return { cards, stats, base, parts, complete, suit, affinityCount, bonus: { complete: bComplete, suit: bSuit, affinity: bAff }, rating: rating(stats) };
}

const PART_BIT: Record<string, number> = { rarm: 0, larm: 1, engine: 2, armor: 3, core: 4 };

/** 評価値は加算式なので、カードごとの寄与をスカラーにしてから組み合わせを全探索する */
function bestMask(available: Card[], ch: Chassis, t: Tuning): number {
  const n = available.length;
  const baseR = rating(baseStats(ch, t));
  const per = addStats(ZERO, BONUS_VALUES.affinity, t.affinity);
  const affR = rating(scaleRed(per, t));
  const compR = rating(scaleRed(addStats(ZERO, BONUS_VALUES.complete, t.completeBonus), t));
  const suitR = rating(scaleRed(addStats(ZERO, BONUS_VALUES.suit, t.suitBonus), t));
  const cardR = available.map((c) => rating(scaleRed(partValue(c), t)) + (matchesAffinity(ch, c) ? affR : 0));
  let best = -1;
  let bestR = -Infinity;
  let bestKey = '';
  for (let mask = 0; mask < 1 << n; mask++) {
    let count = 0;
    let partsMask = 0;
    let cores = 0;
    let ok = true;
    let r = baseR;
    let suit: string | null = null;
    let sameSuit = true;
    for (let i = 0; i < n && ok; i++) {
      if (!(mask & (1 << i))) continue;
      const c = available[i];
      count++;
      if (c.part === 'core') {
        if (++cores > 2) ok = false;
      } else {
        const bit = 1 << PART_BIT[c.part];
        if (partsMask & bit) ok = false;
        partsMask |= bit;
      }
      if (suit == null) suit = c.suit;
      else if (suit !== c.suit) sameSuit = false;
      r += cardR[i];
    }
    if (!ok || count > 5) continue;
    if (partsMask === 15) r += compR;
    if (sameSuit && count >= t.suitMinCards) r += suitR;
    if (r > bestR + 1e-9 || Math.abs(r - bestR) <= 1e-9) {
      const key = available
        .filter((_, i) => mask & (1 << i))
        .map((c) => String(c.id).padStart(2, '0'))
        .sort()
        .join(',');
      if (r > bestR + 1e-9 || key < bestKey) {
        best = mask;
        bestR = r;
        bestKey = key;
      }
    }
  }
  return best;
}

/** 7枚（以下）から評価値が最大になる装備を自動で選ぶ。同値ならカード id の辞書順で一意に決める */
export function autoBuild(available: Card[], ch: Chassis, t: Tuning): Build {
  const usable = available.filter((c) => canEquip(c, ch));
  const mask = bestMask(usable, ch, t);
  return computeBuild(
    usable.filter((_, i) => mask & (1 << i)),
    ch,
    t,
  );
}

/** 評価値だけを高速に求める（CPU のモンテカルロ用） */
export function bestRating(available: Card[], ch: Chassis, t: Tuning): number {
  return autoBuild(available, ch, t).rating;
}

/** 7枚に全5部位が含まれるか */
export function hasAllParts(cards: Card[]): boolean {
  return new Set(cards.map((c) => c.part)).size === 5;
}

/** プール40枚のうち、見えていないカードの部位ごとの残り枚数。素体を渡すとコアは組み込める（同じスートの）2枚だけ数える */
export function remainingByPart(seen: Card[], ch?: Chassis): Record<string, number> {
  const out: Record<string, number> = { rarm: 8, larm: 8, engine: 8, armor: 8, core: ch ? 2 : 8 };
  for (const c of seen) if (!ch || canEquip(c, ch)) out[c.part]--;
  return out;
}
