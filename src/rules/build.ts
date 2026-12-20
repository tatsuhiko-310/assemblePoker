// ロボットの組み立てと性能計算。すべて加算：S = S_base + ΣP_i + B_c + B_s + B_f
import { type Card, type Chassis, PARTS, PART_COUNT, matchesAffinity } from './cards';
import { type AffinityTier, BASE, BONUS_VALUES, DEFAULT_TUNING, PART_VALUES, type Stats, type Tuning, ZERO, addStats, rating } from './params';

export interface Build {
  /** 装備したカード（最大5枠。コアのみ2枚まで＝2枠） */
  cards: Card[];
  stats: Stats;
  base: Stats;
  parts: Stats;
  complete: boolean;
  suit: boolean;
  affinityCount: number;
  /** 適正ボーナスの段階 */
  affinityTier: AffinityTier;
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

/** 装備1枚の加算値。kindSpread で A型／B型の差を広げたり縮めたりする */
export function partValue(c: Card, t: Tuning = DEFAULT_TUNING): Stats {
  if (c.part === 'core') return PART_VALUES.core;
  const { A, B } = PART_VALUES[c.part];
  const v = PART_VALUES[c.part][c.kind as 'A' | 'B'];
  const k = t.kindSpread ?? 1;
  const mid = (a: number, b: number, x: number) => (a + b) / 2 + (x - (a + b) / 2) * k;
  return { mob: mid(A.mob, B.mob, v.mob), fire: mid(A.fire, B.fire, v.fire), hp: mid(A.hp, B.hp, v.hp), red: mid(A.red, B.red, v.red) };
}

/** コアは素体と同じスートのものしか組み込めない（他の部位はどのスートでも可） */
export function canEquip(c: Card, ch: Chassis): boolean {
  return c.part !== 'core' || c.suit === ch.suit;
}

/** 装備の組が枠のルールを満たすか（各部位1つまで、合計5枠。素体を渡すとコアのスートも見る） */
export function isValidLoadout(cards: Card[], ch?: Chassis): boolean {
  if (cards.length > 5) return false;
  if (ch && !cards.every((c) => canEquip(c, ch))) return false;
  const n: Record<string, number> = {};
  for (const c of cards) n[c.part] = (n[c.part] ?? 0) + 1;
  for (const p of PARTS) if ((n[p] ?? 0) > 1) return false;
  return true;
}

/** B_c：コアを除く4部位（右腕・左腕・エンジン・装甲）が揃っていれば成立。コアの有無は問わない */
export const COMPLETE_PARTS = ['rarm', 'larm', 'engine', 'armor'] as const;

function tierOf(count: number, fourAll: boolean, core: boolean): AffinityTier {
  if (fourAll) return core ? 'full' : 'comp';
  return Math.min(count, 4) as AffinityTier;
}

export function affinityBonus(tier: AffinityTier, t: Tuning): Stats {
  return tier === 0 ? ZERO : scaleRed(addStats(ZERO, BONUS_VALUES.affinity[tier], t.affinity), t);
}

export function compBonus(t: Tuning): Stats {
  return scaleRed(addStats(ZERO, BONUS_VALUES.complete, t.completeBonus), t);
}

export function suitBonus(n: number, t: Tuning): Stats {
  const v = n >= 4 ? BONUS_VALUES.suit[4] : n >= 3 ? BONUS_VALUES.suit[3] : ZERO;
  return scaleRed(addStats(ZERO, v, t.suitBonus), t);
}

export function computeBuild(cards: Card[], ch: Chassis, t: Tuning): Build {
  const base = baseStats(ch, t);
  let parts = ZERO;
  for (const c of cards) parts = addStats(parts, partValue(c, t));
  parts = scaleRed(parts, t);
  // B_c：コア以外の4部位が揃っている
  const complete = COMPLETE_PARTS.every((p) => cards.some((c) => c.part === p));
  // B_s：装備したカードのスートが全て同じ（最少枚数あり）。適正スートでの統一は B_f の段階で評価するので対象外
  const suit = cards.length >= t.suitMinCards && cards.every((c) => c.suit === cards[0].suit) && cards[0].suit !== ch.suit;
  // B_f：適正スートの装備枚数による段階
  const affCards = cards.filter((c) => matchesAffinity(ch, c));
  const affinityCount = affCards.length;
  const affinityTier = tierOf(affinityCount, COMPLETE_PARTS.every((p) => affCards.some((c) => c.part === p)), affCards.some((c) => c.part === 'core'));
  const bComplete = complete ? scaleRed(addStats(ZERO, BONUS_VALUES.complete, t.completeBonus), t) : ZERO;
  const bSuit = suit ? suitBonus(cards.length, t) : ZERO;
  const bAff = affinityBonus(affinityTier, t);
  let stats = addStats(base, parts);
  stats = addStats(stats, bComplete);
  stats = addStats(stats, bSuit);
  stats = addStats(stats, bAff);
  return { cards, stats, base, parts, complete, suit, affinityCount, affinityTier, bonus: { complete: bComplete, suit: bSuit, affinity: bAff }, rating: rating(stats) };
}

const PART_BIT: Record<string, number> = { rarm: 0, larm: 1, engine: 2, armor: 3, core: 4 };

/** 評価値は加算式なので、カードごとの寄与をスカラーにしてから組み合わせを全探索する */
function bestMask(available: Card[], ch: Chassis, t: Tuning): number {
  const n = available.length;
  const baseR = rating(baseStats(ch, t));
  const tierR = (tier: AffinityTier) => rating(affinityBonus(tier, t));
  const affTierR = [0, 1, 2, 3, 4, 4].map((k) => tierR(k as AffinityTier));
  const affCompR = tierR('comp');
  const affFullR = tierR('full');
  const compR = rating(scaleRed(addStats(ZERO, BONUS_VALUES.complete, t.completeBonus), t));
  const suitR = [0, 0, 0, 3, 4, 5].map((n) => rating(suitBonus(n, t)));
  const isAff = available.map((c) => matchesAffinity(ch, c));
  const cardR = available.map((c) => rating(scaleRed(partValue(c, t), t)));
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
    let affN = 0;
    let affMask = 0;
    let affCore = false;
    for (let i = 0; i < n && ok; i++) {
      if (!(mask & (1 << i))) continue;
      const c = available[i];
      count++;
      if (c.part === 'core') {
        if (++cores > 1) ok = false;
      } else {
        const bit = 1 << PART_BIT[c.part];
        if (partsMask & bit) ok = false;
        partsMask |= bit;
      }
      if (suit == null) suit = c.suit;
      else if (suit !== c.suit) sameSuit = false;
      if (isAff[i]) {
        affN++;
        if (c.part === 'core') affCore = true;
        else affMask |= 1 << PART_BIT[c.part];
      }
      r += cardR[i];
    }
    if (!ok || count > 5) continue;
    if (partsMask === 15) r += compR;
    if (sameSuit && count >= t.suitMinCards && suit !== ch.suit) r += suitR[count];
    r += affMask === 15 ? (affCore ? affFullR : affCompR) : affTierR[affN];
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

/** 見えていないカードの部位ごとの残り枚数。素体を渡すとコアは組み込める（同じスートの）1枚だけ数える */
export function remainingByPart(seen: Card[], ch?: Chassis): Record<string, number> {
  const out: Record<string, number> = { ...PART_COUNT, core: ch ? 1 : PART_COUNT.core };
  for (const c of seen) if (!ch || canEquip(c, ch)) out[c.part]--;
  return out;
}
