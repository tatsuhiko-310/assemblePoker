import { describe, expect, it } from 'vitest';
import { CHASSIS, CHASSIS_DECK, POOL, PART_COUNT, affinityOdds, probAllParts, PARTS, type Card, chassisByCode } from '../src/rules/cards';
import { autoBuild, computeBuild, hasAllParts, isValidLoadout } from '../src/rules/build';
import { runBattle } from '../src/rules/battle';
import { DEFAULT_TUNING as T, PART_VALUES, BASE, BONUS_VALUES, rating } from '../src/rules/params';
import { createRng, shuffle } from '../src/rules/random';

const find = (suit: string, part: string, kind: string, nth = 0) => POOL.filter((c) => c.suit === suit && c.part === part && c.kind === kind)[nth];

describe('パーツプールと素体', () => {
  it('36枚・すべてユニーク・コア以外は各8枚、コアは各スート1枚', () => {
    expect(POOL).toHaveLength(36);
    const uniq = new Set(POOL.map((c) => `${c.suit}${c.part}${c.kind}`));
    expect(uniq.size).toBe(36);
    for (const part of ['rarm', 'larm', 'engine', 'armor'] as const) expect(POOL.filter((c) => c.part === part)).toHaveLength(8);
    for (const s of ['S', 'H', 'D', 'C']) expect(POOL.filter((c) => c.part === 'core' && c.suit === s)).toHaveLength(1);
  });
  it('素体デッキ8枚：各スートの単色素体が2枚ずつ', () => {
    expect(CHASSIS_DECK).toHaveLength(8);
    for (const s of ['S', 'H', 'D', 'C']) {
      const ch = CHASSIS.filter((c) => c.suit === s);
      expect(ch).toHaveLength(1);
      expect(CHASSIS_DECK.filter((code) => code === ch[0].code)).toHaveLength(2);
    }
  });
  it('7枚から5部位が揃う確率：試行と厳密値が一致', () => {
    expect(PART_COUNT.core).toBe(4);
    const exact = probAllParts(PARTS);
    const r = createRng(1);
    let hit = 0;
    const N = 40000;
    for (let i = 0; i < N; i++) if (hasAllParts(shuffle([...POOL], r.next).slice(0, 7))) hit++;
    expect(Math.abs(hit / N - exact)).toBeLessThan(0.01);
  });
});

