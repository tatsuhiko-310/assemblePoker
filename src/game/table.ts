// 卓の進行エンジン。状態はすべて JSON にできる値で持ち、サーバー（Durable Object）とソロで共用する。
// 時間の経過（ショーダウンの間、持ち時間切れ）はホスト側が auto() / timeout() を呼んで進める。
import { BOSS_SIZE, HAND_SIZE, SHOWN_BY_STREET, TRAP_EXTRA, adventurerDeck, dealBoard, dungeonDeck, isTrap, sum } from '../rules/cards';
import { HINT_KINDS, PATRON_NAMES, makeHint, type Hint } from '../rules/hints';
import { anteFor, handsUntilIncrease, type Tuning } from '../rules/params';
import { createRng, shuffle } from '../rules/random';

const cardName = (c: number) => (isTrap(c) ? '罠' : String(c));

export type Action = { type: 'fold' } | { type: 'check' } | { type: 'call' } | { type: 'raise'; to: number } | { type: 'allin' };

/**
 * bet：ベットラウンド中 / runout：全員オールインで場を自動でめくる途中 /
 * show：ショーダウン（showStep 0=手札公開、以降は伏せた札を1枚ずつ。最後の1枚で決着） / end：ハンド結果表示中 / over：対戦終了
 */
export type Phase = 'bet' | 'runout' | 'show' | 'end' | 'over';

export interface PlayerState {
  name: string;
  cpu: boolean;
  chips: number;
  hand: number[];
  /** このラウンドに出した額 */
  bet: number;
  /** このハンドに出した総額（アンティ込み）。サイドポットの基準 */
  paid: number;
  folded: boolean;
  allIn: boolean;
  out: boolean;
  acted: boolean;
  /** 酒を奢った客の番号 */
  drank: number | null;
  /** ショーダウンで場に届かなくなったタイミング（場の何枚目をめくったときか） */
  fellAt: number | null;
  /** 残機。ショーダウンで場に届かないたびに1つ減り、0で脱落 */
  lives: number;
}

export interface PatronState {
  name: string;
  hint: Hint;
}

export interface PotResult {
  amount: number;
  eligible: number[];
  winners: number[];
  vanished: boolean;
}

export interface HandResult {
  /** 全員が降りて1人だけ残った場合の勝者（場の判定なし・残りの札は伏せたまま） */
  foldWin: number | null;
  /** 場の合計（foldWin のときは null） */
  F: number | null;
  pots: PotResult[];
  /** このハンドでの各自の収支（酒代込み） */
  delta: number[];
  vanished: number;
  /** 降りずに残った人の H−F（foldWin のときは空） */
  diff: (number | null)[];
  eliminated: number[];
  /** このハンドで残機を失った人 */
  lostLife: number[];
}

export interface LogEntry {
  t: string;
  k?: 'hl' | 'bad' | 'good';
}

export interface TableState {
  v: 1;
  tuning: Tuning;
  rng: number;
  players: PlayerState[];
  handNo: number;
  button: number;
  ante: number;
  board: number[];
  shown: number;
  street: number;
  currentBet: number;
  /** 最小レイズ幅（アンティ、またはそれより大きいレイズがあればその幅） */
  minRaise: number;
  turn: number;
  phase: Phase;
  showStep: number;
  patrons: PatronState[];
  result: HandResult | null;
  /** ハンド開始時のチップ（収支計算用） */
  startChips: number[];
  log: LogEntry[];
  stats: { vanished: number; drinks: number };
  winner: number | null;
  draw: boolean;
  /** 状態が変わるたびに増える。ホストのタイマー管理に使う */
  seq: number;
}

export interface Legal {
  fold: boolean;
  check: boolean;
  call: number;
  raiseMin: number;
  raiseMax: number;
  canRaise: boolean;
}

const LOG_MAX = 80;

export class Table {
  constructor(public s: TableState) {}

  static create(tuning: Tuning, seats: { name: string; cpu: boolean }[], seed: number): Table {
    const s: TableState = {
      v: 1,
      tuning,
      rng: seed >>> 0,
      players: seats.map((x) => ({
        name: x.name,
        cpu: x.cpu,
        chips: tuning.startingChips,
        hand: [],
        bet: 0,
        paid: 0,
        folded: false,
        allIn: false,
        out: false,
        acted: false,
        drank: null,
        fellAt: null,
        lives: tuning.lives,
      })),
      handNo: 0,
      button: -1,
      ante: 0,
      board: [],
      shown: 0,
      street: 0,
      currentBet: 0,
      minRaise: 0,
      turn: -1,
      phase: 'end',
      showStep: 0,
      patrons: [],
      result: null,
      startChips: [],
      log: [],
      stats: { vanished: 0, drinks: 0 },
      winner: null,
      draw: false,
      seq: 0,
    };
    const t = new Table(s);
    t.log(`対戦開始。ゴールドが尽きるか、残機（${tuning.lives}）を失いきった人から抜けていく。`, 'hl');
    t.startHand();
    return t;
  }

