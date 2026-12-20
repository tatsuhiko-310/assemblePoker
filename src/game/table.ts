// テーブル進行：テキサスホールデム準拠のベッティング（2〜5人・サイドポット・脱落）と、
// ショーダウンでの自動組み立て → ATB 戦闘 → ポット配分。状態はプレーンな JSON。
import { type Card, CHASSIS, CHASSIS_DECK, type Chassis, POOL, chassisByCode } from '../rules/cards';
import { type Build, autoBuild } from '../rules/build';
import { type BattleResult, runBattle } from '../rules/battle';
import { createRng, shuffle } from '../rules/random';
import type { Tuning } from '../rules/params';

export interface SeatState {
  name: string;
  cpu: boolean;
  chips: number;
  out: boolean;
  hole: Card[];
  folded: boolean;
  allIn: boolean;
  /** このストリートのベット額 */
  bet: number;
  /** このハンドの累計投入額 */
  committed: number;
  acted: boolean;
  lastAction: string | null;
  /** このハンドで配られた自分の素体（公開情報） */
  chassis: string;
}

export interface Award {
  seat: number;
  amount: number;
  /** 0=メインポット、1以降=サイドポット */
  pot: number;
}

export interface HandResult {
  kind: 'fold' | 'battle';
  awards: Award[];
  builds?: Record<number, Build>;
  battle?: BattleResult;
  participants: number[];
}

export type Phase = 'bet' | 'result' | 'gameEnd';

export interface TableState {
  tuning: Tuning;
  phase: Phase;
  handNo: number;
  rngState: number;
  button: number;
  board: Card[];
  street: number; // 0=プリフロップ 1=フロップ 2=ターン 3=リバー
  seats: SeatState[];
  toAct: number | null;
  currentBet: number;
  minRaise: number;
  sbSeat: number;
  bbSeat: number;
  result: HandResult | null;
  log: { hand: number; text: string }[];
  history: { hand: number; chassis: string[]; winners: number[]; kind: 'fold' | 'battle'; pot: number }[];
}

export interface Legal {
  fold: boolean;
  check: boolean;
  call: number | null;
  /** レイズ後の合計ベット額（to）の最小・最大 */
  raiseMin: number | null;
  raiseMax: number | null;
  allIn: number;
}

export type Action = { type: 'fold' } | { type: 'check' } | { type: 'call' } | { type: 'raise'; to: number } | { type: 'allin' };

export class Table {
  s: TableState;

  constructor(s: TableState) {
    this.s = s;
  }

  static create(names: { name: string; cpu: boolean }[], tuning: Tuning, seed: number): Table {
    const t = new Table({
      tuning,
      phase: 'bet',
      handNo: 0,
      rngState: seed >>> 0,
      button: -1,
      board: [],
      street: 0,
      seats: names.map((n) => ({
        name: n.name,
        cpu: n.cpu,
        chips: tuning.startingChips,
        out: false,
        hole: [],
        folded: false,
        allIn: false,
        bet: 0,
        committed: 0,
        acted: false,
        lastAction: null,
        chassis: CHASSIS[0].code,
      })),
      toAct: null,
      currentBet: 0,
      minRaise: tuning.bb,
      sbSeat: 0,
      bbSeat: 0,
      result: null,
      log: [],
      history: [],
    });
    t.s.button = Math.floor(t.rand() * names.length);
    t.startHand();
    return t;
  }

  rand(): number {
    const r = createRng(this.s.rngState);
    const v = r.next();
    this.s.rngState = r.state;
    return v;
  }

  /** その席の素体 */
  chassisOf(i: number): Chassis {
    return chassisByCode(this.s.seats[i].chassis);
  }

  private say(text: string) {
    this.s.log.push({ hand: this.s.handNo, text });
    if (this.s.log.length > 200) this.s.log.shift();
  }

