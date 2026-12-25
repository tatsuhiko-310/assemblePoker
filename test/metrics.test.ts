import { expect, it } from 'vitest';
// 仕様書の参考値との照合（数値はシミュレーションなので幅を持たせる）
import { Table } from '../src/game/table';
import { viewFor } from '../src/game/view';
import { botAct, botDrink } from '../src/game/bot';
import { DEFAULT_TUNING } from '../src/rules/params';
import { createRng, shuffle } from '../src/rules/random';
import { adventurerDeck, dealBoard, dungeonDeck, sum, visibleBoard } from '../src/rules/cards';
import { boardTotalDist, bustRate } from '../src/game/odds';
import { makeHint, type HintKind } from '../src/rules/hints';

it('仕様書の参考値と一致する', () => {
  const r = createRng(42).next;
  let allBust = 0, allBust2 = 0; const N = 100000;
  for (let i = 0; i < N; i++) {
    const d = shuffle(dungeonDeck(), r), a = shuffle(adventurerDeck(), r);
    const F = sum(dealBoard(d));
    if ([0, 1].every((k) => a[2 * k] + a[2 * k + 1] < F)) allBust2++;
    if ([0, 1, 2].every((k) => a[2 * k] + a[2 * k + 1] < F)) allBust++;
  }
  console.log('2人全滅率', (allBust2 / N * 100).toFixed(1));
  // トラップ2枚・2枚追加（ボスは数字だけ）の試算では 30.2%
  expect(Math.abs(allBust2 / N - 0.302)).toBeLessThan(0.008);
  console.log('3人全滅率', (allBust / N * 100).toFixed(1));
  const kinds: (HintKind | null)[] = [null, 'exact', 'rough', 'band', 'parity'];
  const certainBy: Record<string, number> = {};
  for (const k of kinds) {
    let certain = 0; const M = 20000;
    for (let i = 0; i < M; i++) {
      const board = dealBoard(shuffle(dungeonDeck(), r)), a = shuffle(adventurerDeck(), r);
      const hint = k ? makeHint(k, board[board.length - 2], board[board.length - 1], r) : null;
      const b = bustRate(a[0] + a[1], boardTotalDist(visibleBoard(board, 4), hint));
      if (b < 1e-9 || b > 1 - 1e-9) certain++;
    }
    console.log('生死確定', k, (certain / M * 100).toFixed(1));
    // トラップで伏せ札の枚数が読めなくなるぶん、確定しにくい。ヒントがあると確定しやすくなることだけ確かめる
    certainBy[String(k)] = certain / M;
  }
  for (const k of ['exact', 'rough', 'band', 'parity']) expect(certainBy[k]).toBeGreaterThan(certainBy.null);
  let hands = 0, vanishedFrac = 0, drinkFrac = 0; const G = 60;
  for (let g = 0; g < G; g++) {
    const t = Table.create(DEFAULT_TUNING, [0, 1, 2].map((i) => ({ name: 'P' + i, cpu: true })), g * 7 + 1);
    const rr = createRng(g + 99).next;
    let lost = 0;
    while (t.s.phase !== 'over') {
      if (t.s.phase === 'bet') { const i = t.s.turn; const dd = botDrink(viewFor(t, i), i, rr); if (dd != null) t.drink(i, dd); t.act(i, botAct(viewFor(t, i), i, rr)); }
      else if (t.s.phase === 'end') t.nextHand(); else t.auto();
    }
    hands += t.s.handNo; lost = t.s.stats.vanished / (t.s.stats.vanished + t.s.stats.drinks + sum(t.s.players.map(p=>p.chips)));
    const start = 3 * DEFAULT_TUNING.startingChips;
    vanishedFrac += t.s.stats.vanished / start; drinkFrac += t.s.stats.drinks / start;
  }
  expect(hands / G).toBeGreaterThan(12);
  expect(hands / G).toBeLessThan(35);
  console.log('平均ハンド数', (hands / G).toFixed(1), '消滅（ポット）比率', (vanishedFrac / G * 100).toFixed(1), '酒代', (drinkFrac / G * 100).toFixed(1));
}, 100000);
