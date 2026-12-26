import { expect, it } from 'vitest';
// CPU 同士の対戦で、ゲームとして成り立っているかを確かめる（数値はシミュレーションなので幅を持たせる）
import { Table } from '../src/game/table';
import { viewFor } from '../src/game/view';
import { botAct } from '../src/game/bot';
import { DEFAULT_TUNING } from '../src/rules/params';
import { createRng } from '../src/rules/random';
import { adventurerDeck, dVal, dungeonDeck, sum } from '../src/rules/cards';
import { shuffle } from '../src/rules/random';
import type { Action } from '../src/game/table';

type Strat = 'cpu' | 'never';

function play(strats: Strat[], seed: number) {
  const n = strats.length;
  const t = Table.create({ ...DEFAULT_TUNING, players: n }, strats.map((s, i) => ({ name: `${s}${i}`, cpu: true })), seed);
  const r = createRng(seed).next;
  let buys = 0;
  let challengers = 0;
  while (t.s.phase !== 'over') {
    if (t.s.phase === 'shop' || t.s.phase === 'decide') {
      const i = t.pending()[0];
      let a: Action;
      if (strats[i] === 'never') a = t.s.phase === 'shop' ? { type: 'pass' } : t.legal(i)!.canGo ? { type: 'go' } : { type: 'retreat' };
      else a = botAct(viewFor(t, i), i, r);
      if (a.type === 'buy') buys++;
      if (a.type === 'go') challengers++;
      t.act(i, a);
    } else if (t.s.phase === 'end') t.nextHand();
    else t.auto();
  }
  return { t, buys, challengers };
}

it('装備なしの踏破率（手札5〜12）', () => {
  const r = createRng(42).next;
  const rate: number[] = [];
  for (const size of [4, 5, 6, 7]) {
    let ok = 0;
    const N = 40000;
    for (let i = 0; i < N; i++) {
      const F = sum(shuffle(dungeonDeck(), r).slice(0, size).map(dVal));
      const a = shuffle(adventurerDeck(), r);
      if (a[0] + a[1] >= F) ok++;
    }
    rate.push(ok / N);
  }
  console.log('装備なしの踏破率', rate.map((x) => (x * 100).toFixed(0)).join(' / '));
  // 4体はほぼ踏破、7体はほぼ無理、6体が半々より少し下
  expect(rate[0]).toBeGreaterThan(0.85);
  expect(rate[2]).toBeGreaterThan(0.38);
  expect(rate[2]).toBeLessThan(0.52);
  expect(rate[3]).toBeLessThan(0.3);
});

it('考えて装備を買う CPU は、何も買わない相手に勝ち越す', () => {
  let cpuWins = 0;
  let games = 0;
  let buys = 0;
  let rounds = 0;
  let challengers = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const mix: Strat[] = seed % 2 ? ['cpu', 'never', 'cpu', 'never'] : ['never', 'cpu', 'never', 'cpu'];
    const g = play(mix, seed * 7);
    games++;
    buys += g.buys;
    challengers += g.challengers;
    rounds += g.t.s.handNo;
    const top = Math.max(...g.t.s.players.map((p) => p.chips));
    const tops = g.t.s.players.map((p, i) => (p.chips === top ? i : -1)).filter((i) => i >= 0);
    for (const i of tops) if (mix[i] === 'cpu') cpuWins += 1 / tops.length;
  }
  console.log('CPU の勝率', ((cpuWins / games) * 100).toFixed(0), '% / 1ダンジョンの購入', (buys / rounds).toFixed(2), '/ 挑んだ人数', (challengers / rounds).toFixed(2));
  expect(cpuWins / games).toBeGreaterThan(0.7);
}, 120000);