  /** 次の席（条件を満たすもの） */
  private next(from: number, pred: (i: number) => boolean): number {
    const n = this.s.seats.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + k) % n;
      if (pred(i)) return i;
    }
    return -1;
  }

  inHand = (i: number) => !this.s.seats[i].out && !this.s.seats[i].folded;
  canAct = (i: number) => this.inHand(i) && !this.s.seats[i].allIn;
  alive = (i: number) => !this.s.seats[i].out;

  pot(): number {
    return this.s.seats.reduce((a, p) => a + p.committed, 0);
  }

  // ---------------------------------------------------------------- ハンド開始
  startHand(): void {
    const s = this.s;
    const aliveSeats = s.seats.map((_, i) => i).filter(this.alive);
    if (aliveSeats.length <= 1 || s.handNo >= s.tuning.handCount) {
      s.phase = 'gameEnd';
      s.toAct = null;
      return;
    }
    s.handNo++;
    s.phase = 'bet';
    s.result = null;
    s.street = 0;
    // ディーラーボタンを左隣（次の生存席）へ
    s.button = this.next(s.button, this.alive);
    // 素体：8枚のデッキをシャッフルして、ボタンの左から1人1枚ずつ配る（公開）
    const chDeck = shuffle([...CHASSIS_DECK], () => this.rand());
    {
      let i = s.button;
      for (let c = 0; c < aliveSeats.length; c++) {
        i = this.next(i, this.alive);
        s.seats[i].chassis = chDeck[c % chDeck.length];
      }
    }
    // パーツプールは毎ハンドリセット
    const deck = shuffle([...POOL], () => this.rand());
    for (const p of s.seats) {
      Object.assign(p, { hole: [], folded: false, allIn: false, bet: 0, committed: 0, acted: false, lastAction: null });
    }
    let k = 0;
    for (let r = 0; r < 2; r++) {
      let i = s.button;
      for (let c = 0; c < aliveSeats.length; c++) {
        i = this.next(i, this.alive);
        s.seats[i].hole.push(deck[k++]);
      }
    }
    s.board = deck.slice(k, k + 5);
    // ブラインド（ヘッズアップはボタンが SB）
    if (aliveSeats.length === 2) {
      s.sbSeat = s.button;
      s.bbSeat = this.next(s.button, this.alive);
    } else {
      s.sbSeat = this.next(s.button, this.alive);
      s.bbSeat = this.next(s.sbSeat, this.alive);
    }
    this.say(`ハンド${s.handNo}：素体を配布（${aliveSeats.map((i) => `${s.seats[i].name} ${s.seats[i].chassis}`).join('・')}）`);
    this.pay(s.sbSeat, s.tuning.sb);
    this.pay(s.bbSeat, s.tuning.bb);
    s.seats[s.sbSeat].lastAction = `SB ${s.seats[s.sbSeat].bet}`;
    s.seats[s.bbSeat].lastAction = `BB ${s.seats[s.bbSeat].bet}`;
    s.currentBet = s.tuning.bb;
    s.minRaise = s.tuning.bb;
    this.settle(s.bbSeat);
  }

  private pay(i: number, amount: number): number {
    const p = this.s.seats[i];
    const x = Math.min(amount, p.chips);
    p.chips -= x;
    p.bet += x;
    p.committed += x;
    if (p.chips === 0) p.allIn = true;
    return x;
  }

  // ---------------------------------------------------------------- アクション
  legal(i: number): Legal | null {
    const s = this.s;
    if (s.phase !== 'bet' || s.toAct !== i) return null;
    const p = s.seats[i];
    const toCall = s.currentBet - p.bet;
    const maxTo = p.bet + p.chips;
    const minTo = s.currentBet + s.minRaise;
    const othersCanAct = s.seats.some((q, j) => j !== i && this.canAct(j));
    return {
      fold: true,
      check: toCall <= 0,
      call: toCall > 0 ? Math.min(toCall, p.chips) : null,
      raiseMin: othersCanAct && maxTo > minTo ? minTo : null,
      raiseMax: othersCanAct && maxTo > minTo ? maxTo : null,
      allIn: p.chips,
    };
  }

  act(i: number, a: Action): string | null {
    const l = this.legal(i);
    if (!l) return 'あなたの番ではありません';
    const s = this.s;
    const p = s.seats[i];
    switch (a.type) {
      case 'fold':
        p.folded = true;
        p.lastAction = 'フォールド';
        break;
      case 'check':
        if (!l.check) return 'チェックできません';
        p.lastAction = 'チェック';
        break;
      case 'call': {
        if (l.call == null) return 'コールできません';
        const x = this.pay(i, l.call);
        p.lastAction = p.allIn ? `オールイン ${p.bet}` : `コール ${x}`;
        break;
      }
      case 'raise':
      case 'allin': {
        const to = a.type === 'allin' ? p.bet + p.chips : a.to;
        if (a.type === 'raise' && (l.raiseMin == null || to < l.raiseMin || to > l.raiseMax!)) return 'その額にはレイズできません';
        if (to <= s.currentBet) {
          // 足りないオールイン＝コール扱い
          this.pay(i, to - p.bet);
          p.lastAction = `オールイン ${p.bet}`;
          break;
        }
        const inc = to - s.currentBet;
        this.pay(i, to - p.bet);
        if (inc >= s.minRaise) s.minRaise = inc;
        s.currentBet = to;
        // 他のプレイヤーは再び応じる必要がある
        s.seats.forEach((q, j) => {
          if (j !== i && this.canAct(j)) q.acted = false;
        });
        p.lastAction = p.allIn ? `オールイン ${p.bet}` : `レイズ ${to}`;
        break;
      }
    }
    p.acted = true;
    this.say(`${p.name}：${p.lastAction}`);
    this.settle(i);
    return null;
  }

  /** ラウンド終了の判定・次の手番・ストリート進行。last は直前に動いた席 */
  private settle(last: number): void {
    const s = this.s;
    const live = s.seats.map((_, i) => i).filter(this.inHand);
    if (live.length === 1) {
      this.finishByFold(live[0]);
      return;
    }
    for (;;) {
      const actors = s.seats.map((_, i) => i).filter(this.canAct);
      const pending = actors.filter((i) => !s.seats[i].acted || s.seats[i].bet < s.currentBet);
      // 動ける人が1人だけで、すでに額が揃っているならベットする相手がいない
      const nobodyToBetAgainst = actors.length === 1 && s.seats[actors[0]].bet >= s.currentBet;
      if (pending.length && !nobodyToBetAgainst) {
        s.toAct = this.next(last, (j) => pending.includes(j));
        return;
      }
      // ストリート終了
      for (const p of s.seats) {
        p.bet = 0;
        p.acted = false;
      }
      s.currentBet = 0;
      s.minRaise = s.tuning.bb;
      if (s.street >= 3) {
        this.showdown();
        return;
      }
      s.street++;
      this.say(['', 'フロップ', 'ターン', 'リバー'][s.street]);
      last = s.button;
      s.toAct = null;
    }
  }

  private finishByFold(winner: number): void {
    const s = this.s;
    const amount = this.pot();
    s.seats[winner].chips += amount;
    s.result = { kind: 'fold', awards: [{ seat: winner, amount, pot: 0 }], participants: [winner] };
    s.history.push({ hand: s.handNo, chassis: s.seats.map((p) => p.chassis), winners: [winner], kind: 'fold', pot: amount });
    this.say(`${s.seats[winner].name} がポット ${amount} を獲得（戦闘なし）`);
    this.endHand();
  }

  private showdown(): void {
    const s = this.s;
    const parts = s.seats.map((_, i) => i).filter(this.inHand);
    const builds: Record<number, Build> = {};
    for (const i of parts) builds[i] = autoBuild([...s.seats[i].hole, ...s.board], this.chassisOf(i), s.tuning);
    const battle = runBattle(
      parts.map((i) => ({ id: i, stats: builds[i].stats })),
      s.tuning,
      () => this.rand(),
    );
    const awards = this.distribute(battle.ranking);
    for (const a of awards) s.seats[a.seat].chips += a.amount;
    s.result = { kind: 'battle', awards, builds, battle, participants: parts };
    s.history.push({ hand: s.handNo, chassis: s.seats.map((p) => p.chassis), winners: [...new Set(awards.map((a) => a.seat))], kind: 'battle', pot: this.pot() });
    this.say(`戦闘：${s.seats[battle.winner].name} の機体が最後まで残った`);
    this.endHand();
  }

  /** サイドポット：投入額の段階ごとに、資格のある中で最上位の機体の持ち主へ */
  distribute(ranking: number[]): Award[] {
    const s = this.s;
    const levels = [...new Set(s.seats.map((p) => p.committed).filter((c) => c > 0))].sort((a, b) => a - b);
    const awards: Award[] = [];
    let prev = 0;
    levels.forEach((lv, k) => {
      const amount = s.seats.reduce((a, p) => a + Math.max(0, Math.min(p.committed, lv) - prev), 0);
      const eligible = s.seats.map((p, i) => i).filter((i) => this.inHand(i) && s.seats[i].committed >= lv);
      const winner = ranking.find((i) => eligible.includes(i)) ?? ranking[0];
      if (amount > 0) {
        const last = awards.find((a) => a.seat === winner && a.pot === k - 1);
        // 同じ人が続けて取る段階はまとめる
        if (last) last.amount += amount;
        else awards.push({ seat: winner, amount, pot: awards.length });
      }
      prev = lv;
    });
    return awards;
  }

  private endHand(): void {
    const s = this.s;
    s.phase = 'result';
    s.toAct = null;
    for (const p of s.seats) {
      if (!p.out && p.chips <= 0) {
        p.out = true;
        this.say(`${p.name} が脱落`);
      }
    }
  }

  /** 結果確認後に次のハンドへ（または終了） */
  nextHand(): void {
    if (this.s.phase !== 'result') return;
    this.startHand();
  }

  standings(): number[] {
    return this.s.seats
      .map((_, i) => i)
      .sort((a, b) => this.s.seats[b].chips - this.s.seats[a].chips);
  }
}
