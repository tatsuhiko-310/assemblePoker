import { describe, expect, it } from 'vitest';
import { Table } from '../src/game/table';
import { decide } from '../src/game/bot';
import { DEFAULT_TUNING as T } from '../src/rules/params';
import { createRng } from '../src/rules/random';

function names(n: number) {
  return Array.from({ length: n }, (_, i) => ({ name: `P${i}`, cpu: true }));
}

function play(t: Table, seed: number, random = false) {
  const r = createRng(seed);
  const total = t.s.seats.length * T.startingChips;
  for (let step = 0; step < 20000 && t.s.phase !== 'gameEnd'; step++) {
    if (t.s.phase === 'result') {
      t.nextHand();
      continue;
    }
    const i = t.s.toAct!;
    expect(i).not.toBeNull();
    let a = random ? ({ type: 'fold' } as ReturnType<typeof decide>) : decide(t, i, r.next);
    if (random) {
      const l = t.legal(i)!;
      const opts = [{ type: 'fold' } as const, { type: 'allin' } as const, ...(l.check ? [{ type: 'check' } as const] : []), ...(l.call != null ? [{ type: 'call' } as const] : [])];
      if (l.raiseMin != null) opts.push({ type: 'raise', to: l.raiseMin } as never);
      a = opts[Math.floor(r.next() * opts.length)];
    }
    expect(t.act(i, a)).toBeNull();
    const sum = t.s.seats.reduce((x, p) => x + p.chips + p.committed * (t.s.phase === 'bet' ? 1 : 0), 0);
    expect(sum).toBe(total);
    for (const p of t.s.seats) expect(p.chips).toBeGreaterThanOrEqual(0);
  }
  expect(t.s.phase).toBe('gameEnd');
}

describe('テーブル進行', { timeout: 60000 }, () => {
  it('ヘッズアップはボタンが SB で先に行動', () => {
    const t = Table.create(names(2), T, 1);
    expect(t.s.sbSeat).toBe(t.s.button);
    expect(t.s.toAct).toBe(t.s.button);
  });
  it('3人以上は BB の左（UTG）から', () => {
    const t = Table.create(names(4), T, 2);
    expect(t.s.toAct).toBe((t.s.bbSeat + 1) % 4);
  });
  it('全員フォールドなら戦闘なしでポット獲得', () => {
    const t = Table.create(names(3), T, 3);
    t.act(t.s.toAct!, { type: 'fold' });
    t.act(t.s.toAct!, { type: 'fold' });
    expect(t.s.result!.kind).toBe('fold');
    expect(t.s.result!.awards[0].seat).toBe(t.s.bbSeat);
  });
  it('サイドポット：短いオールインは自分の段階までしか取れない', () => {
    const t = Table.create(names(3), T, 4);
    t.s.seats.forEach((p, i) => (p.committed = [500, 2000, 2000][i]));
    t.s.seats[0].folded = false;
    const aw = t.distribute([0, 1, 2]);
    expect(aw.find((a) => a.seat === 0)!.amount).toBe(1500);
    expect(aw.find((a) => a.seat === 1)!.amount).toBe(3000);
  });
  for (const n of [2, 3, 4, 5]) {
    it(`${n}人：CPU 同士で最後まで（チップは保存される）`, () => {
      for (let seed = 1; seed <= 3; seed++) play(Table.create(names(n), T, seed * 31 + n), seed);
    });
    it(`${n}人：ランダム操作でも最後まで`, () => {
      for (let seed = 1; seed <= 10; seed++) play(Table.create(names(n), T, seed * 97 + n), seed + 500, true);
    });
  }
  it('状態は JSON で保存・復元できる', () => {
    const t = Table.create(names(3), T, 9);
    const c = new Table(JSON.parse(JSON.stringify(t.s)));
    expect(c.legal(c.s.toAct!)).toEqual(t.legal(t.s.toAct!));
  });
});
