// パーツプール36枚（4スート × [右武装・左武装・エンジン・装甲 の A/B ＋ コア1枚]）と素体デッキ8枚
import type { Tendency } from './params';

export type Suit = 'S' | 'H' | 'D' | 'C';
export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];
export const SUIT_MARK: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_MAKER: Record<Suit, string> = { S: '軍用規格', H: '民生規格', D: '競技規格', C: '重工規格' };

export type Part = 'rarm' | 'larm' | 'engine' | 'armor' | 'core';
export const PARTS: readonly Part[] = ['rarm', 'larm', 'engine', 'armor', 'core'];
export const PART_LABEL: Record<Part, string> = { rarm: '右武装', larm: '左武装', engine: 'エンジン', armor: '装甲', core: 'コア' };

/** A=高機動型 B=高火力型（装甲は B=高体力高軽減）。コアは同一カード */
export type Kind = 'A' | 'B' | 'core';

export interface Card {
  /** 0..35 */
  id: number;
  suit: Suit;
  part: Part;
  kind: Kind;
}

export function makePool(): Card[] {
  const out: Card[] = [];
  let id = 0;
  for (const suit of SUITS)
    for (const part of PARTS)
      for (const k of part === 'core' ? [0] : [0, 1]) out.push({ id: id++, suit, part, kind: part === 'core' ? 'core' : k === 0 ? 'A' : 'B' });
  return out;
}

export const POOL: readonly Card[] = makePool();
/** 各部位のプール内枚数（コア以外は 4スート × A/B の8枚、コアは各スート1枚の4枚） */
export const PART_COUNT: Record<Part, number> = { rarm: 8, larm: 8, engine: 8, armor: 8, core: 4 };

const choose = (n: number, k: number) => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};

/** プールから draw 枚引いたとき、指定した部位がすべて1枚以上含まれる確率（包除原理による厳密値） */
export function probAllParts(required: readonly Part[], draw = 7): number {
  const total = POOL.length;
  let p = 0;
  for (let mask = 0; mask < 1 << required.length; mask++) {
    let missing = 0;
    let bits = 0;
    required.forEach((part, i) => {
      if (mask & (1 << i)) {
        missing += PART_COUNT[part];
        bits++;
      }
    });
    p += (bits % 2 ? -1 : 1) * choose(total - missing, draw);
  }
  return p / choose(total, draw);
}

export function kindLabel(c: Card): string {
  if (c.kind === 'core') return '出力底上げ';
  if (c.part === 'armor') return c.kind === 'A' ? '高機動' : '重装甲';
  return c.kind === 'A' ? '高機動' : '高火力';
}

export function cardLabel(c: Card): string {
  return `${SUIT_MARK[c.suit]}${PART_LABEL[c.part]}${c.kind === 'core' ? '' : `（${kindLabel(c)}）`}`;
}

// ---------------------------------------------------------------- 素体
// 素体の適正は1つのスートだけ。各スート同じ素体が2枚ずつ、デッキは計8枚
export interface Chassis {
  code: string;
  name: string;
  suit: Suit;
  tendency: Tendency;
}

export const CHASSIS: readonly Chassis[] = [
  { code: 'F-01', name: 'スペード専用機', suit: 'S', tendency: 'heavy' },
  { code: 'F-02', name: 'ハート専用機', suit: 'H', tendency: 'standard' },
  { code: 'F-03', name: 'ダイヤ専用機', suit: 'D', tendency: 'light' },
  { code: 'F-04', name: 'クラブ専用機', suit: 'C', tendency: 'heavy' },
];

/** 同じ素体を何枚ずつデッキに入れるか */
export const CHASSIS_COPIES = 2;
/** 素体デッキ（コードの並び。シャッフルして1ハンド1枚ずつ公開） */
export const CHASSIS_DECK: readonly string[] = CHASSIS.flatMap((c) => Array.from({ length: CHASSIS_COPIES }, () => c.code));

export function chassisByCode(code: string): Chassis {
  return CHASSIS.find((c) => c.code === code)!;
}

export function matchesAffinity(ch: Chassis, c: Card): boolean {
  return c.suit === ch.suit;
}

export function affinityText(ch: Chassis): string {
  return `${SUIT_MARK[ch.suit]}パーツ1枚につき`;
}

/**
 * 7枚（手札2＋場5）に、素体の適正スートのパーツがどれだけ集まるかの厳密値。
 * 同じ部位のカードは1枠しか使えないので「装備できる適正パーツの枚数」＝適正スートで埋まる部位の数で数える。
 */
export function affinityOdds(draw = 7): { atLeast: number[]; exactly: number[]; fourComplete: number; fiveComplete: number } {
  const perSuit = POOL.filter((c) => c.suit === 'S');
  const nonCore = PARTS.filter((p) => p !== 'core');
  const per = nonCore.map((p) => perSuit.filter((c) => c.part === p).length);
  const cores = perSuit.filter((c) => c.part === 'core').length;
  const others = POOL.length - perSuit.length;
  const exactly = [0, 0, 0, 0, 0, 0];
  let four = 0;
  let five = 0;
  const rec = (i: number, used: number, w: number, distinct: number, allFour: boolean) => {
    if (i < per.length) {
      for (let x = 0; x <= per[i]; x++) rec(i + 1, used + x, w * choose(per[i], x), distinct + (x > 0 ? 1 : 0), allFour && x > 0);
      return;
    }
    for (let c = 0; c <= cores; c++) {
      const n = used + c;
      if (n > draw) continue;
      const ww = w * choose(cores, c) * choose(others, draw - n);
      exactly[distinct + (c > 0 ? 1 : 0)] += ww;
      if (allFour) four += ww;
      if (allFour && c > 0) five += ww;
    }
  };
  rec(0, 0, 1, 0, true);
  const total = choose(POOL.length, draw);
  const ex = exactly.map((v) => v / total);
  return { exactly: ex, atLeast: ex.map((_, k) => ex.slice(k).reduce((a, b) => a + b, 0)), fourComplete: four / total, fiveComplete: five / total };
}
