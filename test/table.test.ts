import { describe, expect, it } from 'vitest';
import { Table, type TableState } from '../src/game/table';
import { viewFor } from '../src/game/view';
import { botAct, botDrink, parseHint } from '../src/game/bot';
import { estimate } from '../src/game/odds';
import { DEFAULT_TUNING, clampTuning } from '../src/rules/params';
import { createRng } from '../src/rules/random';
import { hintLikelihood, makeHint } from '../src/rules/hints';
import { adventurerDeck, charm, dCard, dungeonDeck, equipDeck, equipPrice, killedBy, margin, sum } from '../src/rules/cards';

const seats = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, cpu: true }));

/** 卓を作り、ダンジョンと手札を指定した状態に差し替える */
function rigged(n: number, board: number[], hands: number[][], chips?: number[]) {
  const t = Table.create({ ...DEFAULT_TUNING, players: n }, seats(n), 1);
  t.s.board = board;
  t.s.reward = 24;
  t.s.shown = board.length - 3;
  t.s.players.forEach((p, i) => {
    p.hand = hands[i];
    if (chips) p.chips = chips[i];
  });
  return t;
}

/** まだの人に行動させる。plan(i) が返す行動、なければ買い物は終え、挑む */
function playToEnd(t: Table, plan: (i: number, t: Table) => 'buy' | 'pass' | 'go' | 'retreat' | null = () => null) {
  let guard = 0;
  while (t.s.phase !== 'end' && guard++ < 200) {
    if (t.s.phase === 'shop' || t.s.phase === 'decide') {
      const i = t.pending()[0];
      const a = plan(i, t) ?? (t.s.phase === 'shop' ? 'pass' : 'go');
      expect(t.act(i, { type: a })).toBeNull();
    } else t.auto();
  }
}

describe('カード', () => {
  it('山札の枚数：ダンジョン20（4属性×1〜5）、冒険者32（5〜12×4）、装備22', () => {
    expect(dungeonDeck().length).toBe(20);
    expect(new Set(dungeonDeck()).size).toBe(20);
    expect(adventurerDeck().length).toBe(32);
    expect(Math.min(...adventurerDeck())).toBe(5);
    expect(Math.max(...adventurerDeck())).toBe(12);
    expect(equipDeck().length).toBe(22);
  });
  it('装備の値段は 3, 5, 7…と上がる', () => {
    expect([0, 1, 2, 3].map(equipPrice)).toEqual([3, 5, 7, 9]);
  });
  it('護符はその属性のいちばん強い魔物を1枚無効にする。同じ属性の護符2枚なら2体', () => {
    const d = [dCard(2, 3), dCard(2, 5), dCard(0, 4), dCard(2, 1)];
    expect(killedBy([charm(2)], d)).toEqual([1]);
    expect(killedBy([charm(2), charm(2)], d)).toEqual([1, 0]);
    expect(killedBy([charm(1)], d)).toEqual([]);
    // 手札 6+5、武器+2、竜の護符：13 −（3+4+1）= 5
    expect(margin([6, 5], [2, charm(2)], d)).toBe(5);
  });
});

describe('パラメータ', () => {
  it('範囲外の値は丸める', () => {
    expect(clampTuning({ players: 9 }).players).toBe(5);
    expect(clampTuning({ startingChips: -3 }).startingChips).toBe(20);
  });
});

describe('ヒント', () => {
  it('同じ客は誰が奢っても同じ中身', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 7);
    const lines = t.s.patrons.map((p) => p.hint.line);
    t.drink(0, 0);
    expect(t.s.patrons[0].hint.line).toBe(lines[0]);
  });
  it('客はみな本当のことを言う', () => {
    const r = createRng(3).next;
    for (let i = 0; i < 200; i++) {
      const a = 1 + Math.floor(r() * 5), b = 1 + Math.floor(r() * 5);
      for (const k of ['exact', 'rough', 'band', 'parity'] as const) expect(hintLikelihood(makeHint(k, a, b, r), a, b)).toBeGreaterThan(0);
    }
  });
  it('偶奇のヒントは合計の偶奇と一致し、CPU が読み取れる', () => {
    const r = createRng(5).next;
    for (const [a, b] of [[1, 1], [2, 3], [5, 4], [5, 5]]) {
      const h = makeHint('parity', a, b, r);
      expect(h.even).toBe((a + b) % 2 === 0);
      expect(parseHint(h.line)).toMatchObject({ kind: 'parity', even: h.even });
    }
  });
  it('ヒントはボス2枚の数字についての本当のこと', () => {
    for (let seed = 1; seed < 30; seed++) {
      const t = Table.create(DEFAULT_TUNING, seats(3), seed);
      const n = t.s.board.length;
      const [a, b] = [t.s.board[n - 2] % 10, t.s.board[n - 1] % 10];
      for (const p of t.s.patrons) expect(hintLikelihood(p.hint, a, b)).toBeGreaterThan(0);
    }
  });
});

