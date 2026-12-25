import { describe, expect, it } from 'vitest';
import { Table, type TableState } from '../src/game/table';
import { viewFor } from '../src/game/view';
import { botAct, botDrink, parseHint } from '../src/game/bot';
import { DEFAULT_TUNING, anteFor, clampTuning, handsUntilIncrease } from '../src/rules/params';
import { createRng } from '../src/rules/random';
import { boardTotalDist, bustRate } from '../src/game/odds';
import { hintLikelihood, makeHint } from '../src/rules/hints';
import { dealBoard, dungeonDeck, sum, visibleBoard } from '../src/rules/cards';
import { shuffle } from '../src/rules/random';

const seats = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, cpu: true }));
const totalChips = (t: Table) => sum(t.s.players.map((p) => p.chips)) + t.pot;

/** 卓を作り、場と手札を指定した状態に差し替える */
function rigged(n: number, board: number[], hands: number[][], chips?: number[]) {
  const t = Table.create({ ...DEFAULT_TUNING, players: n }, seats(n), 1);
  t.s.board = board;
  t.s.players.forEach((p, i) => {
    p.hand = hands[i];
    if (chips) {
      const back = p.paid;
      p.chips = chips[i] - back;
    }
  });
  return t;
}

function playToEnd(t: Table) {
  let guard = 0;
  while (t.s.phase !== 'end' && guard++ < 50) {
    if (t.s.phase === 'bet') t.act(t.s.turn, t.legal(t.s.turn)!.check ? { type: 'check' } : { type: 'call' });
    else t.auto();
  }
}

describe('パラメータ', () => {
  it('アンティは5ハンドごとに倍', () => {
    expect([1, 5, 6, 10, 11].map((h) => anteFor(h, DEFAULT_TUNING))).toEqual([2, 2, 4, 4, 8]);
    expect(handsUntilIncrease(1, DEFAULT_TUNING)).toBe(5);
    expect(handsUntilIncrease(5, DEFAULT_TUNING)).toBe(1);
  });
  it('範囲外の値は丸める', () => {
    expect(clampTuning({ players: 9, startingChips: -3 }).players).toBe(5);
    expect(clampTuning({ startingChips: -3 }).startingChips).toBe(50);
  });
});

describe('ヒント', () => {
  it('同じ客は誰が奢っても同じ中身', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 7);
    const lines = t.s.patrons.map((p) => p.hint.line);
    t.drink(t.s.turn, 0);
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
});

describe('残機', () => {
  it('ショーダウンで場に届かないと残機を1つ失い、届いた人と降りた人は失わない', () => {
    // F = 20。P0=19 は落ちる、P1=21 は勝つ、P2 は降りる
    const t = rigged(3, [1, 2, 3, 4, 5, 5], [[6, 13], [10, 11], [6, 7]]);
    let guard = 0;
    while (t.s.phase !== 'end' && guard++ < 50) {
      if (t.s.phase === 'bet') t.act(t.s.turn, t.s.turn === 2 ? { type: 'fold' } : t.legal(t.s.turn)!.check ? { type: 'check' } : { type: 'call' });
      else t.auto();
    }
    expect(t.s.players.map((p) => p.lives)).toEqual([2, 3, 3]);
    expect(t.s.result!.lostLife).toEqual([0]);
    expect(viewFor(t, 1).players[0].lives).toBe(2);
  });
  it('残機がなくなると持ち金ごと脱落する', () => {
    const t = rigged(3, [1, 2, 3, 4, 5, 5], [[6, 13], [10, 11], [6, 7]]);
    t.s.players[0].lives = 1;
    playToEnd(t);
    expect(t.s.players[0].out).toBe(true);
    expect(t.s.players[0].chips).toBe(0);
    expect(t.s.result!.eliminated).toContain(0);
    // P2（13）も落ちたが残機が残っているので続行
    expect(t.s.players[2].out).toBe(false);
    expect(t.s.players[2].lives).toBe(2);
  });
  it('残り全員が同時に残機を失いきったら、ゴールドの多い人が勝ち残る', () => {
    // F = 20。2人とも届かない
    const t = rigged(2, [1, 2, 3, 4, 5, 5], [[6, 7], [6, 8]]);
    t.s.players.forEach((p) => (p.lives = 1));
    t.s.players[1].chips += 30;
    playToEnd(t);
    expect(t.s.players[0].out).toBe(true);
    expect(t.s.players[1].out).toBe(false);
    t.nextHand();
    expect(t.s.phase).toBe('over');
    expect(t.s.winner).toBe(1);
  });
});

