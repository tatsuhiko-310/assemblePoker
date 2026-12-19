// ソロモード用の CPU。プレイヤー視点のビュー（自分のホールカード＋公開情報）だけを見て判断する。
import { SLOT_NAMES, SLOT_TYPE } from '../rules/constants';
import { type Card, cardSlotType, newEquipmentDeck } from '../rules/cards';
import { computeStats } from '../rules/build';
import { bestBuild, defaultOrder, defaultScrapIndex, effectiveDps } from '../rules/evaluate';
import { handScore } from '../rules/hand';
import type { RandomFn } from '../rules/random';
import type { ClientMsg, View } from './protocol';

/** 賞品価値の中央値（§8-8 の実測 50%tile） */
const MEDIAN_DPS = 12.3;

export function estimateEquity(hole: Card[], board: Card[], rand: RandomFn, iterations = 300): number {
  const known = new Set([...hole, ...board].map((c) => c.id));
  const rest = newEquipmentDeck().filter((c) => !known.has(c.id));
  let score = 0;
  const need = 5 - board.length;
  for (let it = 0; it < iterations; it++) {
    // 部分シャッフルで必要枚数だけ抜き出す
    const take = 2 + need;
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(rand() * (rest.length - i));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const opp = [rest[0], rest[1]];
    const full = [...board, ...rest.slice(2, 2 + need)];
    const a = handScore([...hole, ...full]);
    const b = handScore([...opp, ...full]);
    score += a > b ? 1 : a === b ? 0.5 : 0;
  }
  return score / iterations;
}

export function decideBet(v: View, rand: RandomFn): ClientMsg {
  const h = v.hand!;
  const l = h.legal!;
  const me = v.players[v.you];
  const opp = v.players[v.you === 0 ? 1 : 0];
  const eq = estimateEquity(h.myHole, h.board, rand, h.board.length ? 300 : 200);

  // 賞品価値（現時点で見えている場＋自分のストック）
  let valueRel = 1;
  if (h.board.length) {
    const pool = [...h.board, ...v.myStock];
    const dps = bestBuild(h.chassis.id, pool, { boardCount: h.board.length }).dps;
    // 場が揃うほど確度が上がる
    const weight = h.board.length / 5;
    valueRel = 1 + ((dps / MEDIAN_DPS) * (5 / Math.max(3, h.board.length)) - 1) * weight;
  }
  if (h.chassis.id === 'junk') valueRel *= 0.6;
  valueRel = Math.max(0.4, Math.min(1.8, valueRel));

  let importance = valueRel;
  if (me.units.length >= 3) importance *= opp.units.length >= 3 ? 0.35 : 0.75; // 相手に素体を渡さないために取る
  else if (me.units.length === 0) importance *= 1.25;
  if (opp.units.length <= 1 && me.units.length >= 2) importance *= 0.9;

  const handsLeft = Math.max(1, v.handCount - v.handNo + 1);
  const budget = me.chips / handsLeft;
  const toCall = h.currentBet - h.roundContrib[v.you];
  const noise = (rand() - 0.5) * 0.16;
  const will = eq * importance + noise;

  const pickSize = (opts: number[], strength: number) => {
    if (!opts.length) return null;
    const idx = Math.min(opts.length - 1, Math.max(0, Math.floor(strength * opts.length)));
    return opts[idx];
  };

  if (!l.check) {
    if (will > 0.72 && l.raise.length && me.chips > budget * 0.8) {
      return { type: 'bet', action: 'raise', amount: pickSize(l.raise, (will - 0.72) * 3)! };
    }
    const pressure = toCall / Math.max(600, budget);
    if (will > 0.38 + pressure * 0.25 || (toCall <= h.bb && eq > 0.3)) return { type: 'bet', action: 'call' };
    // 3体揃っていない相手を止めたい局面は粘る
    if (opp.units.length < 3 && me.units.length >= 3 && eq > 0.4) return { type: 'bet', action: 'call' };
    return { type: 'bet', action: 'fold' };
  }
  if (l.bet.length || l.raise.length) {
    const opts = l.bet.length ? l.bet : l.raise;
    const kind = l.bet.length ? 'bet' : 'raise';
    if (will > 0.6 || (will > 0.45 && rand() < 0.15)) return { type: 'bet', action: kind, amount: pickSize(opts, (will - 0.55) * 2.5)! };
  }
  return { type: 'bet', action: 'check' };
}

export function decideSwap(v: View): ClientMsg {
  const pr = v.prize!;
  const me = v.players[v.you];
  let best: { unitId: string; slot: (typeof SLOT_NAMES)[number]; cardIndex: number; gain: number } | null = null;
  for (const u of me.units) {
    const base = effectiveDps(computeStats(u.chassisId, u.slots));
    pr.board.forEach((card, cardIndex) => {
      for (const slot of SLOT_NAMES) {
        if (SLOT_TYPE[slot] !== cardSlotType(card)) continue;
        const gain = effectiveDps(computeStats(u.chassisId, { ...u.slots, [slot]: card })) - base;
        if (!best || gain > best.gain) best = { unitId: u.id, slot, cardIndex, gain };
      }
    });
  }
  const b = best as { unitId: string; slot: (typeof SLOT_NAMES)[number]; cardIndex: number; gain: number } | null;
  if (b && b.gain > 0.3) return { type: 'swap', unitId: b.unitId, slot: b.slot, cardIndex: b.cardIndex };
  return { type: 'swap', skip: true };
}

export function decideScrap(v: View): ClientMsg {
  return { type: 'scrap', cardIndex: defaultScrapIndex(v.prize!.board, v.myStock) };
}

export function decideOrder(v: View): ClientMsg {
  const units = v.players[v.you].units.map((u) => ({ id: u.id, stats: computeStats(u.chassisId, u.slots) }));
  return { type: 'order', unitIds: defaultOrder(units) };
}

/** 今やるべき入力を1つ返す（なければ null） */
export function botAct(v: View, kind: string | null, rand: RandomFn): ClientMsg | null {
  switch (kind) {
    case 'ready-lobby':
    case 'result':
      return { type: 'ready' };
    case 'bet':
      return decideBet(v, rand);
    case 'assign':
      return { type: 'assign', slots: v.prize!.suggestion ?? {} };
    case 'swap':
      return decideSwap(v);
    case 'scrap':
      return decideScrap(v);
    case 'order':
      return decideOrder(v);
    default:
      return null;
  }
}
