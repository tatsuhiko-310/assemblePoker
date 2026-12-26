// 卓の進行エンジン「踏破」。状態はすべて JSON にできる値で持ち、サーバー（Durable Object）とソロで共用する。
// 時間の経過（踏破の間、持ち時間切れ）はホスト側が auto() / timeout() を呼んで進める。
//
// 1ダンジョンの流れ：
//   規模（4〜7枚）と報酬が決まり、最後の3枚以外が表で並ぶ → 手札2枚 →
//   1. 手札を見て、挑むか撤退か（全員が同時に決め、そろってから明かす。挑むなら入場料）→ 1枚公開 →
//   2. 挑んだ人だけ装備を買う（全員が同時に、何枚でも。済んだら「準備完了」）→
//   3. 踏破（伏せ札を1枚ずつめくる）→ 4. 結果：
//   手札＋武器 −（護符で無効にした後のダンジョン）が 0 以上の人のうち、いちばん高い人が報酬を取る。
import {
  BOSS_SIZE,
  DUNGEON_SIZES,
  HAND_SIZE,
  HIDDEN_AT_START,
  REWARD,
  adventurerDeck,
  dVal,
  dungeonDeck,
  equipDeck,
  equipLabel,
  equipPrice,
  killedBy,
  margin,
  sum,
  visibleBoard,
} from '../rules/cards';
import { HINT_KINDS, PATRON_NAMES, makeHint, type Hint } from '../rules/hints';
import type { Tuning } from '../rules/params';
import { createRng, shuffle } from '../rules/random';

export type Action = { type: 'buy' } | { type: 'pass' } | { type: 'go' } | { type: 'retreat' };

/**
 * decide：挑むか撤退か（street 0） / shop：挑んだ人の買い物（street 1） /
 * show：踏破（showStep 0＝手札公開、以降は伏せ札を1枚ずつ） / end：結果表示中 / over：対戦終了
 */
export type Phase = 'shop' | 'decide' | 'show' | 'end' | 'over';

export interface PlayerState {
  name: string;
  cpu: boolean;
  chips: number;
  hand: number[];
  /** このダンジョンで買った装備 */
  equip: number[];
  /** このダンジョンで使ったコイン（装備＋入場料） */
  spent: number;
  /** 撤退した */
  folded: boolean;
  /** 挑んだ（入場料を払った）。全員が決めてから立つ */
  challenged: boolean;
  /** 挑むか撤退かの選択（全員がそろうまでは本人にしか見えない） */
  decision: 'go' | 'retreat' | null;
  out: boolean;
  acted: boolean;
  /** 酒を奢った客の番号 */
  drank: number | null;
  /** 踏破中に届かなくなったタイミング（ダンジョンの何枚目をめくったときか） */
  fellAt: number | null;
}

export interface PatronState {
  name: string;
  hint: Hint;
}

export interface HandResult {
  /** ダンジョンの素の合計 */
  F: number;
  reward: number;
  /** 挑んだ人の踏破の値（手札＋武器 − 無効化後のダンジョン）。挑まなかった人は null */
  margins: (number | null)[];
  /** 各自が護符で無効にした魔物の位置 */
  killed: number[][];
  winners: number[];
  /** このダンジョンでの各自の収支（装備・入場料・酒代・報酬込み） */
  delta: number[];
  eliminated: number[];
}

export interface LogEntry {
  t: string;
  k?: 'hl' | 'bad' | 'good';
}

export interface TableState {
  v: 2;
  tuning: Tuning;
  rng: number;
  players: PlayerState[];
  /** 何ダンジョン目か */
  handNo: number;
  button: number;
  board: number[];
  shown: number;
  reward: number;
  street: number;
  turn: number;
  phase: Phase;
  showStep: number;
  patrons: PatronState[];
  equipDeck: number[];
  result: HandResult | null;
  startChips: number[];
  log: LogEntry[];
  stats: { spent: number; entry: number; drinks: number; rewards: number; unclaimed: number };
  winner: number | null;
  draw: boolean;
  seq: number;
}

export interface Legal {
  phase: 'shop' | 'decide';
  /** 次の装備の値段 */
  price: number;
  canBuy: boolean;
  entry: number;
  canGo: boolean;
}

const LOG_MAX = 80;

export class Table {
  constructor(public s: TableState) {}