  // ---------- 参照 ----------
  get n() {
    return this.s.players.length;
  }
  get pot() {
    return sum(this.s.players.map((p) => p.paid));
  }
  get drinkPrice() {
    // 酒代は固定（アンティが上がっても変わらない）。古い部屋の状態では既定値
    return this.s.tuning.drinkPrice ?? 5;
  }
  get handsToIncrease() {
    return handsUntilIncrease(this.s.handNo, this.s.tuning);
  }
  get nextAnte() {
    return anteFor(this.s.handNo + this.handsToIncrease, this.s.tuning);
  }
  boardSum(count = this.s.shown) {
    return sum(this.s.board.slice(0, count));
  }
  inHand(i: number) {
    const p = this.s.players[i];
    return !p.out && !p.folded;
  }
  canAct(i: number) {
    const p = this.s.players[i];
    return !p.out && !p.folded && !p.allIn;
  }
  alive() {
    return this.s.players.map((_, i) => i).filter((i) => !this.s.players[i].out);
  }
  /** from の次から時計回りに pred を満たす席。なければ −1 */
  next(from: number, pred: (i: number) => boolean): number {
    for (let k = 1; k <= this.n; k++) {
      const i = (((from + k) % this.n) + this.n) % this.n;
      if (pred(i)) return i;
    }
    return -1;
  }
  /** ボタンの左から時計回りに並べた席順 */
  orderFromButton(): number[] {
    const out: number[] = [];
    for (let k = 1; k <= this.n; k++) out.push((this.s.button + k) % this.n);
    return out;
  }

  private log(t: string, k?: LogEntry['k']) {
    this.s.log.push(k ? { t, k } : { t });
    if (this.s.log.length > LOG_MAX) this.s.log.splice(0, this.s.log.length - LOG_MAX);
  }
  private rand() {
    const r = createRng(this.s.rng);
    const v = r.next();
    this.s.rng = r.state;
    return v;
  }
  private touch() {
    this.s.seq++;
  }

  // ---------- ハンドの開始 ----------
  startHand() {
    const s = this.s;
    s.handNo++;
    s.ante = anteFor(s.handNo, s.tuning);
    s.button = this.next(s.button, (i) => !s.players[i].out);
    // 両山札とも毎ハンド全回収してシャッフル
    const rng = createRng(s.rng);
    const dungeon = shuffle(dungeonDeck(), rng.next);
    const adventurers = shuffle(adventurerDeck(), rng.next);
    // 場（道＋トラップで伸びる分＋ボス2枚）はハンド開始時に確定
    s.board = dealBoard(dungeon);
    const bossAt = s.board.length - BOSS_SIZE;
    const kinds = shuffle([...HINT_KINDS], rng.next);
    // ヒントはボス2枚についてだけ
    s.patrons = PATRON_NAMES.map((name, i) => ({ name, hint: makeHint(kinds[i], s.board[bossAt], s.board[bossAt + 1], rng.next) }));
    s.rng = rng.state;
    s.shown = 0;
    s.street = 0;
    s.showStep = 0;
    s.result = null;
    s.startChips = s.players.map((p) => p.chips);
    let deal = 0;
    for (const p of s.players) {
      Object.assign(p, { hand: [], bet: 0, paid: 0, folded: false, allIn: false, acted: false, drank: null, fellAt: null });
      if (p.out) continue;
      p.hand = adventurers.slice(deal, deal + HAND_SIZE);
      deal += HAND_SIZE;
      const a = Math.min(s.ante, p.chips);
      p.chips -= a;
      p.paid += a;
      if (p.chips === 0) p.allIn = true;
    }
    this.log(`ハンド ${s.handNo}：アンティ ${s.ante} を全員から集めた。`, 'hl');
    this.beginStreet();
  }

  private beginStreet() {
    const s = this.s;
    for (const p of s.players) {
      p.bet = 0;
      p.acted = false;
    }
    s.currentBet = 0;
    s.minRaise = s.ante;
    const actors = s.players.map((_, i) => i).filter((i) => this.canAct(i));
    if (actors.length <= 1) {
      // 全員（あるいは1人を除いて全員）がオールイン：ベットを飛ばして場をめくる
      s.phase = 'runout';
      s.turn = -1;
    } else {
      s.phase = 'bet';
      s.turn = this.next(s.button, (i) => this.canAct(i));
    }
    this.touch();
  }

