// 試合進行エンジン。状態はプレーンな JSON で、サーバー（Durable Object）と
// ソロモード（ブラウザ内の CPU 対戦）の両方で同じコードを使う。
// 乱数はすべてここで保持するシードから導出する（§9-5 / §15-2）。
import { BALANCE, SLOT_NAMES, SLOT_TYPE, type SlotName } from '../rules/constants';
import { type Card, type ChassisCard, cardSlotType, newChassisDeck, newEquipmentDeck } from '../rules/cards';
import { computeStats, validateSlots } from '../rules/build';
import { compareHands, evaluateHand } from '../rules/hand';
import { bestBuild, defaultOrder, defaultScrapIndex, pickToSlots, type SlotPick } from '../rules/evaluate';
import { runGauntlet, type LogEntry } from '../rules/battle';
import { createRng, shuffle } from '../rules/random';
import type {
  ActionRecord,
  ClientMsg,
  HandSummary,
  LegalActions,
  OutcomeView,
  Phase,
  PrizeView,
  Seat,
  Unit,
  View,
} from './protocol';

interface PlayerState {
  name: string;
  present: boolean;
  connected: boolean;
  ready: boolean;
  chips: number;
  units: Unit[];
  stock: Card[];
}

interface HandState {
  handNo: number;
  button: Seat;
  sb: number;
  bb: number;
  chassis: ChassisCard;
  holes: [Card[], Card[]];
  boardAll: Card[];
  street: number; // 0=プリフロップ 1=フロップ 2=ターン 3=リバー
  contrib: [number, number];
  roundContrib: [number, number];
  currentBet: number;
  raises: number;
  toAct: Seat | null;
  needAct: [boolean, boolean];
  shortCall: [boolean, boolean];
  actions: ActionRecord[];
}

interface PrizeState {
  winner: Seat;
  mode: 'build' | 'swap';
  shortCall: boolean;
  done: boolean;
  scrapSeat: Seat | null;
  scrapDone: boolean;
  board: Card[];
  chassis: ChassisCard;
  suggestion?: SlotPick;
  builtUnitId?: string;
  scrappedIndex?: number;
}

export interface MatchState {
  code: string;
  phase: Phase;
  handCount: number;
  handNo: number;
  rngState: number;
  firstButton: Seat;
  chassisDeck: ChassisCard[];
  players: [PlayerState, PlayerState];
  hand: HandState | null;
  outcome: OutcomeView | null;
  prize: PrizeState | null;
  deadline: number | null;
  scrapDeadline: number | null;
  resultReady: [boolean, boolean];
  orders: [string[] | null, string[] | null];
  battle: { log: LogEntry[]; winner: Seat | 'draw'; orders: [string[], string[]] } | null;
  history: HandSummary[];
  rematch: [boolean, boolean];
  rescued: [boolean, boolean];
  unitSeq: number;
  useTimeouts: boolean;
  endedAt: number | null;
}

export interface MatchOptions {
  code: string;
  seed: number;
  handCount?: number;
  useTimeouts?: boolean;
}

function newPlayer(): PlayerState {
  return { name: '', present: false, connected: false, ready: false, chips: BALANCE.match.startingChips, units: [], stock: [] };
}

export function blindsFor(handNo: number): { sb: number; bb: number } {
  const list = [...BALANCE.match.blinds].sort((a, b) => b.fromHand - a.fromHand);
  const b = list.find((x) => handNo >= x.fromHand) ?? list[list.length - 1];
  return { sb: b.sb, bb: b.bb };
}

const other = (s: Seat): Seat => (s === 0 ? 1 : 0);

export class Match {
  s: MatchState;

  constructor(state: MatchState) {
    this.s = state;
  }

  static create(o: MatchOptions): Match {
    const handCount = (BALANCE.match.handCountOptions as readonly number[]).includes(o.handCount ?? -1)
      ? o.handCount!
      : BALANCE.match.handCount;
    return new Match({
      code: o.code,
      phase: 'lobby',
      handCount,
      handNo: 0,
      rngState: o.seed >>> 0,
      firstButton: 0,
      chassisDeck: [],
      players: [newPlayer(), newPlayer()],
      hand: null,
      outcome: null,
      prize: null,
      deadline: null,
      scrapDeadline: null,
      resultReady: [false, false],
      orders: [null, null],
      battle: null,
      history: [],
      rematch: [false, false],
      rescued: [false, false],
      unitSeq: 0,
      useTimeouts: o.useTimeouts ?? true,
      endedAt: null,
    });
  }