  static create(tuning: Tuning, seats: { name: string; cpu: boolean }[], seed: number): Table {
    const s: TableState = {
      v: 2,
      tuning,
      rng: seed >>> 0,
      players: seats.map((x) => ({
        name: x.name,
        cpu: x.cpu,
        chips: tuning.startingChips,
        hand: [],
        equip: [],
        spent: 0,
        folded: false,
        challenged: false,
        decision: null,
        out: false,
        acted: false,
        drank: null,
        fellAt: null,
      })),
      handNo: 0,
      button: -1,
      board: [],
      shown: 0,
      reward: 0,
      street: 0,
      turn: -1,
      phase: 'end',
      showStep: 0,
      patrons: [],
      equipDeck: [],
      result: null,
      startChips: [],
      log: [],
      stats: { spent: 0, entry: 0, drinks: 0, rewards: 0, unclaimed: 0 },
      winner: null,
      draw: false,
      seq: 0,
    };
    const t = new Table(s);
    t.log(`対戦開始。${tuning.dungeons} のダンジョンを巡り、最後にコインがいちばん多い人の勝ち。`, 'hl');
    t.startHand();
    return t;
  }

  // ---------- 参照 ----------
  get n() {
    return this.s.players.length;
  }
  get drinkPrice() {
    return this.s.tuning.drinkPrice;
  }
  get entryFee() {
    return this.s.tuning.entryFee;
  }
  /** 公開済みの魔物の数字の合計 */
  boardSum(count = this.s.shown) {
    return sum(this.s.board.slice(0, count).map(dVal));
  }
  visible() {
    return visibleBoard(this.s.board, this.s.shown);
  }
  inHand(i: number) {
    const p = this.s.players[i];
    return !p.out && !p.folded;
  }
  alive() {
    return this.s.players.map((_, i) => i).filter((i) => !this.s.players[i].out);
  }
  next(from: number, pred: (i: number) => boolean): number {
    for (let k = 1; k <= this.n; k++) {
      const i = (((from + k) % this.n) + this.n) % this.n;
      if (pred(i)) return i;
    }
    return -1;
  }
  orderFromButton(): number[] {
    const out: number[] = [];
    for (let k = 1; k <= this.n; k++) out.push((this.s.button + k) % this.n);
    return out;
  }

  private log(t: string, k?: LogEntry['k']) {
    this.s.log.push(k ? { t, k } : { t });
    if (this.s.log.length > LOG_MAX) this.s.log.splice(0, this.s.log.length - LOG_MAX);
  }
  private touch() {
    this.s.seq++;
  }

  // ---------- ダンジョンの開始 ----------
  startHand() {
    const s = this.s;
    s.handNo++;
    s.button = this.next(s.button, (i) => !s.players[i].out);
    const rng = createRng(s.rng);
    const size = DUNGEON_SIZES[Math.floor(rng.next() * DUNGEON_SIZES.length)];
    s.board = shuffle(dungeonDeck(), rng.next).slice(0, size);
    s.reward = REWARD[size];
    const adventurers = shuffle(adventurerDeck(), rng.next);
    s.equipDeck = shuffle(equipDeck(), rng.next);
    const kinds = shuffle([...HINT_KINDS], rng.next);
    // ヒントは最後まで伏せるボス2枚の数字についてだけ
    const b1 = dVal(s.board[size - 2]);
    const b2 = dVal(s.board[size - 1]);
    s.patrons = PATRON_NAMES.map((name, i) => ({ name, hint: makeHint(kinds[i], b1, b2, rng.next) }));
    s.rng = rng.state;
    s.shown = size - HIDDEN_AT_START;
    s.street = 0;
    s.showStep = 0;
    s.result = null;
    s.startChips = s.players.map((p) => p.chips);
    let deal = 0;
    for (const p of s.players) {
      Object.assign(p, { hand: [], equip: [], spent: 0, folded: false, challenged: false, decision: null, acted: false, drank: null, fellAt: null });
      if (p.out) continue;
      p.hand = adventurers.slice(deal, deal + HAND_SIZE);
      deal += HAND_SIZE;
    }
    this.log(`ダンジョン ${s.handNo}/${s.tuning.dungeons}：${size}体の魔物、報酬 ${s.reward}。`, 'hl');
    this.beginStreet('decide');
  }

  private beginStreet(phase: 'shop' | 'decide') {
    const s = this.s;
    for (const p of s.players) p.acted = false;
    s.phase = phase;
    // 手番はない：全員が同時に動く
    s.turn = -1;
    this.touch();
  }

  // ---------- 行動（全員が同時に） ----------
  /** まだ行動を済ませていない人 */
  pending(): number[] {
    return this.s.players.map((_, i) => i).filter((i) => this.inHand(i) && !this.s.players[i].acted);
  }