  // ---------- ベット ----------
  legal(i: number): Legal | null {
    const s = this.s;
    if (s.phase !== 'bet' || s.turn !== i) return null;
    const p = s.players[i];
    const call = Math.min(s.currentBet - p.bet, p.chips);
    const raiseMax = p.bet + p.chips;
    const raiseMin = Math.min(s.currentBet + s.minRaise, raiseMax);
    return { fold: true, check: call === 0, call, raiseMin, raiseMax, canRaise: p.chips > call };
  }

  act(i: number, a: Action): string | null {
    const s = this.s;
    const L = this.legal(i);
    if (!L) return 'あなたの番ではありません';
    const p = s.players[i];
    const put = (amount: number) => {
      p.chips -= amount;
      p.bet += amount;
      p.paid += amount;
      if (p.chips === 0) p.allIn = true;
    };
    switch (a.type) {
      case 'fold':
        p.folded = true;
        this.log(`${p.name}：降りた`);
        break;
      case 'check':
        if (!L.check) return 'チェックできません';
        this.log(`${p.name}：チェック`);
        break;
      case 'call':
        if (L.call === 0) {
          this.log(`${p.name}：チェック`);
          break;
        }
        put(L.call);
        this.log(`${p.name}：${p.allIn ? 'オールイン' : 'コール'} ${L.call}`);
        break;
      case 'raise':
      case 'allin': {
        if (!L.canRaise) return 'レイズできません';
        const to = a.type === 'allin' ? L.raiseMax : Math.floor(a.to);
        if (!(to >= L.raiseMin && to <= L.raiseMax)) return `レイズは ${L.raiseMin}〜${L.raiseMax} の範囲です`;
        const inc = to - s.currentBet;
        put(to - p.bet);
        if (inc > 0) {
          if (inc >= s.minRaise) s.minRaise = inc;
          s.currentBet = to;
          // レイズが入ったら、行動できる他の人はもう一度行動する
          for (let j = 0; j < this.n; j++) if (j !== i && this.canAct(j)) s.players[j].acted = false;
        }
        this.log(`${p.name}：${p.allIn ? 'オールイン' : s.currentBet === to && inc > 0 ? 'レイズ' : 'コール'} ${to}`, 'hl');
        break;
      }
    }
    p.acted = true;
    this.afterAction(i);
    return null;
  }

  /** 持ち時間切れ：チェックできればチェック、できなければ降りる */
  timeout(): boolean {
    const i = this.s.turn;
    const L = this.legal(i);
    if (!L) return false;
    this.log(`${this.s.players[i].name}：時間切れ`, 'bad');
    this.act(i, L.check ? { type: 'check' } : { type: 'fold' });
    return true;
  }

  private afterAction(i: number) {
    const s = this.s;
    const live = s.players.map((_, j) => j).filter((j) => this.inHand(j));
    if (live.length === 1) {
      this.foldWin(live[0]);
      return;
    }
    const pending = (j: number) => this.canAct(j) && (!s.players[j].acted || s.players[j].bet < s.currentBet);
    const nx = this.next(i, pending);
    if (nx < 0) this.endStreet();
    else {
      s.turn = nx;
      this.touch();
    }
  }

  private endStreet() {
    const s = this.s;
    if (s.street >= 2) {
      this.startShowdown();
      return;
    }
    s.street++;
    const before = s.shown;
    s.shown = SHOWN_BY_STREET[s.street];
    const cards = s.board.slice(before, s.shown);
    this.log(`場に ${cards.map(cardName).join('・')} が開いた。場の合計 ${this.boardSum()}。`);
    const traps = cards.filter(isTrap).length;
    if (traps) this.log(`罠だ！ダンジョンが ${traps * TRAP_EXTRA} 枚伸びた。`, 'bad');
    this.beginStreet();
  }

  // ---------- 酒場 ----------
  drink(i: number, patron: number): string | null {
    const s = this.s;
    const p = s.players[i];
    if (s.phase !== 'bet') return '今は酒を頼めません';
    if (p.out || p.folded || p.allIn) return '今は酒を頼めません';
    if (p.drank !== null) return '酒はハンド中に一杯までです';
    if (!(patron >= 0 && patron < s.patrons.length)) return 'その客はいません';
    const price = this.drinkPrice;
    if (p.chips <= price) return 'ゴールドが足りません';
    p.chips -= price; // ポットには入らず卓から消える
    p.drank = patron;
    s.stats.drinks += price;
    this.log(`${p.name}が${s.patrons[patron].name}に一杯奢った（−${price}）`);
    this.touch();
    return null;
  }