  // ---------------------------------------------------------------- 乱数
  private rand(): number {
    const r = createRng(this.s.rngState);
    const v = r.next();
    this.s.rngState = r.state;
    return v;
  }

  private deadlineIn(now: number, sec: number): number | null {
    return this.s.useTimeouts ? now + sec * 1000 : null;
  }

  // ---------------------------------------------------------------- 入室
  join(seat: Seat, name: string): void {
    const p = this.s.players[seat];
    p.name = name.slice(0, 16) || `PLAYER ${seat + 1}`;
    p.present = true;
    p.connected = true;
  }

  setConnected(seat: Seat, connected: boolean): void {
    this.s.players[seat].connected = connected;
  }

  /** 切断超過などで相手の勝利にする */
  forfeit(loser: Seat, now: number): void {
    if (this.s.phase === 'end' || this.s.phase === 'lobby') return;
    this.s.phase = 'end';
    this.s.battle = { log: [{ kind: 'end', t: 0, winner: loser === 0 ? 'B' : 'A' }], winner: other(loser), orders: [[], []] };
    this.s.deadline = null;
    this.s.scrapDeadline = null;
    this.s.endedAt = now;
  }

  // ---------------------------------------------------------------- 試合開始
  private startMatch(now: number): void {
    const keepNames = this.s.players.map((p) => ({ name: p.name, present: p.present, connected: p.connected }));
    this.s.players = [newPlayer(), newPlayer()];
    this.s.players.forEach((p, i) => Object.assign(p, keepNames[i]));
    this.s.chassisDeck = shuffle(newChassisDeck(), () => this.rand());
    this.s.firstButton = this.rand() < 0.5 ? 0 : 1;
    this.s.handNo = 0;
    this.s.history = [];
    this.s.battle = null;
    this.s.orders = [null, null];
    this.s.rematch = [false, false];
    this.s.rescued = [false, false];
    this.s.endedAt = null;
    this.startHand(now);
  }

  private startHand(now: number): void {
    this.s.outcome = null;
    this.s.prize = null;
    this.s.scrapDeadline = null;
    this.s.resultReady = [false, false];
    if (this.s.handNo >= this.s.handCount) {
      this.startOrder(now);
      return;
    }
    this.s.handNo++;
    const handNo = this.s.handNo;
    const button: Seat = ((this.s.firstButton + handNo - 1) % 2) as Seat;
    const { sb, bb } = blindsFor(handNo);
    if (!this.s.chassisDeck.length) this.s.chassisDeck = shuffle(newChassisDeck(), () => this.rand());
    const chassis = this.s.chassisDeck.shift()!;
    // 装備の山は毎ハンド52枚にリセットしてシャッフル（§6-1）
    const deck = shuffle(newEquipmentDeck(), () => this.rand());
    const holes: [Card[], Card[]] = [
      [deck[0], deck[2]],
      [deck[1], deck[3]],
    ];
    const boardAll = deck.slice(4, 9);
    this.s.hand = {
      handNo,
      button,
      sb,
      bb,
      chassis,
      holes,
      boardAll,
      street: 0,
      contrib: [0, 0],
      roundContrib: [0, 0],
      currentBet: 0,
      raises: 0,
      toAct: button,
      needAct: [true, true],
      shortCall: [false, false],
      actions: [],
    };
    this.s.phase = 'bet';
    this.post(button, sb, 'blind');
    this.post(other(button), bb, 'blind');
    const h = this.s.hand;
    h.currentBet = Math.max(h.roundContrib[0], h.roundContrib[1]);
    h.toAct = button;
    this.s.deadline = this.deadlineIn(now, BALANCE.timeouts.bet);
    this.autoAdvance(now);
  }

