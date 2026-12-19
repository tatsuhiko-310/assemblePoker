// §14 テストベクタ
import { describe, expect, it } from 'vitest';
import { type Card, SUITS, makeCard, newChassisDeck, newEquipmentDeck } from '../src/rules/cards';
import { compareHands, evaluateHand, handScore, kickerLabels } from '../src/rules/hand';
import { computeStats, shotOutcome } from '../src/rules/build';
import { bestBuild, defaultScrapIndex, effectiveDps, effectiveReloadCycle, equippableCount } from '../src/rules/evaluate';
import { runDuel, runGauntlet, type LogEntry } from '../src/rules/battle';
import { createRng } from '../src/rules/random';
import type { WeaponKind } from '../src/rules/constants';

const C = (suit: WeaponKind, mk: number): Card => makeCard(SUITS.indexOf(suit) * 13 + mk - 1);

describe('§16 step1: デッキ', () => {
  it('52枚と25枚', () => {
    const d = newEquipmentDeck();
    expect(d).toHaveLength(52);
    expect(new Set(d.map((c) => c.id)).size).toBe(52);
    const ch = newChassisDeck();
    expect(ch).toHaveLength(25);
    expect(ch.filter((c) => c.id === 'junk')).toHaveLength(4);
  });
  it('赤J はエネルギー変換器', () => {
    const j = C('beam', 11);
    expect(computeStats('raptor', { core: j }).aptEngy).toBe(1);
  });
});

describe('§14-1 役判定', () => {
  it('スリーカード Mk.07 キッカー Mk.11, Mk.09', () => {
    const h = evaluateHand([
      C('beam', 7),
      C('ballista', 7),
      C('cannon', 7),
      C('assault', 3),
      C('ballista', 9),
      C('beam', 11), // エネルギー変換器（赤J）
      C('cannon', 2),
    ]);
    expect(h.name).toBe('スリーカード');
    expect(h.tiebreak.slice(0, 3)).toEqual([7, 11, 9]);
    expect(h.madeCards.every((c) => c.mk === 7)).toBe(true);
    expect(kickerLabels(h)).toEqual(['Mk.11', 'Mk.09']);
  });
  it('最弱ストレート Mk.01-02-03-04-05', () => {
    const h = evaluateHand([
      C('assault', 1),
      C('beam', 2),
      C('cannon', 3),
      C('ballista', 4),
      C('assault', 5),
      C('ballista', 13), // 複合装甲（青K）
      C('beam', 9),
    ]);
    expect(h.name).toBe('ストレート');
    expect(h.tiebreak).toEqual([5]);
    expect(h.label).toContain('Mk.01-02-03-04-05');
  });
  it('Mk.01 は最強ランク', () => {
    const a = evaluateHand([C('assault', 1), C('beam', 1), C('cannon', 3), C('ballista', 4), C('assault', 6)]);
    const b = evaluateHand([C('assault', 13), C('beam', 13), C('cannon', 3), C('ballista', 4), C('assault', 6)]);
    expect(compareHands(a, b)).toBeGreaterThan(0);
  });
  it('完全一致は 0（ハンド無効）', () => {
    const board = [C('assault', 2), C('beam', 5), C('cannon', 8), C('ballista', 10), C('assault', 12)];
    const a = evaluateHand([C('beam', 3), C('cannon', 4), ...board]);
    const b = evaluateHand([C('ballista', 3), C('assault', 4), ...board]);
    expect(compareHands(a, b)).toBe(0);
  });
  it('役の順序', () => {
    const flush = evaluateHand([C('beam', 2), C('beam', 5), C('beam', 8), C('beam', 10), C('beam', 3), C('cannon', 4), C('assault', 9)]);
    const fh = evaluateHand([C('beam', 2), C('cannon', 2), C('assault', 2), C('beam', 10), C('cannon', 10), C('ballista', 4), C('assault', 9)]);
    const sf = evaluateHand([C('beam', 6), C('beam', 7), C('beam', 8), C('beam', 9), C('beam', 10), C('cannon', 4), C('assault', 9)]);
    expect(flush.name).toBe('フラッシュ');
    expect(fh.name).toBe('フルハウス');
    expect(sf.name).toBe('ストレートフラッシュ');
    expect(compareHands(fh, flush)).toBeGreaterThan(0);
    expect(compareHands(sf, fh)).toBeGreaterThan(0);
  });
});

