import { describe, expect, it } from 'vitest';
import { Match, blindsFor } from '../src/game/match';
import { botAct } from '../src/game/bot';
import { createRng } from '../src/rules/random';
import type { ClientMsg, Seat } from '../src/game/protocol';
import { BALANCE } from '../src/rules/constants';

function setup(seed: number, handCount = 6, useTimeouts = true) {
  const m = Match.create({ code: 'TEST', seed, handCount, useTimeouts });
  m.join(0, 'A');
  m.join(1, 'B');
  return m;
}

function checkInvariants(m: Match) {
  for (const p of m.s.players) {
    expect(p.chips).toBeGreaterThanOrEqual(0);
    expect(p.units.length).toBeLessThanOrEqual(BALANCE.match.maxUnits);
  }
  if (m.s.hand) for (const c of m.s.hand.contrib) expect(c).toBeLessThanOrEqual(BALANCE.match.maxContributionPerHand);
}

/** 両者をボットで最後まで回す。randomize=true なら合法手をランダムに選ぶ */
function playOut(m: Match, seed: number, randomize: boolean) {
  const rng = createRng(seed);
  let now = 0;
  for (let step = 0; step < 5000 && m.s.phase !== 'end'; step++) {
    let acted = false;
    for (const seat of [0, 1] as Seat[]) {
      const kind = m.pending(seat);
      if (!kind) continue;
      const v = m.view(seat, now);
      let msg: ClientMsg | null = randomize && kind === 'bet' ? null : botAct(v, kind, rng.next);
      if (randomize && kind === 'bet') {
        const l = v.hand!.legal!;
        const opts: ClientMsg[] = [{ type: 'bet', action: 'fold' }];
        if (l.check) opts.push({ type: 'bet', action: 'check' });
        if (l.call != null) opts.push({ type: 'bet', action: 'call' });
        for (const a of l.bet) opts.push({ type: 'bet', action: 'bet', amount: a });
        for (const a of l.raise) opts.push({ type: 'bet', action: 'raise', amount: a });
        msg = opts[Math.floor(rng.next() * opts.length)];
      }
      if (randomize && kind !== 'bet' && rng.next() < 0.3) continue; // 放置してタイムアウトに任せる
      const err = m.handle(seat, msg!, now);
      expect(err).toBeNull();
      checkInvariants(m);
      acted = true;
    }
    if (!acted) {
      now = m.nextDeadline() ?? now + 1000;
      m.tick(now);
      checkInvariants(m);
    }
  }
  return m;
}