  /** チップを投入する。持ち金が足りなければ全額で残骸扱い */
  private post(seat: Seat, amount: number, action: ActionRecord['action']): number {
    const h = this.s.hand!;
    const p = this.s.players[seat];
    let pay = Math.min(amount, BALANCE.match.maxContributionPerHand - h.contrib[seat]);
    if (p.chips < pay) {
      pay = p.chips;
      h.shortCall[seat] = true;
      if (action === 'call') action = 'shortcall';
    }
    p.chips -= pay;
    h.contrib[seat] += pay;
    h.roundContrib[seat] += pay;
    h.actions.push({ seat, street: h.street, action, amount: pay });
    return pay;
  }

  // ---------------------------------------------------------------- ベット
  private capLeft(seat: Seat): number {
    return BALANCE.match.maxContributionPerHand - this.s.hand!.contrib[seat];
  }

  /** ベット／レイズで選べる to 額。自分が上限・持ち金内、相手が上限内でコールできる額のみ（§8-2） */
  private sizeOptions(seat: Seat, kind: 'bet' | 'raise'): number[] {
    const h = this.s.hand!;
    const o = other(seat);
    if (h.shortCall[0] || h.shortCall[1]) return [];
    if (kind === 'raise' && h.raises >= BALANCE.match.maxRaisesPerRound) return [];
    const myMax = h.roundContrib[seat] + Math.min(this.capLeft(seat), this.s.players[seat].chips);
    const oppMax = h.roundContrib[o] + this.capLeft(o);
    const maxTo = Math.min(myMax, oppMax);
    const base = kind === 'bet' ? 0 : h.currentBet;
    const std = BALANCE.match.betMultipliers.map((m) => base + h.bb * m);
    const ok = std.filter((to) => to <= maxTo);
    if (ok.length < std.length && maxTo > base && !ok.includes(maxTo)) ok.push(maxTo);
    return ok.filter((to) => to > base && to > h.roundContrib[seat]);
  }

  legal(seat: Seat): LegalActions | null {
    const h = this.s.hand;
    if (this.s.phase !== 'bet' || !h || h.toAct !== seat) return null;
    const toCall = h.currentBet - h.roundContrib[seat];
    const hasBet = h.currentBet > 0;
    return {
      check: toCall <= 0,
      call: toCall > 0 ? Math.min(toCall, this.s.players[seat].chips) : null,
      shortCall: toCall > 0 && this.s.players[seat].chips < toCall,
      bet: hasBet ? [] : this.sizeOptions(seat, 'bet'),
      raise: hasBet ? this.sizeOptions(seat, 'raise') : [],
      fold: true,
    };
  }

  private applyBet(seat: Seat, action: string, amount: number | undefined, now: number): string | null {
    const h = this.s.hand!;
    const legal = this.legal(seat);
    if (!legal) return 'あなたの番ではありません';
    const o = other(seat);
    switch (action) {
      case 'check':
        if (!legal.check) return 'チェックできません';
        h.actions.push({ seat, street: h.street, action: 'check', amount: 0 });
        h.needAct[seat] = false;
        break;
      case 'call': {
        if (legal.call == null) return 'コールできません';
        this.post(seat, h.currentBet - h.roundContrib[seat], 'call');
        h.needAct[seat] = false;
        break;
      }
      case 'bet':
      case 'raise': {
        const opts = action === 'bet' ? legal.bet : legal.raise;
        if (amount == null || !opts.includes(amount)) return 'その額は選べません';
        this.post(seat, amount - h.roundContrib[seat], action);
        h.currentBet = amount;
        if (action === 'raise') h.raises++;
        h.needAct[seat] = false;
        h.needAct[o] = true;
        break;
      }
      case 'fold':
        h.actions.push({ seat, street: h.street, action: 'fold', amount: 0 });
        this.endHand(o, 'fold', now);
        return null;
      default:
        return '不明なアクション';
    }
    h.toAct = h.needAct[o] ? o : null;
    this.s.deadline = this.deadlineIn(now, BALANCE.timeouts.bet);
    this.autoAdvance(now);
    return null;
  }

