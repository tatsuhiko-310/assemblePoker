// 2チーム + 乱数 → 戦闘ログ配列（§9）。戦闘を最後まで計算してログ全体を返す。
// 時刻はイベント駆動で厳密に計算する（k回目の行動 = ラウンド開始 + k × 行動間隔）。
import { BALANCE, type SlotName, type WeaponKind } from './constants';
import { type UnitStats, shotOutcome } from './build';
import type { RandomFn } from './random';

export type Side = 'A' | 'B';

export interface BattleUnit {
  id: string;
  stats: UnitStats;
}

export interface UnitSnapshot {
  unit: string;
  name: string;
  hp: number;
  maxHp: number;
  interval: number;
  shoulders: { slot: SlotName; kind: WeaponKind; mk: number; reload: number }[];
}

export type LogEntry =
  | { kind: 'round'; t: number; round: number; A: UnitSnapshot; B: UnitSnapshot }
  | { kind: 'act'; t: number; actor: Side; unit: string }
  | {
      kind: 'fire';
      t: number;
      actor: Side;
      unit: string;
      weapon: WeaponKind;
      mk: number;
      slot: SlotName;
      hit: boolean;
      raw: number;
      resisted: number;
      damage: number;
      targetHp: number;
      reloadUntil?: number;
    }
  | { kind: 'ko'; t: number; side: Side; unit: string }
  | { kind: 'timeout'; t: number; ratioA: number; ratioB: number; loser: Side | 'both' }
  | { kind: 'heal'; t: number; side: Side; unit: string; amount: number; hp: number }
  | { kind: 'end'; t: number; winner: Side | 'draw' };

const EPS = 1e-9;

interface Fighter {
  side: Side;
  unit: BattleUnit;
  hp: number;
  k: number; // 行動回数
  readyAt: Partial<Record<SlotName, number>>;
}

function snapshot(f: Fighter): UnitSnapshot {
  return {
    unit: f.unit.id,
    name: f.unit.stats.name,
    hp: f.hp,
    maxHp: f.unit.stats.maxHp,
    interval: f.unit.stats.interval,
    shoulders: f.unit.stats.weapons
      .filter((w) => w.reload != null)
      .map((w) => ({ slot: w.slot, kind: w.kind, mk: w.mk, reload: w.reload! })),
  };
}

/**
 * 1対1の1ラウンド。勝者側の Fighter を返す（両者撃破なら null）。
 */
function duel(a: Fighter, b: Fighter, t0: number, round: number, rand: RandomFn, log: LogEntry[]): { winner: Side | 'both'; t: number } {
  a.k = 0;
  b.k = 0;
  a.readyAt = {};
  b.readyAt = {};
  log.push({ kind: 'round', t: t0, round, A: snapshot(a), B: snapshot(b) });
  const limit = t0 + BALANCE.battle.timeLimitSeconds;
  for (;;) {
    const ta = t0 + (a.k + 1) * a.unit.stats.interval;
    const tb = t0 + (b.k + 1) * b.unit.stats.interval;
    let actor: Fighter;
    if (Math.abs(ta - tb) < EPS) {
      // 同時：総重量が軽い方を先に処理。同重量なら A を先に
      actor = b.unit.stats.totalWeight < a.unit.stats.totalWeight ? b : a;
    } else actor = ta < tb ? a : b;
    const target = actor === a ? b : a;
    const t = actor === a ? ta : tb;
    if (t > limit + EPS) {
      const ratioA = a.hp / a.unit.stats.maxHp;
      const ratioB = b.hp / b.unit.stats.maxHp;
      const loser: Side | 'both' = Math.abs(ratioA - ratioB) < EPS ? 'both' : ratioA < ratioB ? 'A' : 'B';
      log.push({ kind: 'timeout', t: limit, ratioA, ratioB, loser });
      if (loser === 'both') {
        log.push({ kind: 'ko', t: limit, side: 'A', unit: a.unit.id });
        log.push({ kind: 'ko', t: limit, side: 'B', unit: b.unit.id });
        return { winner: 'both', t: limit };
      }
      const lf = loser === 'A' ? a : b;
      log.push({ kind: 'ko', t: limit, side: lf.side, unit: lf.unit.id });
      return { winner: loser === 'A' ? 'B' : 'A', t: limit };
    }
    actor.k++;
    log.push({ kind: 'act', t, actor: actor.side, unit: actor.unit.id });
    for (const w of actor.unit.stats.weapons) {
      if (w.reload != null) {
        const ready = actor.readyAt[w.slot] ?? -Infinity;
        if (ready > t + EPS) continue;
        actor.readyAt[w.slot] = t + w.reload;
      }
      const o = shotOutcome(w, target.unit.stats);
      const hit = rand() < o.hitChance;
      if (hit) target.hp = Math.max(0, target.hp - o.damage);
      log.push({
        kind: 'fire',
        t,
        actor: actor.side,
        unit: actor.unit.id,
        weapon: w.kind,
        mk: w.mk,
        slot: w.slot,
        hit,
        raw: o.raw,
        resisted: o.resisted,
        damage: hit ? o.damage : 0,
        targetHp: target.hp,
        ...(w.reload != null ? { reloadUntil: t + w.reload } : {}),
      });
      if (target.hp <= 0) {
        log.push({ kind: 'ko', t, side: target.side, unit: target.unit.id });
        return { winner: actor.side, t };
      }
    }
  }
}

/** 勝ち抜き戦。teamA / teamB は出撃順に並んだ機体 */
export function runGauntlet(teamA: BattleUnit[], teamB: BattleUnit[], rand: RandomFn): { log: LogEntry[]; winner: Side | 'draw' } {
  const log: LogEntry[] = [];
  const qa = teamA.map<Fighter>((u) => ({ side: 'A', unit: u, hp: u.stats.maxHp, k: 0, readyAt: {} }));
  const qb = teamB.map<Fighter>((u) => ({ side: 'B', unit: u, hp: u.stats.maxHp, k: 0, readyAt: {} }));
  let t = 0;
  let round = 0;
  while (qa.length && qb.length) {
    round++;
    const r = duel(qa[0], qb[0], t, round, rand, log);
    t = r.t;
    if (r.winner === 'both') {
      qa.shift();
      qb.shift();
      continue;
    }
    const [wq, lq] = r.winner === 'A' ? [qa, qb] : [qb, qa];
    lq.shift();
    if (lq.length) {
      const w = wq[0];
      const amount = Math.min(w.unit.stats.maxHp - w.hp, w.unit.stats.maxHp * BALANCE.battle.healBetweenRounds);
      w.hp += amount;
      log.push({ kind: 'heal', t, side: w.side, unit: w.unit.id, amount, hp: w.hp });
    }
  }
  const winner: Side | 'draw' = qa.length ? 'A' : qb.length ? 'B' : 'draw';
  log.push({ kind: 'end', t, winner });
  return { log, winner };
}

/** 1対1のみ（テスト・検証用） */
export function runDuel(a: BattleUnit, b: BattleUnit, rand: RandomFn) {
  return runGauntlet([a], [b], rand);
}