describe('試合進行', () => {
  it('ブラインド', () => {
    expect(blindsFor(1)).toEqual({ sb: 300, bb: 600 });
    expect(blindsFor(4)).toEqual({ sb: 600, bb: 1200 });
    expect(blindsFor(8)).toEqual({ sb: 600, bb: 1200 });
  });

  it('両者 ready でハンド1が始まり、ボタン側が SB で先に行動', () => {
    const m = setup(1);
    m.handle(0, { type: 'ready' }, 0);
    m.handle(1, { type: 'ready' }, 0);
    expect(m.s.phase).toBe('bet');
    const h = m.s.hand!;
    expect(h.contrib[h.button]).toBe(300);
    expect(h.contrib[h.button === 0 ? 1 : 0]).toBe(600);
    expect(h.toAct).toBe(h.button);
    // ホールカードは自分の分しか見えない
    const v = m.view(0, 0);
    expect(v.hand!.myHole).toEqual(h.holes[0]);
    expect(JSON.stringify(v)).not.toContain('"holes"');
  });

  it('フォールドで即終了・手札は非公開・スクラップなし', () => {
    const m = setup(2);
    m.handle(0, { type: 'ready' }, 0);
    m.handle(1, { type: 'ready' }, 0);
    const b = m.s.hand!.button;
    expect(m.handle(b, { type: 'bet', action: 'fold' }, 0)).toBeNull();
    expect(m.s.phase).toBe('result');
    expect(m.s.outcome!.holes).toBeUndefined();
    m.handle(0, { type: 'ready' }, 0);
    m.handle(1, { type: 'ready' }, 0);
    expect(m.s.phase).toBe('prize');
    expect(m.s.prize!.scrapSeat).toBeNull();
    // チップは両者とも消える（ポットは誰も回収しない）
    expect(m.s.players[b].chips).toBe(20000 - 300);
    expect(m.s.players[b === 0 ? 1 : 0].chips).toBe(20000 - 600);
  });

  it('投入上限：上限を超える額は選べず、上限で相手を降ろせない', () => {
    const m = setup(3);
    m.handle(0, { type: 'ready' }, 0);
    m.handle(1, { type: 'ready' }, 0);
    const b = m.s.hand!.button;
    const nb: Seat = b === 0 ? 1 : 0;
    const l = m.legal(b)!;
    expect(l.raise).toEqual([1200, 1800, 3000]); // currentBet 600 + BB×1/2/4
    m.handle(b, { type: 'bet', action: 'raise', amount: 3000 }, 0);
    m.handle(nb, { type: 'bet', action: 'call' }, 0);
    // フロップ：各3000投入済み、残り2000
    expect(m.s.hand!.street).toBe(1);
    const l2 = m.legal(nb)!;
    expect(l2.bet).toEqual([600, 1200, 2000]); // 2400 は上限超過 → 上限までの 2000 を追加
    m.handle(nb, { type: 'bet', action: 'bet', amount: 2000 }, 0);
    m.handle(b, { type: 'bet', action: 'call' }, 0);
    // 両者上限 → 残りはチェックダウンでショーダウン
    expect(m.s.phase).toBe('result');
    expect(['showdown', 'void']).toContain(m.s.outcome!.reason);
  });

  it('残骸コール：持ち金不足なら全額でショーダウン、勝っても場から1枚', () => {
    const m = setup(4);
    m.handle(0, { type: 'ready' }, 0);
    m.handle(1, { type: 'ready' }, 0);
    const b = m.s.hand!.button;
    const nb: Seat = b === 0 ? 1 : 0;
    m.s.players[nb].chips = 100; // BB 600 は投入済み → 残り 100
    m.handle(b, { type: 'bet', action: 'raise', amount: 1800 }, 0);
    const l = m.legal(nb)!;
    expect(l.shortCall).toBe(true);
    m.handle(nb, { type: 'bet', action: 'call' }, 0);
    expect(m.s.players[nb].chips).toBe(0);
    expect(m.s.phase).toBe('result');
    if (m.s.outcome!.winner === nb) {
      expect(m.s.outcome!.shortCall).toBe(true);
      m.handle(0, { type: 'ready' }, 0);
      m.handle(1, { type: 'ready' }, 0);
      const v = m.view(nb, 0);
      expect(v.prize!.maxFromBoard).toBe(1);
      const used = Object.values(v.prize!.suggestion!).filter((i) => i! < 5);
      expect(used.length).toBeLessThanOrEqual(1);
    }
  });

  it('ボット同士で最後まで（多数シード）', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const m = setup(seed * 7919, [5, 6, 8][seed % 3]);
      playOut(m, seed, false);
      expect(m.s.phase).toBe('end');
      expect(m.s.battle!.log.at(-1)!.kind).toBe('end');
      expect(m.s.history.length).toBe(m.s.handCount);
      for (const p of m.s.players) expect(p.units.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('ランダム手＋放置（タイムアウト既定動作）でも最後まで', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const m = setup(seed * 104729);
      playOut(m, seed + 1000, true);
      expect(m.s.phase).toBe('end');
    }
  });

  it('再戦', () => {
    const m = playOut(setup(99), 5, false);
    m.handle(0, { type: 'rematch' }, 0);
    m.handle(1, { type: 'rematch' }, 0);
    expect(m.s.phase).toBe('bet');
    expect(m.s.handNo).toBe(1);
    expect(m.s.players[0].units).toHaveLength(0);
  });

  it('状態は JSON で保存・復元できる', () => {
    const m = setup(5);
    m.handle(0, { type: 'ready' }, 0);
    m.handle(1, { type: 'ready' }, 0);
    const copy = new Match(JSON.parse(JSON.stringify(m.s)));
    expect(copy.view(0, 0)).toEqual(m.view(0, 0));
  });
});
