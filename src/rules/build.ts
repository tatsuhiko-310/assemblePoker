// 素体 + 装備 → ステータス算出（§7-3 / §13-1〜13-3）
import { BALANCE, SLOT_NAMES, SLOT_TYPE, type Attr, type ChassisId, type SlotName, type WeaponKind } from './constants';
import { type Card, aptitudeMultiplier, cardAttr, cardSlotType, cardWeight, chassisDef, coreInfo, isCore } from './cards';

export type Slots = Partial<Record<SlotName, Card>>;

export interface WeaponStats {
  slot: SlotName;
  card: Card;
  kind: WeaponKind;
  attr: Attr;
  mk: number;
  /** 適正適用後の威力 */
  power: number;
  /** 基礎命中率（コアQ青を含む） */
  baseHit: number;
  /** 肩武器のリロード秒（腕は null） */
  reload: number | null;
}

export interface UnitStats {
  chassisId: ChassisId;
  name: string;
  totalWeight: number;
  interval: number;
  /** 0..0.8 */
  avoid: number;
  category: string;
  maxHp: number;
  physResist: number;
  engyResist: number;
  aptEngy: number;
  aptPhys: number;
  weapons: WeaponStats[];
}

export function weightCategory(w: number): string {
  for (const c of BALANCE.weight.categories) if (w <= c.max) return c.name;
  return BALANCE.weight.categories[BALANCE.weight.categories.length - 1].name;
}

export function intervalOf(totalWeight: number): number {
  return (BALANCE.weight.intervalBase + totalWeight) / BALANCE.weight.intervalDivisor;
}

export function avoidOf(totalWeight: number): number {
  const w = BALANCE.weight;
  return Math.min(w.avoidCap, Math.max(0, (w.avoidZeroAt - totalWeight) / w.avoidDivisor)) / 100;
}

/** 装備の妥当性チェック。問題があればメッセージを返す */
export function validateSlots(slots: Slots): string | null {
  for (const s of SLOT_NAMES) {
    const c = slots[s];
    if (!c) continue;
    if (cardSlotType(c) !== SLOT_TYPE[s]) return `${c.id} は ${s} に装備できません`;
  }
  return null;
}

export function computeStats(chassisId: ChassisId, slots: Slots): UnitStats {
  const def = chassisDef(chassisId);
  let aptEngy: number = def.engy;
  let aptPhys: number = def.phys;
  let physHitBonus = 0;
  let physRes = def.resist === 'phys' ? BALANCE.resist.base : 0;
  let engyRes = def.resist === 'engy' ? BALANCE.resist.base : 0;
  let weight: number = def.frameWeight;

  const core = slots.core;
  if (core && isCore(core)) {
    const info = coreInfo(core);
    switch (info.effect) {
      case 'aptPhysUp':
        aptPhys = Math.min(3, aptPhys + info.value);
        break;
      case 'aptEngyUp':
        aptEngy = Math.min(3, aptEngy + info.value);
        break;
      case 'physHitUp':
        physHitBonus = info.value;
        break;
      case 'weightDown':
        weight += cardWeight(core);
        break;
      case 'physResUp':
        physRes += info.value;
        break;
      case 'engyResUp':
        engyRes += info.value;
        break;
    }
  }
  physRes = Math.min(BALANCE.resist.cap, physRes);
  engyRes = Math.min(BALANCE.resist.cap, engyRes);

  const weapons: WeaponStats[] = [];
  for (const s of BALANCE.battle.firingOrder as readonly SlotName[]) {
    const c = slots[s];
    if (!c || isCore(c)) continue;
    const w = BALANCE.weapons[c.suit];
    weight += cardWeight(c);
    const attr = cardAttr(c);
    const apt = attr === 'phys' ? aptPhys : aptEngy;
    weapons.push({
      slot: s,
      card: c,
      kind: c.suit,
      attr,
      mk: c.mk,
      power: c.mk * w.powerPerMk * aptitudeMultiplier(apt),
      baseHit: w.baseHit + (attr === 'phys' ? physHitBonus : 0),
      reload: w.reload,
    });
  }
  const totalWeight = Math.max(BALANCE.weight.minTotal, weight);
  return {
    chassisId,
    name: def.name,
    totalWeight,
    interval: intervalOf(totalWeight),
    avoid: avoidOf(totalWeight),
    category: weightCategory(totalWeight),
    maxHp: def.hp,
    physResist: physRes,
    engyResist: engyRes,
    aptEngy,
    aptPhys,
    weapons,
  };
}

/** 1発の命中率とダメージ（§9-4） */
export function shotOutcome(
  w: { power: number; baseHit: number; attr: Attr },
  target: { avoid: number; physResist: number; engyResist: number },
): { hitChance: number; raw: number; resisted: number; damage: number } {
  const hitChance = Math.max(BALANCE.battle.minHitChance, w.baseHit * (1 - target.avoid));
  const res = w.attr === 'phys' ? target.physResist : target.engyResist;
  const damage = w.power * (1 - res);
  return { hitChance, raw: w.power, resisted: w.power - damage, damage };
}
