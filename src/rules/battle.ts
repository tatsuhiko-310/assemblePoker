// ATB 戦闘。乱数を使うのは「ターゲット選択（3体以上）」と「完全に同格な機体同士の揺らぎ」だけ。
// 時刻はイベント駆動で厳密に計算する：k回目の行動 = k × 行動間隔
import type { Stats, Tuning } from './params';
import type { RandomFn } from './random';

export interface Fighter {
  id: number;
  stats: Stats;
}

export type LogEntry =
  | { kind: 'start'; t: 0; fighters: { id: number; hp: number; interval: number; jitter: number }[] }
  | { kind: 'act'; t: number; actor: number; target: number; raw: number; reduced: number; damage: number; hp: number }
  | { kind: 'ko'; t: number; id: number }
  | { kind: 'timeout'; t: number }
  | { kind: 'end'; t: number; winner: number; ranking: number[] };

export interface BattleResult {
  log: LogEntry[];
  winner: number;
  /** 最後まで残った順（ポット・サイドポットの配分に使う） */
  ranking: number[];
}

const EPS = 1e-9;
const statKey = (s: Stats) => `${s.mob}|${s.fire}|${s.hp}|${s.red}`;

export function gaugeInterval(mob: number, t: Tuning): number {
  return 100 / (Math.max(0.5, mob) * t.gaugeCoef);
}

export function damageOf(attacker: Stats, defender: Stats, t: Tuning): { raw: number; reduced: number; damage: number } {
  const raw = attacker.fire;
  const damage = Math.max(t.minDamage, raw - defender.red);
  return { raw, reduced: raw - damage, damage };
}

export function runBattle(fighters: Fighter[], t: Tuning, rand: RandomFn): BattleResult {
  // 同格（全ステータス一致）の機体同士にだけ揺らぎを入れる
  const groups = new Map<string, number>();
  for (const f of fighters) groups.set(statKey(f.stats), (groups.get(statKey(f.stats)) ?? 0) + 1);
  const st = fighters.map((f) => {
    const tied = (groups.get(statKey(f.stats)) ?? 0) > 1;
    const jitter = tied ? (rand() * 2 - 1) * t.tieJitter : 0;
    return { f, hp: f.stats.hp, k: 0, interval: gaugeInterval(f.stats.mob, t) * (1 + jitter), jitter, alive: true };
  });
  const log: LogEntry[] = [{ kind: 'start', t: 0, fighters: st.map((s) => ({ id: s.f.id, hp: s.hp, interval: s.interval, jitter: s.jitter })) }];
  const eliminated: number[] = [];
  const aliveCount = () => st.filter((s) => s.alive).length;
  let now = 0;
  while (aliveCount() > 1) {
    let actor = null as (typeof st)[number] | null;
    let at = Infinity;
    for (const s of st) {
      if (!s.alive) continue;
      const ts = (s.k + 1) * s.interval;
      if (
        ts < at - EPS ||
        (Math.abs(ts - at) <= EPS && actor && (s.f.stats.mob > actor.f.stats.mob || (s.f.stats.mob === actor.f.stats.mob && s.f.id < actor.f.id)))
      ) {
        actor = s;
        at = ts;
      }
    }
    if (!actor) break;
    if (at > t.battleTimeLimit + EPS) {
      now = t.battleTimeLimit;
      log.push({ kind: 'timeout', t: now });
      break;
    }
    now = at;
    actor.k++;
    const targets = st.filter((s) => s.alive && s !== actor);
    const target = targets.length === 1 ? targets[0] : targets[Math.floor(rand() * targets.length)];
    const d = damageOf(actor.f.stats, target.f.stats, t);
    target.hp = Math.max(0, target.hp - d.damage);
    log.push({ kind: 'act', t: now, actor: actor.f.id, target: target.f.id, ...d, hp: target.hp });
    if (target.hp <= 0) {
      target.alive = false;
      eliminated.push(target.f.id);
      log.push({ kind: 'ko', t: now, id: target.f.id });
    }
  }
  const alive = st
    .filter((s) => s.alive)
    .sort((a, b) => b.hp / b.f.stats.hp - a.hp / a.f.stats.hp || b.hp - a.hp || a.f.id - b.f.id)
    .map((s) => s.f.id);
  const ranking = [...alive, ...eliminated.reverse()];
  log.push({ kind: 'end', t: now, winner: ranking[0], ranking });
  return { log, winner: ranking[0], ranking };
}