  /** ラウンド終了の判定と、誰もベットできないストリートの自動チェックダウン */
  private autoAdvance(now: number): void {
    const h = this.s.hand!;
    for (;;) {
      if (this.s.phase !== 'bet') return;
      const allIn = h.shortCall[0] || h.shortCall[1];
      if (h.toAct != null) {
        // 相手のベットに応じる必要があれば待つ
        if (h.currentBet - h.roundContrib[h.toAct] > 0) return;
        // 未ベット（またはBBのオプション）で、どちらかがベット可能なら待つ。誰もベットできなければチェックダウン
        const kind = h.currentBet > 0 ? 'raise' : 'bet';
        if (!allIn && (this.sizeOptions(h.toAct, kind).length > 0 || this.sizeOptions(other(h.toAct), kind).length > 0)) return;
      }
      // ラウンド終了 → 次のストリート
      if (h.street >= 3) {
        this.showdown(now);
        return;
      }
      h.street++;
      h.roundContrib = [0, 0];
      h.currentBet = 0;
      h.raises = 0;
      h.needAct = [true, true];
      h.toAct = other(h.button);
      this.s.deadline = this.deadlineIn(now, BALANCE.timeouts.bet);
    }
  }

  private showdown(now: number): void {
    const h = this.s.hand!;
    const r0 = evaluateHand([...h.holes[0], ...h.boardAll]);
    const r1 = evaluateHand([...h.holes[1], ...h.boardAll]);
    const cmp = compareHands(r0, r1);
    const winner: Seat | null = cmp > 0 ? 0 : cmp < 0 ? 1 : null;
    const pack = (r: typeof r0) => ({ label: r.label, madeIds: r.madeCards.map((c) => c.id), bestIds: r.cards.map((c) => c.id) });
    this.endHand(winner, winner == null ? 'void' : 'showdown', now, [pack(r0), pack(r1)]);
  }

  private endHand(winner: Seat | null, reason: 'fold' | 'showdown' | 'void', now: number, ranks?: OutcomeView['ranks']): void {
    const h = this.s.hand!;
    h.toAct = null;
    h.street = Math.max(h.street, reason === 'fold' ? h.street : 3);
    if (reason === 'void') {
      // 素体は山に戻して再シャッフル。装備は流す。ハンド数は消化扱い（§8-5）
      this.s.chassisDeck.push(h.chassis);
      shuffle(this.s.chassisDeck, () => this.rand());
    }
    this.s.outcome = {
      winner,
      reason,
      holes: reason === 'fold' ? undefined : h.holes,
      ranks,
      board: h.boardAll,
      chassis: h.chassis,
      shortCall: winner != null && h.shortCall[winner],
    };
    this.s.history.push({
      handNo: h.handNo,
      winner,
      reason,
      chassisId: h.chassis.id,
      label: winner != null && ranks ? ranks[winner].label : undefined,
    });
    this.s.phase = 'result';
    this.s.resultReady = [false, false];
    this.s.deadline = this.deadlineIn(now, BALANCE.timeouts.handResult);
  }

  // ---------------------------------------------------------------- 賞品
  private startPrize(now: number): void {
    const o = this.s.outcome!;
    if (o.winner == null) {
      this.startHand(now);
      return;
    }
    const w = o.winner;
    const p = this.s.players[w];
    const mode = p.units.length >= BALANCE.match.maxUnits ? 'swap' : 'build';
    const prize: PrizeState = {
      winner: w,
      mode,
      shortCall: o.shortCall,
      done: false,
      scrapSeat: o.reason === 'showdown' ? other(w) : null,
      scrapDone: o.reason !== 'showdown',
      board: o.board,
      chassis: o.chassis,
    };
    if (mode === 'build') prize.suggestion = this.suggestion(w, o.board, o.shortCall);
    this.s.prize = prize;
    this.s.phase = 'prize';
    this.s.deadline = this.deadlineIn(now, mode === 'build' ? BALANCE.timeouts.equip : BALANCE.timeouts.swap);
    this.s.scrapDeadline = prize.scrapSeat != null ? this.deadlineIn(now, BALANCE.timeouts.scrap) : null;
  }

  private suggestion(seat: Seat, board: Card[], shortCall: boolean): SlotPick {
    const pool = [...board, ...this.s.players[seat].stock];
    return bestBuild(this.s.outcome!.chassis.id, pool, {
      boardCount: board.length,
      maxFromBoard: shortCall ? BALANCE.match.shortCallPrize.equipment : Infinity,
    }).pick;
  }