  // ---------- 時間経過で進む場面 ----------
  /** runout / show の次の段階へ。進めたら true */
  auto(): boolean {
    const s = this.s;
    if (s.phase === 'runout') {
      this.endStreet();
      return true;
    }
    if (s.phase === 'show') {
      // 最後の1枚の手前までは、1枚ずつめくって落ちた人を記録する
      if (s.shown < s.board.length - 1) {
        s.showStep++;
        s.shown++;
        const c = s.board[s.shown - 1];
        const F = this.boardSum();
        if (isTrap(c)) this.log(`${s.shown}枚目は罠！ダンジョンが ${TRAP_EXTRA} 枚伸びた。場の合計 ${F}。`, 'bad');
        else this.log(`${s.shown}枚目は ${c}${s.shown > s.board.length - BOSS_SIZE ? '（ボス）' : ''}。場の合計 ${F}。`, 'hl');
        for (let i = 0; i < this.n; i++) {
          const p = s.players[i];
          if (this.inHand(i) && p.fellAt === null && sum(p.hand) < F) {
            p.fellAt = s.shown;
            this.log(`　${p.name}は${s.shown}枚目で場に届かなくなった。`, 'bad');
          }
        }
        this.touch();
        return true;
      }
      this.resolveShowdown();
      return true;
    }
    return false;
  }

  /** ハンド結果から次のハンドへ。対戦が終わっていれば over にする */
  nextHand(): boolean {
    const s = this.s;
    if (s.phase !== 'end') return false;
    const alive = this.alive();
    if (alive.length <= 1) {
      s.phase = 'over';
      s.turn = -1;
      if (alive.length === 1) {
        s.winner = alive[0];
        this.log(`${s.players[alive[0]].name}の勝ち。`, 'good');
      } else {
        s.draw = true;
        this.log('全員のゴールドが同時に尽きた。引き分け。', 'bad');
      }
      this.touch();
      return true;
    }
    this.startHand();
    return true;
  }

  // ---------- 決着 ----------
  private foldWin(w: number) {
    const s = this.s;
    const pot = this.pot;
    s.players[w].chips += pot;
    this.log(`${s.players[w].name}が ${pot} を獲得。残りの札はめくらない。`, 'good');
    this.finish({ foldWin: w, F: null, pots: [{ amount: pot, eligible: [w], winners: [w], vanished: false }], vanished: 0, diff: [], lostLife: [] });
  }

  private startShowdown() {
    const s = this.s;
    this.returnUncalled();
    s.phase = 'show';
    s.showStep = 0;
    s.turn = -1;
    s.shown = 4;
    this.log('ショーダウン：手札を公開。', 'hl');
    for (let i = 0; i < this.n; i++) {
      const p = s.players[i];
      if (this.inHand(i)) this.log(`　${p.name}：${p.hand.join(' + ')} = ${sum(p.hand)}`);
    }
    this.touch();
  }

  /** 誰にもコールされなかった上乗せ分は本人に戻す */
  private returnUncalled() {
    const s = this.s;
    const paid = s.players.map((p) => p.paid);
    const top = Math.max(...paid);
    const tops = paid.map((v, i) => (v === top ? i : -1)).filter((i) => i >= 0);
    if (tops.length !== 1) return;
    const i = tops[0];
    const second = Math.max(0, ...paid.filter((_, j) => j !== i));
    const back = top - second;
    if (back > 0 && this.inHand(i)) {
      s.players[i].paid -= back;
      s.players[i].chips += back;
      this.log(`　${s.players[i].name}にコールされなかった ${back} を戻した。`);
    }
  }