describe('判定', () => {
  it('場以上のうち場に最も近い人が勝つ', () => {
    // F = 1+2+3+4+5+5 = 20
    const t = rigged(3, [1, 2, 3, 4, 5, 5], [[6, 13], [10, 11], [6, 7]]);
    playToEnd(t);
    expect(t.s.result!.F).toBe(20);
    expect(t.s.result!.pots[0].winners).toEqual([1]); // 21 が最も近い（19 は落ちる）
    expect(t.s.players[2].fellAt).not.toBeNull();
  });
  it('5枚目で落ちた人と6枚目で落ちた人を区別する', () => {
    // 4枚まで 4、5枚目で 9、6枚目で 14
    const t = rigged(3, [1, 1, 1, 1, 5, 5], [[6, 7], [6, 6], [6, 8]]);
    // P1=12（5枚目 9 は越える、6枚目 14 で落ちる）、P0=13 も6枚目で落ちる、P2=14 は勝つ
    t.s.board = [1, 1, 1, 1, 5, 5];
    t.s.players[1].hand = [6, 6];
    playToEnd(t);
    expect(t.s.players[0].fellAt).toBe(6);
    expect(t.s.players[1].fellAt).toBe(6);
    expect(t.s.players[2].fellAt).toBeNull();
    const t2 = rigged(2, [5, 5, 5, 5, 5, 4], [[6, 7], [12, 13]]);
    playToEnd(t2);
    // 20 → 5枚目で 25 → 13 は 5枚目で落ちる
    expect(t2.s.players[0].fellAt).toBe(5);
  });
  it('同点は山分け、誰も届かなければポットは消える', () => {
    const t = rigged(2, [1, 2, 3, 4, 5, 5], [[10, 10], [9, 11]]);
    playToEnd(t);
    expect(t.s.players[0].chips).toBe(t.s.players[1].chips);
    const t2 = rigged(2, [5, 5, 5, 5, 4, 4], [[6, 7], [6, 8]]);
    const before = totalChips(t2);
    playToEnd(t2);
    expect(t2.s.result!.vanished).toBe(4);
    expect(totalChips(t2)).toBe(before - 4);
  });
  it('全員が降りたら1人勝ち。場は判定しない', () => {
    const t = rigged(3, [5, 5, 5, 5, 5, 5], [[6, 6], [6, 6], [6, 6]]);
    t.act(t.s.turn, { type: 'fold' });
    t.act(t.s.turn, { type: 'fold' });
    expect(t.s.phase).toBe('end');
    expect(t.s.result!.foldWin).not.toBeNull();
    expect(t.s.shown).toBe(0);
    const v = viewFor(t, 0);
    expect(v.players.filter((p, i) => i !== 0 && p.hand).length).toBe(0);
  });
});