  private applyAssign(seat: Seat, pick: SlotPick): string | null {
    const pr = this.s.prize;
    if (this.s.phase !== 'prize' || !pr || pr.winner !== seat || pr.mode !== 'build' || pr.done) return '今は組み立てできません';
    const p = this.s.players[seat];
    const pool = [...pr.board, ...p.stock];
    const used = new Set<number>();
    let fromBoard = 0;
    const clean: SlotPick = {};
    for (const s of SLOT_NAMES) {
      const i = pick[s];
      if (i == null) continue;
      if (!Number.isInteger(i) || i < 0 || i >= pool.length) return '不正なカード指定';
      if (used.has(i)) return '同じカードを2か所に装備できません';
      if (cardSlotType(pool[i]) !== SLOT_TYPE[s]) return `${s} に装備できない部位です`;
      used.add(i);
      if (i < pr.board.length) fromBoard++;
      clean[s] = i;
    }
    if (pr.shortCall && fromBoard > BALANCE.match.shortCallPrize.equipment) return '残骸コールの勝利では場の装備は1枚までです';
    const slots = pickToSlots(clean, pool);
    const err = validateSlots(slots);
    if (err) return err;
    const unit: Unit = { id: `${pr.chassis.id}-${++this.s.unitSeq}`, chassisId: pr.chassis.id, slots };
    p.units.push(unit);
    const newStock: Card[] = [];
    pool.forEach((c, i) => {
      if (used.has(i)) return;
      if (i < pr.board.length && pr.shortCall) return; // 残骸コール：残りの装備は流れる
      newStock.push(c);
    });
    p.stock = newStock;
    pr.done = true;
    pr.builtUnitId = unit.id;
    return null;
  }

  private applySwap(seat: Seat, msg: Extract<ClientMsg, { type: 'swap' }>): string | null {
    const pr = this.s.prize;
    if (this.s.phase !== 'prize' || !pr || pr.winner !== seat || pr.mode !== 'swap' || pr.done) return '今は差し替えできません';
    if ('skip' in msg) {
      pr.done = true;
      return null;
    }
    const p = this.s.players[seat];
    const unit = p.units.find((u) => u.id === msg.unitId);
    if (!unit) return '機体が見つかりません';
    const card = pr.board[msg.cardIndex];
    if (!card) return '不正なカード指定';
    if (!SLOT_NAMES.includes(msg.slot) || cardSlotType(card) !== SLOT_TYPE[msg.slot]) return 'その部位には装備できません';
    const old = unit.slots[msg.slot];
    if (old) p.stock.push(old);
    unit.slots = { ...unit.slots, [msg.slot]: card };
    pr.done = true;
    pr.builtUnitId = unit.id;
    return null;
  }

  private applyScrap(seat: Seat, index: number): string | null {
    const pr = this.s.prize;
    if (this.s.phase !== 'prize' || !pr || pr.scrapSeat !== seat || pr.scrapDone) return '今はスクラップを選べません';
    const card = pr.board[index];
    if (!card) return '不正なカード指定';
    this.s.players[seat].stock.push(card);
    pr.scrapDone = true;
    pr.scrappedIndex = index;
    return null;
  }

  private maybeFinishPrize(now: number): void {
    const pr = this.s.prize;
    if (this.s.phase === 'prize' && pr && pr.done && pr.scrapDone) this.startHand(now);
  }

  // ---------------------------------------------------------------- 出撃順・戦闘
  private startOrder(now: number): void {
    this.s.hand = null;
    // 全敗時の救済：ジャンクフレーム1体を装備なしで支給（§17 #6）
    this.s.players.forEach((p, i) => {
      if (!p.units.length) {
        p.units.push({ id: `${BALANCE.match.rescueChassis}-${++this.s.unitSeq}`, chassisId: BALANCE.match.rescueChassis, slots: {} });
        this.s.rescued[i] = true;
      }
    });
    this.s.phase = 'order';
    this.s.orders = [null, null];
    this.s.deadline = this.deadlineIn(now, BALANCE.timeouts.order);
  }