  legal(i: number): Legal | null {
    const s = this.s;
    if (s.phase !== 'shop' && s.phase !== 'decide') return null;
    const p = s.players[i];
    if (!p || !this.inHand(i) || p.acted) return null;
    const price = equipPrice(p.equip.length);
    return {
      phase: s.phase,
      price,
      canBuy: s.phase === 'shop' && p.chips >= price && s.equipDeck.length > 0,
      entry: this.entryFee,
      canGo: s.phase === 'decide' && p.chips >= this.entryFee,
    };
  }

  act(i: number, a: Action): string | null {
    const s = this.s;
    const L = this.legal(i);
    if (!L) return '今は動けません';
    const p = s.players[i];
    switch (a.type) {
      case 'buy': {
        if (L.phase !== 'shop') return '今は買えません';
        if (!L.canBuy) return s.equipDeck.length ? 'コインが足りません' : '装備が売り切れました';
        p.chips -= L.price;
        p.spent += L.price;
        s.stats.spent += L.price;
        p.equip.push(s.equipDeck.pop()!);
        this.log(`${p.name}：装備を買った（${p.equip.length}枚目、−${L.price}）`);
        // 買ったあとも準備完了までは続けて買える
        this.touch();
        return null;
      }
      case 'pass':
        if (L.phase !== 'shop') return '今は買い物の番ではありません';
        this.log(`${p.name}：${p.equip.length ? `装備 ${p.equip.length} 枚で準備を終えた` : '何も買わなかった'}`);
        break;
      case 'go':
        if (L.phase !== 'decide') return 'まだ挑めません';
        if (!L.canGo) return '入場料が足りません';
        // 選んだ中身は全員がそろうまで伏せておく
        p.decision = 'go';
        this.log(`${p.name}：心を決めた`);
        break;
      case 'retreat':
        if (L.phase !== 'decide') return 'まだ撤退は選べません';
        p.decision = 'retreat';
        this.log(`${p.name}：心を決めた`);
        break;
    }
    p.acted = true;
    this.afterAction();
    return null;
  }

  /** 持ち時間切れ：まだの人は、買い物なら終える、挑むかどうかなら撤退 */
  timeout(): boolean {
    const late = this.pending();
    if (!late.length) return false;
    const phase = this.s.phase;
    for (const i of late) {
      if (this.s.phase !== phase) break;
      this.log(`${this.s.players[i].name}：時間切れ`, 'bad');
      this.act(i, phase === 'shop' ? { type: 'pass' } : { type: 'retreat' });
    }
    return true;
  }

  private afterAction() {
    const s = this.s;
    if (this.pending().length) {
      this.touch();
      return;
    }
    if (s.phase === 'decide') {
      this.revealDecisions();
      // 挑む人がいれば1体姿を見せてから、挑んだ人だけが装備を買う
      if (s.players.some((p, i) => this.inHand(i) && p.challenged)) {
        s.street = 1;
        s.shown++;
        this.log(`${s.shown}体目の魔物が姿を見せた：${dVal(s.board[s.shown - 1])}。`);
        this.beginStreet('shop');
        return;
      }
    }
    s.street = 2;
    this.startShowdown();
  }

  /** 全員が決めたら、挑む人と撤退する人を一度に明かす */
  private revealDecisions() {
    const s = this.s;
    for (const i of this.orderFromButton()) {
      const p = s.players[i];
      if (!this.inHand(i)) continue;
      if (p.decision === 'go' && p.chips >= this.entryFee) {
        p.chips -= this.entryFee;
        p.spent += this.entryFee;
        s.stats.entry += this.entryFee;
        p.challenged = true;
        this.log(`${p.name}：挑む${this.entryFee ? `（入場料 −${this.entryFee}）` : ''}`, 'hl');
      } else {
        p.folded = true;
        this.log(`${p.name}：撤退した`);
      }
    }
  }

  // ---------- 酒場 ----------
  drink(i: number, patron: number): string | null {
    const s = this.s;
    const p = s.players[i];
    if (s.phase !== 'shop' && s.phase !== 'decide') return '今は酒を頼めません';
    if (p.out || p.folded) return '今は酒を頼めません';
    if (p.drank !== null) return '酒はダンジョンごとに一杯までです';
    if (!(patron >= 0 && patron < s.patrons.length)) return 'その客はいません';
    const price = this.drinkPrice;
    if (p.chips < price) return 'コインが足りません';
    p.chips -= price;
    p.drank = patron;
    s.stats.drinks += price;
    this.log(`${p.name}が${s.patrons[patron].name}に一杯奢った（−${price}）`);
    this.touch();
    return null;
  }