describe('ベット', () => {
  it('最小レイズはアンティ、大きいレイズのあとはその幅', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 11);
    const a = t.s.turn;
    expect(t.legal(a)!.raiseMin).toBe(2);
    t.act(a, { type: 'raise', to: 10 });
    const b = t.s.turn;
    expect(t.legal(b)!.raiseMin).toBe(20);
    expect(t.act(b, { type: 'raise', to: 15 })).not.toBeNull();
  });
  it('レイズで他の人の行動済みが外れる', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 12);
    const first = t.s.turn;
    t.act(first, { type: 'check' });
    t.act(t.s.turn, { type: 'raise', to: 6 });
    expect(t.s.turn).not.toBe(first === t.s.turn ? -1 : -2);
    expect(t.s.players[first].acted).toBe(false);
    expect(t.s.street).toBe(0);
  });
  it('3回のベットで 0→3→4 枚が開く', () => {
    const t = Table.create(DEFAULT_TUNING, seats(2), 13);
    const shownAt: number[] = [];
    for (let g = 0; t.s.phase === 'bet' && g < 30; g++) {
      if (!shownAt.includes(t.s.shown)) shownAt.push(t.s.shown);
      t.act(t.s.turn, { type: 'check' });
    }
    expect(shownAt).toEqual([0, 3, 4]);
    expect(t.s.phase).toBe('show');
  });
  it('サイドポット：少ない額でオールインした人は自分の段階までしか取れない', () => {
    const t = rigged(3, [1, 1, 1, 1, 1, 1], [[6, 6], [12, 13], [13, 13]], [20, 100, 100]);
    // P0=12 が最も近い。チップ 20 でオールイン
    for (let g = 0; t.s.phase === 'bet' && g < 30; g++) {
      const i = t.s.turn;
      if (i === 0) t.act(i, { type: 'allin' });
      else t.act(i, t.legal(i)!.call > 0 ? { type: 'call' } : t.s.street === 0 && t.s.players[i].paid < 60 ? { type: 'raise', to: Math.max(t.legal(i)!.raiseMin, 40) } : { type: 'check' });
    }
    playToEnd(t);
    const r = t.s.result!;
    expect(r.pots.length).toBeGreaterThanOrEqual(2);
    expect(r.pots[0].winners).toEqual([0]);
    expect(r.pots[0].amount).toBe(60);
    expect(t.s.players[0].chips).toBe(60);
    expect(r.pots[1].winners).toEqual([1]);
  });
  it('全員オールインならベットを飛ばして最後まで開く', () => {
    const t = rigged(2, [1, 2, 3, 4, 5, 5], [[10, 11], [12, 12]], [30, 30]);
    t.act(t.s.turn, { type: 'allin' });
    t.act(t.s.turn, { type: 'call' });
    expect(t.s.phase).toBe('runout');
    t.auto();
    t.auto();
    t.auto();
    expect(t.s.phase).toBe('show');
  });
  it('酒代は卓から消え、ポットに入らない', () => {
    const t = Table.create(DEFAULT_TUNING, seats(3), 14);
    const i = t.s.turn;
    const pot = t.pot;
    const before = totalChips(t);
    expect(t.drink(i, 2)).toBeNull();
    expect(t.pot).toBe(pot);
    expect(totalChips(t)).toBe(before - 5);
    expect(t.drink(i, 1)).not.toBeNull();
    const v = viewFor(t, i);
    expect(v.myHint!.line).toBe(t.s.patrons[2].hint.line);
    expect(viewFor(t, (i + 1) % 3).myHint).toBeNull();
    expect(viewFor(t, (i + 1) % 3).patrons[2].buyers).toEqual([i]);
  });
});

