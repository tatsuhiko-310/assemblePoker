// カード定義（型番↔スート↔系統の対応、デッキ生成）
import { BALANCE, type Attr, type ChassisDef, type ChassisId, type CoreEffect, type SlotType, type WeaponKind } from './constants';

/** スート＝武器系統。♠=アサルト ♣=バリスタ（青・物理）／♥=ビーム ♦=カノン（赤・エネルギー） */
export const SUITS: readonly WeaponKind[] = ['assault', 'ballista', 'beam', 'cannon'];

export interface Card {
  /** 0..51 */
  id: number;
  /** 型番 Mk.01〜Mk.13（J=11, Q=12, K=13） */
  mk: number;
  suit: WeaponKind;
}

export interface ChassisCard {
  uid: string;
  id: ChassisId;
}

export const WEAPON_NAME: Record<WeaponKind, string> = {
  assault: 'アサルト',
  ballista: 'バリスタ',
  beam: 'ビーム',
  cannon: 'カノン',
};
export const WEAPON_SHORT: Record<WeaponKind, string> = {
  assault: 'アサ',
  ballista: 'バリ',
  beam: 'ビム',
  cannon: 'カノ',
};

export function makeCard(id: number): Card {
  return { id, mk: (id % 13) + 1, suit: SUITS[Math.floor(id / 13)] };
}

/** 毎ハンドの開始時にリセットされる52枚 */
export function newEquipmentDeck(): Card[] {
  return Array.from({ length: 52 }, (_, i) => makeCard(i));
}

/** 25枚の素体山 */
export function newChassisDeck(): ChassisCard[] {
  const deck: ChassisCard[] = [];
  for (const c of BALANCE.chassis) {
    for (let i = 0; i < c.copies; i++) deck.push({ uid: `${c.id}-${i + 1}`, id: c.id });
  }
  return deck;
}

export function chassisDef(id: ChassisId): ChassisDef {
  const d = BALANCE.chassis.find((c) => c.id === id);
  if (!d) throw new Error(`unknown chassis ${id}`);
  return d;
}

export function mkLabel(mk: number): string {
  return `Mk.${String(mk).padStart(2, '0')}`;
}

export function cardColor(c: Card): 'red' | 'blue' {
  return BALANCE.weapons[c.suit].attr === 'phys' ? 'blue' : 'red';
}

export function cardAttr(c: Card): Attr {
  return BALANCE.weapons[c.suit].attr as Attr;
}

export function isCore(c: Card): boolean {
  return c.mk >= 11;
}

export function cardSlotType(c: Card): SlotType {
  if (isCore(c)) return 'core';
  return BALANCE.weapons[c.suit].slot as SlotType;
}

export interface CoreInfo {
  effect: CoreEffect;
  value: number;
  name: string;
  desc: string;
}

export function coreInfo(c: Card): CoreInfo {
  if (!isCore(c)) throw new Error('not a core card');
  const rank = (['J', 'Q', 'K'] as const)[c.mk - 11];
  return BALANCE.cores[rank][cardColor(c)] as CoreInfo;
}

/** 総重量への寄与（武器は型番×係数、コアは0、軽量化シャーシは負） */
export function cardWeight(c: Card): number {
  if (isCore(c)) {
    const info = coreInfo(c);
    return info.effect === 'weightDown' ? -info.value : 0;
  }
  return c.mk * BALANCE.weapons[c.suit].weightPerMk;
}

export function cardName(c: Card): string {
  return isCore(c) ? coreInfo(c).name : WEAPON_NAME[c.suit];
}

export function cardShortName(c: Card): string {
  return isCore(c) ? coreInfo(c).name.slice(0, 2) : WEAPON_SHORT[c.suit];
}

export function cardLabel(c: Card): string {
  return `${cardName(c)}${mkLabel(c.mk)}`;
}

/** 適正 0..3 → 倍率 */
export function aptitudeMultiplier(level: number): number {
  const a = BALANCE.aptitude;
  return [a.x, a.tri, a.maru, a.circ][Math.max(0, Math.min(3, level))];
}

export const APT_MARK = ['✕', '△', '◯', '◎'] as const;
