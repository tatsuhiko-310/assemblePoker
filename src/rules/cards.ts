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
export type AffinityRule = { type: 'suit'; suits: Suit[] } | { type: 'kind'; kind: 'A' | 'B' };

export interface Chassis {
  code: string;
  name: string;
  rule: AffinityRule;
  bonus: 'big' | 'mid';
  tendency: Tendency;
}

export const CHASSIS: readonly Chassis[] = [
  { code: 'F-01', name: 'スペード専用機', rule: { type: 'suit', suits: ['S'] }, bonus: 'big', tendency: 'heavy' },
  { code: 'F-02', name: 'ハート専用機', rule: { type: 'suit', suits: ['H'] }, bonus: 'big', tendency: 'standard' },
  { code: 'F-03', name: 'ダイヤ専用機', rule: { type: 'suit', suits: ['D'] }, bonus: 'big', tendency: 'light' },
  { code: 'F-04', name: 'クラブ専用機', rule: { type: 'suit', suits: ['C'] }, bonus: 'big', tendency: 'heavy' },
  { code: 'F-05', name: '軍民共用機', rule: { type: 'suit', suits: ['S', 'H'] }, bonus: 'mid', tendency: 'standard' },
  { code: 'F-06', name: '重工競技機', rule: { type: 'suit', suits: ['D', 'C'] }, bonus: 'mid', tendency: 'standard' },
  { code: 'F-07', name: '黒機', rule: { type: 'suit', suits: ['S', 'C'] }, bonus: 'mid', tendency: 'standard' },
  { code: 'F-08', name: '赤機', rule: { type: 'suit', suits: ['H', 'D'] }, bonus: 'mid', tendency: 'light' },
  { code: 'F-09', name: '高速機', rule: { type: 'kind', kind: 'A' }, bonus: 'mid', tendency: 'light' },
  { code: 'F-10', name: '重砲機', rule: { type: 'kind', kind: 'B' }, bonus: 'mid', tendency: 'heavy' },
];

export function chassisByCode(code: string): Chassis {
  return CHASSIS.find((c) => c.code === code)!;
}

export function matchesAffinity(ch: Chassis, c: Card): boolean {
  return ch.rule.type === 'suit' ? ch.rule.suits.includes(c.suit) : c.kind === ch.rule.kind;
}

export function affinityText(ch: Chassis): string {
  if (ch.rule.type === 'suit') return `${ch.rule.suits.map((s) => SUIT_MARK[s]).join('または')}パーツ1枚につき`;
  return ch.rule.kind === 'A' ? '高機動パーツ1枚につき' : '高火力パーツ1枚につき';
}
