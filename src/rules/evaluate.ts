// 仮想標準敵に対する実効DPS、最良構成の探索（§13-5）
import { BALANCE, SLOT_NAMES, type ChassisId, type SlotName, type SlotType } from './constants';
import { type Card, cardSlotType } from './cards';
import { type Slots, type UnitStats, computeStats, shotOutcome } from './build';

export interface Target {
  avoid: number;
  physResist: number;
  engyResist: number;
}

export const DUMMY_TARGET: Target = {
  avoid: BALANCE.dummyTarget.avoid,
  physResist: BALANCE.dummyTarget.physResist,
  engyResist: BALANCE.dummyTarget.engyResist,
};

const EPS = 1e-9;

/** 実効リロード周期 = ceil(リロード時間 / 行動間隔) × 行動間隔 */
export function effectiveReloadCycle(reload: number, interval: number): number {
  return Math.max(1, Math.ceil(reload / interval - EPS)) * interval;
}

export function effectiveDps(stats: UnitStats, target: Target = DUMMY_TARGET): number {
  let dps = 0;
  for (const w of stats.weapons) {
    const o = shotOutcome(w, target);
    const perShot = o.damage * o.hitChance;
    dps += w.reload == null ? perShot / stats.interval : perShot / effectiveReloadCycle(w.reload, stats.interval);
  }
  return dps;
}

/** スロット → プール内インデックス */
export type SlotPick = Partial<Record<SlotName, number>>;

export interface BuildResult {
  pick: SlotPick;
  slots: Slots;
  stats: UnitStats;
  dps: number;
}

export function pickToSlots(pick: SlotPick, pool: Card[]): Slots {
  const slots: Slots = {};
  for (const s of SLOT_NAMES) {
    const i = pick[s];
    if (i != null) slots[s] = pool[i];
  }
  return slots;
}

function subsetsUpTo2(idx: number[]): number[][] {
  const out: number[][] = [[]];
  for (let i = 0; i < idx.length; i++) {
    out.push([idx[i]]);
    for (let j = i + 1; j < idx.length; j++) out.push([idx[i], idx[j]]);
  }
  return out;
}

function better(a: BuildResult, b: BuildResult | null): boolean {
  if (!b) return true;
  if (Math.abs(a.dps - b.dps) > EPS) return a.dps > b.dps;
  if (a.stats.totalWeight !== b.stats.totalWeight) return a.stats.totalWeight < b.stats.totalWeight;
  const ac = a.pick.core != null ? 1 : 0;
  const bc = b.pick.core != null ? 1 : 0;
  if (ac !== bc) return ac > bc;
  const ar = a.stats.physResist + a.stats.engyResist;
  const br = b.stats.physResist + b.stats.engyResist;
  if (Math.abs(ar - br) > EPS) return ar > br;
  return Object.keys(a.pick).length > Object.keys(b.pick).length;
}

export interface BestBuildOptions {
  /** プール先頭から boardCount 枚が「場の装備」 */
  boardCount?: number;
  /** 場の装備から使ってよい最大枚数（残骸コール時は 1） */
  maxFromBoard?: number;
  target?: Target;
}

/**
 * 素体とプール（場の装備＋ストック）から、仮想標準敵に対する実効DPSが最大の構成を返す。
 * 同値なら総重量が軽い構成。
 */
export function bestBuild(chassisId: ChassisId, pool: Card[], opts: BestBuildOptions = {}): BuildResult {
  const boardCount = opts.boardCount ?? 0;
  const maxFromBoard = opts.maxFromBoard ?? Infinity;
  const target = opts.target ?? DUMMY_TARGET;
  const byType: Record<SlotType, number[]> = { arm: [], shoulder: [], core: [] };
  pool.forEach((c, i) => byType[cardSlotType(c)].push(i));
  // 同一内容のカード（同じ id）は区別しても結果が同じなので、探索量を減らすため重複を除く
  const dedupe = (idx: number[]) => {
    const seen = new Map<number, number[]>();
    for (const i of idx) {
      const k = pool[i].id;
      const arr = seen.get(k) ?? [];
      if (arr.length < 2) arr.push(i);
      seen.set(k, arr);
    }
    return [...seen.values()].flat();
  };
  const sortByMk = (idx: number[]) => [...idx].sort((a, b) => pool[b].mk - pool[a].mk);
  const armSets = subsetsUpTo2(dedupe(byType.arm)).map(sortByMk);
  const shSets = subsetsUpTo2(dedupe(byType.shoulder)).map(sortByMk);
  const coreSets: number[][] = [[], ...dedupe(byType.core).map((i) => [i])];

  let best: BuildResult | null = null;
  for (const arms of armSets)
    for (const shs of shSets)
      for (const cores of coreSets) {
        const used = [...arms, ...shs, ...cores];
        if (used.filter((i) => i < boardCount).length > maxFromBoard) continue;
        const pick: SlotPick = {};
        if (arms[0] != null) pick.larm = arms[0];
        if (arms[1] != null) pick.rarm = arms[1];
        if (shs[0] != null) pick.lshoulder = shs[0];
        if (shs[1] != null) pick.rshoulder = shs[1];
        if (cores[0] != null) pick.core = cores[0];
        const slots = pickToSlots(pick, pool);
        const stats = computeStats(chassisId, slots);
        const r: BuildResult = { pick, slots, stats, dps: effectiveDps(stats, target) };
        if (better(r, best)) best = r;
      }
  return best!;
}

/** 部位の偏りで装備できる枚数（§14-6 用の簡易カウント） */
export function equippableCount(cards: Card[]): number {
  const n = { arm: 0, shoulder: 0, core: 0 };
  for (const c of cards) n[cardSlotType(c)]++;
  return Math.min(2, n.arm) + Math.min(2, n.shoulder) + Math.min(1, n.core);
}

/** スクラップのタイムアウト既定：自分のストックに無い部位のうち型番最大 */
export function defaultScrapIndex(board: Card[], stock: Card[]): number {
  const have = new Set(stock.map(cardSlotType));
  const cand = board.map((c, i) => ({ c, i })).filter(({ c }) => !have.has(cardSlotType(c)));
  const list = cand.length ? cand : board.map((c, i) => ({ c, i }));
  list.sort((a, b) => b.c.mk - a.c.mk || a.i - b.i);
  return list[0].i;
}

/** 出撃順の既定：実効DPSの高い順、同値は軽い順 */
export function defaultOrder<T extends { id: string; stats: UnitStats }>(units: T[]): string[] {
  return [...units]
    .sort((a, b) => effectiveDps(b.stats) - effectiveDps(a.stats) || a.stats.totalWeight - b.stats.totalWeight)
    .map((u) => u.id);
}