  private defaultOrderFor(seat: Seat): string[] {
    return defaultOrder(this.s.players[seat].units.map((u) => ({ id: u.id, stats: computeStats(u.chassisId, u.slots) })));
  }

  private applyOrder(seat: Seat, ids: string[]): string | null {
    if (this.s.phase !== 'order') return '今は出撃順を提出できません';
    const mine = this.s.players[seat].units.map((u) => u.id);
    if (ids.length !== mine.length || new Set(ids).size !== ids.length || !ids.every((id) => mine.includes(id))) return '出撃順が不正です';
    this.s.orders[seat] = ids;
    return null;
  }

  private maybeBattle(now: number): void {
    if (this.s.phase !== 'order' || !this.s.orders[0] || !this.s.orders[1]) return;
    const team = (seat: Seat) =>
      this.s.orders[seat]!.map((id) => {
        const u = this.s.players[seat].units.find((x) => x.id === id)!;
        return { id: u.id, stats: computeStats(u.chassisId, u.slots) };
      });
    const r = runGauntlet(team(0), team(1), () => this.rand());
    this.s.battle = {
      log: r.log,
      winner: r.winner === 'A' ? 0 : r.winner === 'B' ? 1 : 'draw',
      orders: [this.s.orders[0], this.s.orders[1]],
    };
    this.s.phase = 'end';
    this.s.deadline = null;
    this.s.endedAt = now;
  }

  // ---------------------------------------------------------------- 入力
  handle(seat: Seat, msg: ClientMsg, now: number): string | null {
    let err: string | null = null;
    switch (msg.type) {
      case 'ready':
        if (this.s.phase === 'lobby') {
          this.s.players[seat].ready = true;
          if (this.s.players.every((p) => p.present && p.ready)) this.startMatch(now);
        } else if (this.s.phase === 'result') {
          this.s.resultReady[seat] = true;
          if (this.s.resultReady[0] && this.s.resultReady[1]) this.startPrize(now);
        }
        break;
      case 'bet':
        if (this.s.phase !== 'bet') return '今はベットできません';
        err = this.applyBet(seat, msg.action, msg.amount, now);
        break;
      case 'assign':
        err = this.applyAssign(seat, msg.slots ?? {});
        break;
      case 'swap':
        err = this.applySwap(seat, msg);
        break;
      case 'scrap':
        err = this.applyScrap(seat, msg.cardIndex);
        break;
      case 'order':
        err = this.applyOrder(seat, msg.unitIds ?? []);
        this.maybeBattle(now);
        break;
      case 'rematch':
        if (this.s.phase !== 'end') return '試合中です';
        this.s.rematch[seat] = true;
        if (this.s.rematch[0] && this.s.rematch[1]) this.startMatch(now);
        break;
      default:
        return null;
    }
    if (!err) this.maybeFinishPrize(now);
    return err;
  }

  /** 次に処理すべき締め切り（ms）。なければ null */
  nextDeadline(): number | null {
    const ds = [this.s.deadline, this.s.scrapDeadline].filter((d): d is number => d != null);
    return ds.length ? Math.min(...ds) : null;
  }

  /** 締め切りを過ぎたフェイズを §12-3 の既定動作で処理する */
  tick(now: number): boolean {
    let changed = false;
    for (let guard = 0; guard < 20; guard++) {
      const s = this.s;
      if (s.scrapDeadline != null && now >= s.scrapDeadline && s.prize && !s.prize.scrapDone && s.prize.scrapSeat != null) {
        const seat = s.prize.scrapSeat;
        this.applyScrap(seat, defaultScrapIndex(s.prize.board, s.players[seat].stock));
        s.scrapDeadline = null;
        this.maybeFinishPrize(now);
        changed = true;
        continue;
      }
      if (s.deadline == null || now < s.deadline) break;
      changed = true;
      switch (s.phase) {
        case 'bet': {
          const seat = s.hand!.toAct;
          if (seat == null) {
            s.deadline = null;
            break;
          }
          const l = this.legal(seat)!;
          this.applyBet(seat, l.check ? 'check' : 'fold', undefined, now);
          break;
        }
        case 'result':
          this.startPrize(now);
          break;
        case 'prize': {
          const pr = s.prize!;
          if (!pr.done) {
            if (pr.mode === 'build') this.applyAssign(pr.winner, pr.suggestion ?? {});
            else pr.done = true;
          }
          s.deadline = null;
          this.maybeFinishPrize(now);
          break;
        }
        case 'order':
          for (const seat of [0, 1] as Seat[]) if (!s.orders[seat]) s.orders[seat] = this.defaultOrderFor(seat);
          this.maybeBattle(now);
          break;
        default:
          s.deadline = null;
      }
    }
    return changed;
  }