describe('高速役判定', () => {
  it('handScore の大小は compareHands と一致する', () => {
    const r = createRng(123);
    for (let i = 0; i < 3000; i++) {
      const deck = newEquipmentDeck();
      for (let k = deck.length - 1; k > 0; k--) {
        const j = Math.floor(r.next() * (k + 1));
        [deck[k], deck[j]] = [deck[j], deck[k]];
      }
      const board = deck.slice(4, 9);
      const a = [deck[0], deck[1], ...board];
      const b = [deck[2], deck[3], ...board];
      const c = compareHands(evaluateHand(a), evaluateHand(b));
      const s = handScore(a) - handScore(b);
      expect(Math.sign(s)).toBe(Math.sign(c));
    }
  });
});

describe('§14-2 ステータス算出', () => {
  it('タイタン', () => {
    const s = computeStats('titan', {
      larm: C('assault', 8),
      rarm: C('assault', 7),
      lshoulder: C('ballista', 9),
      rshoulder: C('ballista', 10),
      core: C('ballista', 13), // 複合装甲（青K）
    });
    expect(s.totalWeight).toBe(536);
    expect(s.interval).toBeCloseTo(2.744, 6);
    expect(s.avoid * 100).toBeCloseTo(5.667, 3);
    expect(s.maxHp).toBe(285);
    expect(s.physResist).toBeCloseTo(0.15);
    expect(s.engyResist).toBeCloseTo(0.2);
    expect(s.weapons.find((w) => w.slot === 'larm')!.power).toBeCloseTo(37.44);
    expect(s.weapons.find((w) => w.slot === 'rshoulder')!.power).toBeCloseTo(97.5);
  });
  it('ファルコン＋軽量化シャーシ', () => {
    const s = computeStats('falcon', {
      larm: C('beam', 3),
      rarm: C('beam', 4),
      lshoulder: C('cannon', 2),
      rshoulder: C('cannon', 3),
      core: C('cannon', 12), // 軽量化シャーシ（赤Q）
    });
    expect(s.totalWeight).toBe(93);
    expect(s.interval).toBeCloseTo(0.972, 6);
    expect(s.avoid * 100).toBeCloseTo(79.5, 6);
    expect(s.category).toBe('超軽量');
    expect(s.weapons[0].power).toBeCloseTo(8.58);
  });
  it('総重量の下限は 1', () => {
    expect(computeStats('falcon', { core: C('cannon', 12) }).totalWeight).toBe(25);
  });
  it('耐性 §13-3', () => {
    expect(computeStats('titan', { core: C('cannon', 13) }).engyResist).toBeCloseTo(0.35);
    expect(computeStats('falcon', { core: C('assault', 13) }).physResist).toBeCloseTo(0.35);
    expect(computeStats('titan', {}).physResist).toBe(0);
  });
});

describe('§14-3 1発のダメージ', () => {
  it('バリスタMk.10', () => {
    const o = shotOutcome({ power: 97.5, baseHit: 0.7, attr: 'phys' }, { avoid: 0.4, physResist: 0.1, engyResist: 0 });
    expect(o.hitChance).toBeCloseTo(0.42);
    expect(o.damage).toBeCloseTo(87.75);
  });
  it('ビームMk.10', () => {
    const o = shotOutcome({ power: 28.6, baseHit: 1, attr: 'engy' }, { avoid: 0.795, physResist: 0, engyResist: 0 });
    expect(o.hitChance).toBeCloseTo(0.205);
    expect(o.damage).toBeCloseTo(28.6);
  });
});

function unitWithInterval(id: string, chassis: 'falcon' | 'titan', slots: Parameters<typeof computeStats>[1]) {
  return { id, stats: computeStats(chassis, slots) };
}

