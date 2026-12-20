// パーツプール40枚（4スート × 5部位 × 2枚）と素体デッキ10枚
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
  /** 0..39 */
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
      for (const k of [0, 1]) out.push({ id: id++, suit, part, kind: part === 'core' ? 'core' : k === 0 ? 'A' : 'B' });
  return out;
}

export const POOL: readonly Card[] = makePool();
/** 各部位のプール内枚数（4スート × 2枚） */
export const PER_PART = 8;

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