  // ---------- 踏破 ----------
  private startShowdown() {
    const s = this.s;
    s.phase = 'show';
    s.showStep = 0;
    s.turn = -1;
    const goers = s.players.filter((p, i) => this.inHand(i) && p.challenged);
    if (goers.length === 0) this.log('誰も挑まなかった。魔物たちの正体だけ確かめる。', 'hl');
    else {
      this.log('踏破：手札と装備を公開。', 'hl');
      for (const p of goers) this.log(`　${p.name}：${p.hand.join(' + ')}${p.equip.length ? ` ／ ${p.equip.map(equipLabel).join('・')}` : ''}`);
    }
    this.checkFallen();
    this.touch();
  }

  /** 見えている魔物だけで値が 0 未満になった人を記録する */
  private checkFallen() {
    const s = this.s;
    const vis = this.visible();
    for (let i = 0; i < this.n; i++) {
      const p = s.players[i];
      if (!this.inHand(i) || !p.challenged || p.fellAt !== null) continue;
      if (margin(p.hand, p.equip, vis) < 0) {
        p.fellAt = s.shown;
        this.log(`　${p.name}は${s.shown}体目で力尽きた。`, 'bad');
      }
    }
  }

  /** show の次の段階へ。進めたら true */
  auto(): boolean {
    const s = this.s;
    if (s.phase !== 'show') return false;
    if (s.shown < s.board.length) {
      s.showStep++;
      s.shown++;
      const c = s.board[s.shown - 1];
      this.log(`${s.shown}体目は ${dVal(c)}${s.shown > s.board.length - BOSS_SIZE ? '（ボス）' : ''}。`, 'hl');
      this.checkFallen();
      this.touch();
      return true;
    }
    this.resolve();
    return true;
  }

  private resolve() {
    const s = this.s;
    const F = this.boardSum(s.board.length);
    const margins = s.players.map((p, i) => (this.inHand(i) && p.challenged ? margin(p.hand, p.equip, s.board) : null));
    const killed = s.players.map((p, i) => (this.inHand(i) && p.challenged ? killedBy(p.equip, s.board) : []));
    const cleared = margins.map((m, i) => (m != null && m >= 0 ? i : -1)).filter((i) => i >= 0);
    let winners: number[] = [];
    if (cleared.length === 0) {
      s.stats.unclaimed += s.reward;
      this.log(margins.some((m) => m != null) ? '誰も踏破できなかった。報酬は持ち帰られない。' : '報酬は誰の手にも渡らなかった。', 'bad');
    } else {
      const best = Math.max(...cleared.map((i) => margins[i]!));
      winners = this.orderFromButton().filter((i) => margins[i] === best);
      const share = Math.floor(s.reward / winners.length);
      for (const w of winners) s.players[w].chips += share;
      s.players[winners[0]].chips += s.reward - share * winners.length;
      s.stats.rewards += s.reward;
      this.log(`　→ ${winners.map((w) => s.players[w].name).join('・')}が踏破し、報酬 ${s.reward} を獲得（余力 ${best}）`, 'good');
    }
    this.finish({ F, reward: s.reward, margins, killed, winners });
  }

  private finish(r: Omit<HandResult, 'delta' | 'eliminated'>) {
    const s = this.s;
    const eliminated: number[] = [];
    for (let i = 0; i < this.n; i++) {
      const p = s.players[i];
      // 入場料も払えなくなったら脱落
      if (!p.out && (p.chips <= 0 || p.chips < this.entryFee)) {
        p.out = true;
        eliminated.push(i);
        this.log(`${p.name}はコインが尽きて脱落。`, 'bad');
      }
    }
    s.result = { ...r, delta: s.players.map((p, i) => p.chips - s.startChips[i]), eliminated };
    s.phase = 'end';
    s.turn = -1;
    this.touch();
  }

  /** 結果から次のダンジョンへ。対戦が終わっていれば over にする */
  nextHand(): boolean {
    const s = this.s;
    if (s.phase !== 'end') return false;
    const alive = this.alive();
    if (alive.length <= 1 || s.handNo >= s.tuning.dungeons) {
      s.phase = 'over';
      s.turn = -1;
      const top = Math.max(...s.players.map((p) => p.chips));
      const tops = s.players.map((p, i) => (p.chips === top ? i : -1)).filter((i) => i >= 0);
      if (tops.length === 1) {
        s.winner = tops[0];
        this.log(`${s.players[tops[0]].name}の勝ち（${top} コイン）。`, 'good');
      } else {
        s.draw = true;
        this.log(`${tops.map((i) => s.players[i].name).join('・')}が ${top} コインで並んだ。引き分け。`, 'hl');
      }
      this.touch();
      return true;
    }
    this.startHand();
    return true;
  }
}