describe('§14-4 / 14-5 ATB とリロード', () => {
  const A = unitWithInterval('A', 'falcon', {
    larm: C('beam', 3),
    rarm: C('beam', 4),
    lshoulder: C('cannon', 2),
    rshoulder: C('cannon', 3),
    core: C('cannon', 12),
  });
  const B = unitWithInterval('B', 'titan', {
    larm: C('assault', 8),
    rarm: C('assault', 7),
    lshoulder: C('ballista', 9),
    rshoulder: C('ballista', 10),
    core: C('ballista', 13),
  });
  // 攻撃が当たらないよう、HPを十分大きくした複製で行動時刻だけを見る
  const tough = (u: typeof A) => ({ ...u, stats: { ...u.stats, maxHp: 1e9 } });
  const { log } = runDuel(tough(A), tough(B), createRng(1).next);
  const acts = (side: 'A' | 'B') => log.filter((e): e is Extract<LogEntry, { kind: 'act' }> => e.kind === 'act' && e.actor === side && e.t <= 20 + 1e-9).map((e) => e.t);

  it('最初の20秒の行動時刻', () => {
    const a = acts('A');
    expect(a).toHaveLength(20);
    expect(a[0]).toBeCloseTo(0.972);
    expect(a[19]).toBeCloseTo(19.44);
    const b = acts('B');
    expect(b.map((t) => +t.toFixed(3))).toEqual([2.744, 5.488, 8.232, 10.976, 13.72, 16.464, 19.208]);
  });
  it('カノン（3.6秒）の実効周期 3.888', () => {
    const shots = log.filter((e) => e.kind === 'fire' && e.actor === 'A' && e.slot === 'lshoulder').map((e) => e.t);
    expect(shots[0]).toBeCloseTo(0.972);
    expect(shots[1]).toBeCloseTo(4.86);
    expect(effectiveReloadCycle(3.6, 0.972)).toBeCloseTo(3.888);
  });
  it('バリスタ（3.8秒）の実効周期 5.488', () => {
    const shots = log.filter((e) => e.kind === 'fire' && e.actor === 'B' && e.slot === 'lshoulder').map((e) => e.t);
    expect(shots[0]).toBeCloseTo(2.744);
    expect(shots[1]).toBeCloseTo(8.232);
    expect(effectiveReloadCycle(3.8, 2.744)).toBeCloseTo(5.488);
  });
  it('同じシードから同じログ', () => {
    const r1 = runGauntlet([A, B], [B, A], createRng(42).next);
    const r2 = runGauntlet([A, B], [B, A], createRng(42).next);
    expect(r1).toEqual(r2);
    expect(r1.log[r1.log.length - 1].kind).toBe('end');
  });
  it('勝ち残った機体は 40% 回復', () => {
    const r = runGauntlet([A, A], [B, B], createRng(7).next);
    const heals = r.log.filter((e) => e.kind === 'heal');
    for (const h of heals) if (h.kind === 'heal') expect(h.amount).toBeLessThanOrEqual(175 * 0.4 + 1e-9);
  });
});

describe('§14-6 / 13-5 評価', () => {
  it('フラッシュは腕2枚しか積めない', () => {
    const board = [C('beam', 3), C('beam', 5), C('beam', 7), C('beam', 9), C('beam', 10)];
    expect(equippableCount(board)).toBe(2);
    const r = bestBuild('sentinel', board, { boardCount: 5 });
    expect(Object.keys(r.pick).sort()).toEqual(['larm', 'rarm']);
  });
  it('実効DPS は正', () => {
    const s = computeStats('titan', { lshoulder: C('ballista', 10) });
    // ceil(3.8 / 2.2) = 2 → 周期 4.4
    const expected = (97.5 * 0.9 * 0.7 * 0.6) / (2 * s.interval);
    expect(effectiveDps(s)).toBeCloseTo(expected);
  });
  it('残骸コールは場から1枚まで', () => {
    const board = [C('ballista', 9), C('ballista', 10), C('assault', 8), C('assault', 7), C('ballista', 13)];
    const r = bestBuild('titan', board, { boardCount: 5, maxFromBoard: 1 });
    expect(Object.keys(r.pick)).toHaveLength(1);
  });
  it('スクラップ既定', () => {
    const board = [C('ballista', 9), C('assault', 10), C('beam', 8), C('assault', 13), C('ballista', 2)];
    expect(defaultScrapIndex(board, [C('beam', 2)])).toBe(3); // 腕はストックにある → 肩/コアのうち型番最大（青K）
  });
});