describe('適正スートの確率', () => {
  it('厳密値：合計1・4部位コンプは0.78%・コア込みは0.078%', () => {
    const o = affinityOdds();
    expect(o.exactly.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(o.atLeast[1]).toBeCloseTo(0.8936, 3);
    expect(o.fourComplete).toBeCloseTo(0.00781, 4);
    expect(o.fiveComplete).toBeCloseTo(0.000779, 5);
    // 試行と照合
    const r = createRng(7);
    const N = 40000;
    let two = 0;
    for (let i = 0; i < N; i++) {
      const d = shuffle([...POOL], r.next).slice(0, 7).filter((c) => c.suit === 'H');
      if (new Set(d.map((c) => c.part)).size >= 2) two++;
    }
    expect(Math.abs(two / N - o.atLeast[2])).toBeLessThan(0.01);
  });
});

describe('組み立て', () => {
  const ch = chassisByCode('F-02'); // ♥専用・標準
  it('枠のルール', () => {
    expect(isValidLoadout([find('S', 'core', 'core', 0)])).toBe(true);
    expect(isValidLoadout([find('S', 'core', 'core', 0), find('H', 'core', 'core', 0)])).toBe(false);
    expect(isValidLoadout([find('S', 'rarm', 'A'), find('H', 'rarm', 'B')])).toBe(false);
  });
  it('すべて加算：ベース＋装備＋ボーナス', () => {
    const cards: Card[] = [find('H', 'rarm', 'A'), find('H', 'larm', 'B'), find('H', 'engine', 'A'), find('H', 'armor', 'B'), find('H', 'core', 'core')];
    const b = computeBuild(cards, ch, T);
    expect(b.complete).toBe(true);
    // 適正スートでの統一は B_s ではなく B_f（適正フルコンプ）で評価する
    expect(b.suit).toBe(false);
    expect(b.affinityCount).toBe(5);
    expect(b.affinityTier).toBe('full');
    const expectMob = BASE.standard.mob + PART_VALUES.rarm.A.mob + PART_VALUES.larm.B.mob + PART_VALUES.engine.A.mob + PART_VALUES.armor.B.mob + PART_VALUES.core.mob + BONUS_VALUES.complete.mob + BONUS_VALUES.affinity.full.mob;
    expect(b.stats.mob).toBe(expectMob);
    const expectRed = BASE.standard.red + PART_VALUES.armor.B.red + PART_VALUES.core.red + BONUS_VALUES.complete.red + BONUS_VALUES.affinity.full.red;
    expect(b.stats.red).toBe(expectRed);
  });
  it('出やすさに応じた強さ：珍しい役ほどボーナスが大きい', () => {
    const r = (k: keyof typeof BONUS_VALUES.affinity) => rating(BONUS_VALUES.affinity[k]);
    const order = [r(1), r(2), r(3), r(4), r('comp'), r('full')];
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThan(order[i - 1]);
    // 適正の段階：2枚は 1枚ごとの加算ではなく段階
    const two = computeBuild([find('H', 'rarm', 'A'), find('H', 'larm', 'A')], ch, T);
    expect(two.affinityTier).toBe(2);
    expect(two.bonus.affinity).toEqual(BONUS_VALUES.affinity[2]);
    // 適正スート以外の4枚統一は B_s（4枚）
    const s4 = computeBuild([find('S', 'rarm', 'A'), find('S', 'larm', 'A'), find('S', 'engine', 'A'), find('S', 'armor', 'A')], ch, T);
    expect(s4.suit).toBe(true);
    expect(s4.bonus.suit).toEqual(BONUS_VALUES.suit[4]);
  });
  it('装備ゼロでも素の性能で戦える', () => {
    const b = computeBuild([], ch, T);
    expect(b.stats.fire).toBeGreaterThan(0);
    expect(b.stats.mob).toBeGreaterThan(0);
  });
  it('コアは素体と同じスートのものしか組み込めない', () => {
    const seven = [find('S', 'core', 'core', 0), find('C', 'core', 'core', 0), find('H', 'rarm', 'A'), find('H', 'larm', 'A'), find('D', 'engine', 'B'), find('C', 'armor', 'B'), find('S', 'rarm', 'B')];
    const b = autoBuild(seven, ch, T); // ♥専用
    expect(b.cards.some((c) => c.part === 'core')).toBe(false);
    const withH = autoBuild([...seven.slice(1), find('H', 'core', 'core', 0)], ch, T);
    expect(withH.cards.filter((c) => c.part === 'core').map((c) => c.suit)).toEqual(['H']);
    expect(isValidLoadout([find('S', 'core', 'core', 0)], ch)).toBe(false);
    expect(isValidLoadout([find('H', 'core', 'core', 0)], ch)).toBe(true);
  });
  it('コンプリートはコア以外の4部位が揃えば成立（コアは不要）', () => {
    const four = [find('S', 'rarm', 'A'), find('H', 'larm', 'B'), find('D', 'engine', 'A'), find('C', 'armor', 'B')];
    expect(computeBuild(four, ch, T).complete).toBe(true);
    expect(computeBuild(four.slice(0, 3), ch, T).complete).toBe(false);
    // スートの合わないコアしかなくても、4部位でコンプリートを選ぶ
    const b = autoBuild([...four, find('S', 'core', 'core', 0), find('C', 'core', 'core', 0), find('D', 'rarm', 'B')], ch, T);
    expect(b.complete).toBe(true);
  });
  it('自動選択：全組み合わせの中で評価値が最大', () => {
    const seven = [find('H', 'core', 'core', 0), find('S', 'core', 'core', 0), find('S', 'rarm', 'A'), find('S', 'larm', 'A'), find('D', 'engine', 'B'), find('C', 'armor', 'B'), find('D', 'rarm', 'B')];
    const b = autoBuild(seven, ch, T);
    expect(isValidLoadout(b.cards, ch)).toBe(true);
    // 全組み合わせで最大であること
    for (let mask = 0; mask < 128; mask++) {
      const cs = seven.filter((_, i) => mask & (1 << i));
      if (isValidLoadout(cs, ch)) expect(computeBuild(cs, ch, T).rating).toBeLessThanOrEqual(b.rating + 1e-9);
    }
  });
});

describe('ATB 戦闘', () => {
  const st = (mob: number, fire: number, hp: number, red: number) => ({ mob, fire, hp, red });
  it('2人戦は乱数を使わない（決定論）', () => {
    const r = runBattle([{ id: 0, stats: st(12, 10, 100, 1) }, { id: 1, stats: st(9, 14, 110, 3) }], T, () => {
      throw new Error('乱数を使った');
    });
    expect(r.ranking).toHaveLength(2);
  });
  it('ダメージ = 火力 − 軽減（下限あり）', () => {
    const r = runBattle([{ id: 0, stats: st(10, 10, 50, 0) }, { id: 1, stats: st(5, 3, 50, 20) }], T, () => 0);
    const a = r.log.find((e) => e.kind === 'act' && e.actor === 0)!;
    if (a.kind === 'act') expect(a.damage).toBe(T.minDamage);
    const b = r.log.find((e) => e.kind === 'act' && e.actor === 1)!;
    if (b.kind === 'act') expect(b.damage).toBe(3);
  });
  it('行動時刻は 100 ÷ (機動 × 係数) の倍数', () => {
    const r = runBattle([{ id: 0, stats: st(10, 1, 1000, 0) }, { id: 1, stats: st(5, 1, 1000, 0) }], { ...T, battleTimeLimit: 10 }, () => 0);
    const ts = r.log.filter((e) => e.kind === 'act' && e.actor === 1).map((e) => e.t);
    expect(ts[0]).toBeCloseTo(100 / (5 * T.gaugeCoef));
    expect(ts[1]).toBeCloseTo((2 * 100) / (5 * T.gaugeCoef));
  });
  it('同格同士は揺らぎで決着し、勝者はシードで変わる', () => {
    const winners = new Set<number>();
    for (let seed = 1; seed < 40; seed++) {
      const r = runBattle([{ id: 0, stats: st(10, 10, 100, 1) }, { id: 1, stats: st(10, 10, 100, 1) }], T, createRng(seed).next);
      winners.add(r.winner);
    }
    expect(winners.size).toBe(2);
  });
  it('5体の乱戦でも必ず1体が残る', () => {
    const r = runBattle([0, 1, 2, 3, 4].map((id) => ({ id, stats: st(8 + id, 9 + id, 100, id % 3) })), T, createRng(3).next);
    expect(new Set(r.ranking).size).toBe(5);
    expect(r.log.at(-1)!.kind).toBe('end');
  });
});