  private resolveShowdown() {
    const s = this.s;
    s.showStep++;
    s.shown = s.board.length;
    const F = this.boardSum();
    this.log(`最後の${s.shown}枚目は ${s.board[s.shown - 1]}（ボス）。場の合計は ${F} に確定。`, 'hl');
    for (let i = 0; i < this.n; i++) {
      const p = s.players[i];
      if (this.inHand(i) && p.fellAt === null && sum(p.hand) < F) {
        p.fellAt = s.shown;
        this.log(`　${p.name}は最後の1枚で落ちた。`, 'bad');
      }
    }
    const pots = this.buildPots();
    const order = this.orderFromButton();
    let vanished = 0;
    for (const pot of pots) {
      const survivors = pot.eligible.filter((i) => sum(s.players[i].hand) >= F);
      if (survivors.length === 0) {
        pot.vanished = true;
        vanished += pot.amount;
        continue;
      }
      // 生き残りのうち H−F が最小の人が勝つ
      const best = Math.min(...survivors.map((i) => sum(s.players[i].hand)));
      const winners = order.filter((i) => survivors.includes(i) && sum(s.players[i].hand) === best);
      const share = Math.floor(pot.amount / winners.length);
      for (const w of winners) s.players[w].chips += share;
      // 端数は最初の勝者へ
      s.players[winners[0]].chips += pot.amount - share * winners.length;
      pot.winners = winners;
      this.log(`　→ ${winners.map((w) => s.players[w].name).join('・')}が ${pot.amount} を獲得（場との差 +${best - F}）`, 'good');
    }
    if (vanished > 0) this.log(`　→ 誰も場に届かず ${vanished} が消えた。`, 'bad');
    s.stats.vanished += vanished;
    const diff = s.players.map((p, i) => (this.inHand(i) ? sum(p.hand) - F : null));
    // 場に届かなかった人は残機を1つ失う（降りた人は失わない）
    const lostLife: number[] = [];
    for (let i = 0; i < this.n; i++) {
      const p = s.players[i];
      if (this.inHand(i) && p.fellAt !== null) {
        p.lives = Math.max(0, this.livesOf(i) - 1);
        lostLife.push(i);
        this.log(`　${p.name}は残機を1つ失った（残り ${p.lives}）。`, 'bad');
      }
    }
    this.finish({ foldWin: null, F, pots, vanished, diff, lostLife });
  }

  /** 支払額の段階ごとにポットを分ける。資格＝その段階まで払っていて降りていない人 */
  buildPots(): PotResult[] {
    const s = this.s;
    const paid = s.players.map((p) => p.paid);
    const levels = [...new Set(paid.filter((v) => v > 0))].sort((a, b) => a - b);
    const pots: PotResult[] = [];
    let prev = 0;
    for (const lv of levels) {
      let amount = 0;
      const eligible: number[] = [];
      paid.forEach((v, i) => {
        amount += Math.min(v, lv) - Math.min(v, prev);
        if (v >= lv && this.inHand(i)) eligible.push(i);
      });
      prev = lv;
      if (amount === 0) continue;
      // 資格者のいない段階（降りた人だけが払った分）は直前のポットに足す
      if (eligible.length === 0 && pots.length) pots[pots.length - 1].amount += amount;
      else pots.push({ amount, eligible, winners: [], vanished: false });
    }
    return pots;
  }

  /** 残機（古い保存データには無いので設定値で補う） */
  livesOf(i: number): number {
    return this.s.players[i].lives ?? this.s.tuning.lives ?? 3;
  }

  private finish(r: Omit<HandResult, 'delta' | 'eliminated'>) {
    const s = this.s;
    const eliminated: number[] = [];
    const broke = (i: number) => s.players[i].chips <= 0;
    const dead = (i: number) => this.livesOf(i) <= 0;
    const falling = s.players.map((p, i) => i).filter((i) => !s.players[i].out && (broke(i) || dead(i)));
    const staying = s.players.filter((p, i) => !p.out && !falling.includes(i)).length;
    // 残り全員が同時に力尽きたら、その中でゴールドの多い人が勝ち残る
    let lastStand: number | null = null;
    if (staying === 0 && falling.length > 1) {
      const rich = Math.max(...falling.map((i) => s.players[i].chips));
      if (rich > 0) lastStand = falling.find((i) => s.players[i].chips === rich)!;
    }
    for (const i of falling) {
      const p = s.players[i];
      if (i === lastStand) {
        this.log(`全員が同時に力尽きたが、ゴールドの多い${p.name}が勝ち残った。`, 'hl');
        continue;
      }
      p.out = true;
      eliminated.push(i);
      if (!broke(i)) {
        // 残機を失いきった人の持ち金は消える
        s.stats.vanished += p.chips;
        this.log(`${p.name}は残機を失いきって脱落。持っていた ${p.chips} は消えた。`, 'bad');
        p.chips = 0;
      } else this.log(`${p.name}は脱落。`, 'bad');
    }
    // ポットは配り終えた（または消えた）
    for (const p of s.players) {
      p.paid = 0;
      p.bet = 0;
    }
    s.result = { ...r, delta: s.players.map((p, i) => p.chips - s.startChips[i]), eliminated };
    s.phase = 'end';
    s.turn = -1;
    this.touch();
  }
}