describe('進行', () => {
  it('規模4〜7、最初は最後の3枚が伏せ。まず挑むか撤退か、挑んだ人だけが買い物、そのあと踏破', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 11);
    const n = t.s.board.length;
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThanOrEqual(7);
    expect(t.s.shown).toBe(n - 3);
    expect(t.s.phase).toBe('decide');
    expect(t.legal(0)!.canBuy).toBe(false);
    // 順番はない：誰からでも動ける
    for (const [k, a] of [[2, 'go'], [0, 'retreat'], [1, 'go']] as const) expect(t.act(k, { type: a })).toBeNull();
    // 決まったら1体が姿を見せ、挑んだ人だけが買い物
    expect(t.s.shown).toBe(n - 2);
    expect(t.s.phase).toBe('shop');
    expect(t.legal(0)).toBeNull();
    expect(t.pending().sort()).toEqual([1, 2]);
    t.act(1, { type: 'pass' });
    t.act(2, { type: 'pass' });
    expect(t.s.phase).toBe('show');
  });
  it('誰も挑まなければ、買い物を飛ばして踏破（正体を確かめるだけ）へ', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 16);
    for (const k of [0, 1, 2]) t.act(k, { type: 'retreat' });
    expect(t.s.phase).toBe('show');
  });
  it('挑むか撤退かは全員がそろうまで伏せておく', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 14);
    const c0 = t.s.players[0].chips;
    t.act(0, { type: 'go' });
    t.act(1, { type: 'retreat' });
    expect(t.s.players[0].challenged).toBe(false);
    expect(t.s.players[0].chips).toBe(c0);
    expect(viewFor(t, 2).players[0].decision).toBeNull();
    expect(viewFor(t, 0).players[0].decision).toBe('go');
    expect(t.act(0, { type: 'retreat' })).not.toBeNull();
    t.act(2, { type: 'go' });
    expect(t.s.players[0].challenged).toBe(true);
    expect(t.s.players[0].chips).toBe(c0 - DEFAULT_TUNING.entryFee);
    expect(t.s.players[1].folded).toBe(true);
  });
  it('時間切れは、まだの人全員を「撤退」／「準備完了」にする', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 15);
    t.act(1, { type: 'go' });
    expect(t.timeout()).toBe(true);
    expect(t.s.players[0].folded).toBe(true);
    expect(t.s.phase).toBe('shop');
    expect(t.timeout()).toBe(true);
    expect(t.s.phase).toBe('show');
  });
  it('装備を買っても準備完了までは続けて買え、値段が上がる。中身は本人にしか見えない', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 12);
    for (const k of [0, 1, 2]) t.act(k, { type: 'go' });
    const i = 1;
    const c0 = t.s.players[i].chips;
    expect(t.act(i, { type: 'buy' })).toBeNull();
    expect(t.legal(i)).not.toBeNull();
    expect(t.legal(i)!.price).toBe(5);
    t.act(i, { type: 'buy' });
    expect(t.s.players[i].chips).toBe(c0 - 3 - 5);
    const other = (i + 1) % 3;
    expect(viewFor(t, i).players[i].equip!.length).toBe(2);
    expect(viewFor(t, other).players[i].equip).toBeNull();
    expect(viewFor(t, other).players[i].equipCount).toBe(2);
  });
  it('撤退した人は入場料も装備の代金も払わない', () => {
    const t = Table.create(DEFAULT_TUNING, seats(2), 13);
    const i = 0;
    const before = t.s.players[i].chips;
    playToEnd(t, (j, tt) => (j === i && tt.s.phase === 'decide' ? 'retreat' : null));
    expect(t.s.players[i].chips).toBe(before);
    expect(t.s.result!.margins[i]).toBeNull();
  });
});