describe('トラップ', () => {
  it('道にトラップがめくれると道が2枚伸び、伸びた先のトラップでさらに伸びる', () => {
    // 山札の並び：1, 罠, 2, 3, 4, 罠, 5, 5 | 1, 2 → 道 = 1,罠,2,3,4,罠,5,5（4+2+2=8枚）、ボス = 次の数字2枚
    const deck = [1, 0, 2, 3, 4, 0, 5, 5, 1, 2, 3, 4, 2];
    expect(dealBoard(deck)).toEqual([1, 0, 2, 3, 4, 0, 5, 5, 1, 2]);
    // ボスはトラップを飛ばして数字だけ
    expect(dealBoard([1, 2, 3, 4, 0, 5, 1])).toEqual([1, 2, 3, 4, 5, 1]);
  });
  it('見せる場は、置かれた道（めくれた罠の分だけ伸びる）＋ボス2枚', () => {
    const b = [1, 0, 2, 3, 4, 5, 5, 5];
    expect(visibleBoard(b, 0)).toEqual([null, null, null, null, null, null]);
    expect(visibleBoard(b, 3)).toEqual([1, 0, 2, null, null, null, null, null]);
    expect(visibleBoard(b, 8)).toEqual(b);
  });
  it('ショーダウンでは伏せた札を1枚ずつめくり、落ちた枚数を記録する', () => {
    // 道 1,罠,2,3,4,5 ／ ボス 5,5 → F = 25
    const t = rigged(3, [1, 0, 2, 3, 4, 5, 5, 5], [[6, 7], [10, 10], [12, 13]]);
    playToEnd(t);
    expect(t.s.result!.F).toBe(25);
    expect(t.s.players[0].fellAt).toBe(6); // 13：6枚目で 15
    expect(t.s.players[1].fellAt).toBe(8); // 20：最後で 25
    expect(t.s.result!.pots[0].winners).toEqual([2]);
  });
  it('トラップ込みの分布は和が1で、実際の配り方と平均が合う', () => {
    const d = boardTotalDist([null, null, null, null, null, null], null);
    expect(sum(d)).toBeCloseTo(1, 9);
    const mean = d.reduce((a, p, f) => a + p * f, 0);
    const r = createRng(3).next;
    let s = 0;
    const N = 40000;
    for (let i = 0; i < N; i++) s += sum(dealBoard(shuffle(dungeonDeck(), r)));
    expect(Math.abs(mean - s / N)).toBeLessThan(0.1);
  });
});

describe('確率', () => {
  it('ヒントなしの場の分布は和が1、ヒントで絞られる', () => {
    const d = boardTotalDist([null, null, null, null, null, null], null);
    expect(sum(d)).toBeCloseTo(1, 9);
    const d2 = boardTotalDist([1, 1, 1, 1, null, null], { kind: 'band', lo: 8, hi: 10, line: '' });
    expect(d2[12] + d2[13] + d2[14]).toBeCloseTo(1, 9);
    expect(bustRate(13, d2)).toBeGreaterThan(0);
  });
});

function simulate(n: number, seed: number) {
  const t = Table.create({ ...DEFAULT_TUNING, players: n }, seats(n), seed);
  const r = createRng(seed ^ 0x9e3779b9).next;
  const start = totalChips(t) + t.s.stats.drinks;
  let steps = 0;
  while (t.s.phase !== 'over' && steps++ < 20000) {
    const s0 = t.s.seq;
    if (t.s.phase === 'bet') {
      const i = t.s.turn;
      const v = viewFor(t, i);
      const d = botDrink(v, i, r);
      if (d != null) t.drink(i, d);
      const err = t.act(i, botAct(viewFor(t, i), i, r));
      if (err) throw new Error(err);
    } else if (t.s.phase === 'end') t.nextHand();
    else t.auto();
    const total = totalChips(t) + t.s.stats.drinks + t.s.stats.vanished;
    expect(total).toBe(start);
    expect(t.s.seq).not.toBe(s0);
    for (const p of t.s.players) expect(p.chips).toBeGreaterThanOrEqual(0);
    // JSON にしても同じに復元できる
    if (steps % 97 === 0) t.s = JSON.parse(JSON.stringify(t.s)) as TableState;
  }
  return t;
}

describe('対戦全体', () => {
  it.each([2, 3, 4, 5])('%i人で最後まで進み、チップは増えない', (n) => {
    for (let seed = 1; seed <= 6; seed++) {
      const t = simulate(n, seed * 101 + n);
      expect(t.s.phase).toBe('over');
      expect(t.s.winner != null || t.s.draw).toBe(true);
    }
  });
});