  // ---------------------------------------------------------------- ビュー
  view(seat: Seat, now: number): View {
    const s = this.s;
    const h = s.hand;
    const revealed = h ? (h.street === 0 ? 0 : h.street + 2) : 0;
    const pr = s.prize;
    let prize: PrizeView | null = null;
    if (pr) {
      prize = {
        winner: pr.winner,
        mode: pr.mode,
        shortCall: pr.shortCall,
        done: pr.done,
        scrapSeat: pr.scrapSeat,
        scrapDone: pr.scrapDone,
        board: pr.board,
        chassis: pr.chassis,
        builtUnitId: pr.builtUnitId,
        scrappedIndex: pr.scrappedIndex,
      };
      if (pr.winner === seat && pr.mode === 'build') {
        prize.pool = [...pr.board, ...s.players[seat].stock];
        prize.boardCount = pr.board.length;
        prize.maxFromBoard = pr.shortCall ? BALANCE.match.shortCallPrize.equipment : pr.board.length;
        prize.suggestion = pr.suggestion;
      }
    }
    return {
      phase: s.phase,
      you: seat,
      code: s.code,
      handNo: s.handNo,
      handCount: s.handCount,
      serverNow: now,
      deadline: s.deadline,
      scrapDeadline: s.scrapDeadline,
      players: s.players.map((p) => ({
        name: p.name,
        chips: p.chips,
        units: p.units,
        stockCount: p.stock.length,
        connected: p.connected,
        ready: p.ready,
        present: p.present,
      })) as View['players'],
      myStock: s.players[seat].stock,
      hand: h
        ? {
            handNo: h.handNo,
            button: h.button,
            sb: h.sb,
            bb: h.bb,
            chassis: h.chassis,
            board: s.phase === 'bet' ? h.boardAll.slice(0, revealed) : (s.outcome?.board ?? h.boardAll.slice(0, revealed)),
            street: h.street,
            myHole: h.holes[seat],
            contrib: h.contrib,
            roundContrib: h.roundContrib,
            currentBet: h.currentBet,
            toAct: s.phase === 'bet' ? h.toAct : null,
            shortCall: h.shortCall,
            actions: h.actions,
            legal: this.legal(seat),
            cap: BALANCE.match.maxContributionPerHand,
          }
        : null,
      outcome: s.outcome,
      prize,
      resultReady: s.resultReady,
      orderSubmitted: [!!s.orders[0], !!s.orders[1]],
      battle: s.battle,
      history: s.history,
      rematch: s.rematch,
      rescued: s.rescued,
    };
  }

  /** CPU・テスト用：そのシートが今やるべき入力の種類 */
  pending(seat: Seat): 'ready-lobby' | 'bet' | 'result' | 'assign' | 'swap' | 'scrap' | 'order' | null {
    const s = this.s;
    if (s.phase === 'lobby') return s.players[seat].ready ? null : 'ready-lobby';
    if (s.phase === 'bet') return s.hand?.toAct === seat ? 'bet' : null;
    if (s.phase === 'result') return s.resultReady[seat] ? null : 'result';
    if (s.phase === 'prize' && s.prize) {
      if (s.prize.winner === seat && !s.prize.done) return s.prize.mode === 'build' ? 'assign' : 'swap';
      if (s.prize.scrapSeat === seat && !s.prize.scrapDone) return 'scrap';
    }
    if (s.phase === 'order') return s.orders[seat] ? null : 'order';
    return null;
  }

  /** 内部用：ホールカード（CPU は自分の分だけ参照する） */
  holeOf(seat: Seat): Card[] {
    return this.s.hand?.holes[seat] ?? [];
  }
}

export type { SlotName };