describe('判定', () => {
  // ダンジョン：獣3・竜5・魔2・竜4・不死1（合計15）
  const board = [dCard(0, 3), dCard(2, 5), dCard(3, 2), dCard(2, 4), dCard(1, 1)];
  it('手札＋武器 − ダンジョン がいちばん高い人が報酬を取る', () => {
    const t = rigged(3, board, [[8, 9], [10, 6], [5, 5]]);
    playToEnd(t);
    expect(t.s.result!.F).toBe(15);
    expect(t.s.result!.margins).toEqual([2, 1, -5]);
    expect(t.s.result!.winners).toEqual([0]);
    expect(t.s.players[2].fellAt).not.toBeNull();
  });
  it('護符で魔物を無効にすれば、手札の低い人でも勝てる', () => {
    const t = rigged(2, board, [[8, 9], [10, 6]]);
    // P1 に竜の護符を持たせる：16 −（15−5）= 6 で P0 の 2 を上回る
    t.s.players[1].equip = [charm(2)];
    playToEnd(t);
    expect(t.s.result!.margins).toEqual([2, 6]);
    expect(t.s.result!.winners).toEqual([1]);
  });
  it('同点は山分け、誰も踏破できなければ報酬は出ない', () => {
    const t = rigged(2, board, [[8, 9], [9, 8]]);
    const before = t.s.players.map((p) => p.chips);
    playToEnd(t);
    expect(t.s.result!.winners.length).toBe(2);
    t.s.players.forEach((p, i) => expect(p.chips).toBe(before[i] - 2 + 12));
    const t2 = rigged(2, board, [[5, 5], [6, 5]]);
    playToEnd(t2);
    expect(t2.s.result!.winners).toEqual([]);
  });
});

describe('確率', () => {
  it('伏せ札がなければ見込みは確定する', () => {
    const board = [dCard(0, 3), dCard(2, 5), dCard(3, 2), dCard(2, 4)];
    const r = createRng(1).next;
    expect(estimate({ board, hand: [8, 6], equip: [], hint: null, rivals: [] }, r).clear).toBe(1);
    expect(estimate({ board, hand: [6, 6], equip: [], hint: null, rivals: [] }, r).clear).toBe(0);
  });
  it('武器を足すほど踏破しやすい', () => {
    const board = [dCard(0, 3), dCard(2, 5), null, null, null, null];
    const r = createRng(2).next;
    const a = estimate({ board, hand: [8, 7], equip: [], hint: null, rivals: [] }, r, 800).clear;
    const b = estimate({ board, hand: [8, 7], equip: [3], hint: null, rivals: [] }, r, 800).clear;
    expect(b).toBeGreaterThan(a + 0.1);
  });
});

function simulate(n: number, seed: number): Table {
  const t = Table.create({ ...DEFAULT_TUNING, players: n }, seats(n), seed);
  const r = createRng(seed).next;
  let steps = 0;
  while (t.s.phase !== 'over' && steps++ < 5000) {
    if (t.s.phase === 'shop' || t.s.phase === 'decide') {
      const pend = t.pending();
      const i = pend[Math.floor(r() * pend.length)];
      const d = botDrink(viewFor(t, i), i, r);
      if (d != null) t.drink(i, d);
      expect(t.act(i, botAct(viewFor(t, i), i, r))).toBeNull();
    } else if (t.s.phase === 'end') t.nextHand();
    else t.auto();
    for (const p of t.s.players) expect(p.chips).toBeGreaterThanOrEqual(0);
    if (steps % 97 === 0) t.s = JSON.parse(JSON.stringify(t.s)) as TableState;
  }
  return t;
}

describe('対戦全体', () => {
  it.each([2, 3, 4, 5])('%i人で最後まで進む', (n) => {
    for (let seed = 1; seed <= 3; seed++) {
      const t = simulate(n, seed * 101 + n);
      expect(t.s.phase).toBe('over');
      expect(t.s.winner != null || t.s.draw).toBe(true);
      expect(t.s.handNo).toBeLessThanOrEqual(DEFAULT_TUNING.dungeons);
      // コインは装備・入場料・酒代で減り、報酬でだけ増える
      const total = sum(t.s.players.map((p) => p.chips));
      expect(total).toBe(n * DEFAULT_TUNING.startingChips - t.s.stats.spent - t.s.stats.entry - t.s.stats.drinks + t.s.stats.rewards);
    }
  }, 60000);
});
