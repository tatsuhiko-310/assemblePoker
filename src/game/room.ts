// 部屋の進行（待合室・CPU・持ち時間・踏破の間・次のダンジョン）。
// 時刻は引数で受け取り、Durable Object（alarm）とソロ（setTimeout）の両方から同じように動かす。
import { ROOM, TIMING, clampTuning, type Tuning } from '../rules/params';
import { createRng } from '../rules/random';
import { botAct, botDrink } from './bot';
import type { ClientMsg, Member, RoomView } from './protocol';
import { Table, type TableState } from './table';
import { viewFor } from './view';

export const CPU_NAMES = ['ならず者ガルド', '盗賊ミラ', '老戦士ボルグ', '見習い僧ノエ', '酔いどれ騎士', '黒衣の魔女'];
export const MAX_SEATS = 5;

interface MemberState extends Member {
  token: string | null;
  /** 切断した時刻 */
  leftAt: number | null;
}

export interface RoomState {
  code: string;
  solo: boolean;
  stage: 'lobby' | 'game';
  members: MemberState[];
  host: number;
  tuning: Tuning;
  table: TableState | null;
  rng: number;
  /** タイマーを最後に設定したときの局面（酒を頼んでも持ち時間は延びない） */
  timerKey: string;
  /** 持ち時間を張った局面（装備を買っても延びない） */
  deadlineKey?: string;
  deadline: number | null;
  cpuAt: number | null;
  autoAt: number | null;
  nextAt: number | null;
  ready: number[];
  /** 最後に人間の接続があった時刻（破棄の判定用） */
  touchedAt: number;
}

export class Room {
  table: Table | null;
  constructor(public s: RoomState) {
    this.table = s.table ? new Table(s.table) : null;
  }

  static create(code: string, solo: boolean, seed: number, now: number, tuning?: Partial<Tuning>): Room {
    return new Room({
      code,
      solo,
      stage: 'lobby',
      members: [],
      host: 0,
      tuning: clampTuning(tuning),
      table: null,
      rng: seed >>> 0,
      timerKey: '',
      deadline: null,
      cpuAt: null,
      autoAt: null,
      nextAt: null,
      ready: [],
      touchedAt: now,
    });
  }

  private rand() {
    const r = createRng(this.s.rng);
    const v = r.next();
    this.s.rng = r.state;
    return v;
  }

  // ---------- 入室 ----------
  join(token: string, name: string, now: number): { seat: number } | { error: string } {
    const s = this.s;
    this.s.touchedAt = now;
    const found = s.members.findIndex((m) => m.token && m.token === token);
    if (found >= 0) {
      this.setConnected(found, true, now);
      return { seat: found };
    }
    if (s.stage !== 'lobby') return { error: 'この部屋はすでに対戦中です' };
    if (s.members.length >= MAX_SEATS) return { error: 'この部屋は満員です' };
    const clean = name.trim().slice(0, ROOM.maxNameLength) || `旅人${s.members.length + 1}`;
    s.members.push({ name: clean, cpu: false, connected: true, token, leftAt: null });
    if (s.members.filter((m) => !m.cpu).length === 1) s.host = s.members.length - 1;
    return { seat: s.members.length - 1 };
  }

  setConnected(seat: number, on: boolean, now: number) {
    const m = this.s.members[seat];
    if (!m || m.cpu) return;
    m.connected = on;
    m.leftAt = on ? null : now;
    if (on) this.s.touchedAt = now;
    this.shortenIfAway(now);
    this.maybeAllReady(now);
  }

  // ---------- メッセージ ----------
  handle(seat: number, msg: ClientMsg, now: number): string | null {
    const s = this.s;
    s.touchedAt = now;
    const isHost = seat === s.host;
    switch (msg.type) {
      case 'tuning':
        if (s.stage !== 'lobby' || !isHost) return null;
        s.tuning = clampTuning({ ...s.tuning, ...msg.tuning });
        return null;
      case 'addCpu': {
        if (s.stage !== 'lobby' || !isHost) return null;
        if (s.members.length >= MAX_SEATS) return '席がいっぱいです';
        const used = new Set(s.members.map((m) => m.name));
        const name = CPU_NAMES.find((n) => !used.has(n)) ?? `CPU${s.members.length}`;
        s.members.push({ name, cpu: true, connected: true, token: null, leftAt: null });
        return null;
      }
      case 'removeCpu': {
        if (s.stage !== 'lobby' || !isHost) return null;
        const i = s.members.map((m) => m.cpu).lastIndexOf(true);
        if (i >= 0) this.removeMember(i);
        return null;
      }
      case 'start':
        if (s.stage !== 'lobby' || !isHost) return null;
        if (s.members.length < 2) return '2人以上で始められます';
        this.startGame(now);
        return null;
      case 'act': {
        const t = this.table;
        if (!t) return null;
        const err = t.act(seat, msg.action);
        this.afterChange(now);
        return err;
      }
      case 'drink': {
        const t = this.table;
        if (!t) return null;
        const err = t.drink(seat, msg.patron);
        this.afterChange(now);
        return err;
      }
      case 'next': {
        const t = this.table;
        if (!t || t.s.phase !== 'end') return null;
        if (!s.ready.includes(seat)) s.ready.push(seat);
        this.maybeAllReady(now);
        return null;
      }
      case 'rematch': {
        const t = this.table;
        if (!t || t.s.phase !== 'over' || !isHost) return null;
        if (s.solo) this.startGame(now);
        else {
          s.stage = 'lobby';
          s.table = null;
          this.table = null;
          this.clearTimers();
          // 切断したままの人は席を外す
          for (let i = s.members.length - 1; i >= 0; i--) if (!s.members[i].cpu && !s.members[i].connected) this.removeMember(i);
        }
        return null;
      }
      default:
        return null;
    }
  }

  private removeMember(i: number) {
    const s = this.s;
    s.members.splice(i, 1);
    if (s.host === i) s.host = Math.max(0, s.members.findIndex((m) => !m.cpu));
    else if (s.host > i) s.host--;
  }

  private startGame(now: number) {
    const s = this.s;
    const seats = s.members.map((m) => ({ name: m.name, cpu: m.cpu }));
    this.table = Table.create({ ...s.tuning, players: seats.length }, seats, Math.floor(this.rand() * 2 ** 32));
    s.table = this.table.s;
    s.stage = 'game';
    s.timerKey = '';
    this.afterChange(now);
  }

  private clearTimers() {
    Object.assign(this.s, { deadline: null, cpuAt: null, autoAt: null, nextAt: null, ready: [] });
  }

  private maybeAllReady(now: number) {
    const t = this.table;
    if (!t || t.s.phase !== 'end') return;
    const humans = this.s.members.map((m, i) => (!m.cpu && m.connected && !t.s.players[i].out ? i : -1)).filter((i) => i >= 0);
    const everyone = this.s.members.map((m, i) => (!m.cpu && m.connected ? i : -1)).filter((i) => i >= 0);
    const need = humans.length ? humans : everyone;
    if (need.length && need.every((i) => this.s.ready.includes(i))) {
      t.nextHand();
      this.afterChange(now);
    }
  }

  /** まだ動いていない人間が全員切断中なら、短い持ち時間で進める */
  private shortenIfAway(now: number) {
    const t = this.table;
    if (!t || this.s.solo || (t.s.phase !== 'shop' && t.s.phase !== 'decide')) return;
    const humans = t.pending().filter((i) => !this.s.members[i]?.cpu);
    if (humans.length && humans.every((i) => !this.s.members[i].connected)) {
      this.s.deadline = Math.min(this.s.deadline ?? Infinity, now + TIMING.disconnectedActionMs);
    }
  }

  /** 卓が動いたらタイマーを張り直す */
  afterChange(now: number) {
    const s = this.s;
    const t = this.table;
    if (!t) return;
    s.table = t.s;
    // 装備を買っても同じ人の番が続くので、買った枚数も局面に含める
    const key = [t.s.handNo, t.s.phase, t.s.street, t.s.turn, t.s.showStep, t.s.players.filter((p) => p.acted).length, t.s.players.reduce((a, p) => a + p.equip.length, 0)].join(':');
    if (key === s.timerKey) return;
    s.timerKey = key;
    const prevDeadline = s.deadline;
    this.clearTimers();
    const ph = t.s.phase;
    if (ph === 'shop' || ph === 'decide') {
      // 全員が同時に動く。CPU は1人ずつ間を置いて1手ずつ動く
      const pend = t.pending();
      if (pend.some((i) => s.members[i]?.cpu)) s.cpuAt = now + TIMING.cpuMinMs + this.rand() * (TIMING.cpuMaxMs - TIMING.cpuMinMs);
      // 持ち時間は局面（買い物1・買い物2・決断）ごとに1回だけ張る
      const dk = [t.s.handNo, ph, t.s.street].join(':');
      if (!s.solo && pend.some((i) => !s.members[i]?.cpu)) {
        s.deadline = s.deadlineKey === dk && prevDeadline != null ? prevDeadline : now + s.tuning.actionSeconds * 1000;
        s.deadlineKey = dk;
        this.shortenIfAway(now);
      }
    } else if (ph === 'show') s.autoAt = now + TIMING.showStepMs;
    else if (ph === 'end') {
      // ソロは「次へ」を押すまで待つ。オンラインは一定時間で自動的に進む
      if (!s.solo) s.nextAt = now + TIMING.handEndMs;
      // 人間が全員脱落していれば待たない
      if (s.members.every((mm, i) => mm.cpu || t.s.players[i].out)) s.nextAt = now + TIMING.handEndMs / 3;
    }
  }

  /** 期限の来た処理を1つ進める。何か進めたら true */
  tick(now: number): boolean {
    const s = this.s;
    const t = this.table;
    if (!t) return false;
    if (s.cpuAt != null && now >= s.cpuAt && (t.s.phase === 'shop' || t.s.phase === 'decide')) {
      const cpus = t.pending().filter((i) => s.members[i]?.cpu);
      s.cpuAt = null;
      if (!cpus.length) return true;
      const seat = cpus[Math.floor(this.rand() * cpus.length)];
      const d = botDrink(viewFor(t, seat), seat, () => this.rand());
      if (d != null) t.drink(seat, d);
      const err = t.act(seat, botAct(viewFor(t, seat), seat, () => this.rand()));
      if (err) t.act(seat, { type: t.s.phase === 'shop' ? 'pass' : 'retreat' });
      this.afterChange(now);
      return true;
    }
    if (s.deadline != null && now >= s.deadline && (t.s.phase === 'shop' || t.s.phase === 'decide')) {
      s.deadline = null;
      t.timeout();
      this.afterChange(now);
      return true;
    }
    if (s.autoAt != null && now >= s.autoAt) {
      s.autoAt = null;
      t.auto();
      this.afterChange(now);
      return true;
    }
    if (s.nextAt != null && now >= s.nextAt && t.s.phase === 'end') {
      s.nextAt = null;
      t.nextHand();
      this.afterChange(now);
      return true;
    }
    return false;
  }

  /** 期限の来た処理をすべて進める */
  runDue(now: number): boolean {
    let any = false;
    for (let i = 0; i < 50 && this.tick(now); i++) any = true;
    return any;
  }

  nextWake(): number | null {
    const times = [this.s.cpuAt, this.s.deadline, this.s.autoAt, this.s.nextAt].filter((x): x is number => x != null);
    return times.length ? Math.min(...times) : null;
  }

  /** 待合室で切断したままの人を外す。外したら true */
  dropStale(now: number): boolean {
    const s = this.s;
    if (s.stage !== 'lobby') return false;
    let any = false;
    for (let i = s.members.length - 1; i >= 0; i--) {
      const m = s.members[i];
      if (!m.cpu && !m.connected && m.leftAt != null && now - m.leftAt >= ROOM.lobbyDropMs) {
        this.removeMember(i);
        any = true;
      }
    }
    return any;
  }

  humansConnected(): boolean {
    return this.s.members.some((m) => !m.cpu && m.connected);
  }

  view(seat: number, opts: { debug?: boolean } = {}): RoomView {
    const s = this.s;
    return {
      code: s.code,
      solo: s.solo,
      stage: s.stage,
      members: s.members.map((m) => ({ name: m.name, cpu: m.cpu, connected: m.connected })),
      host: s.host,
      you: seat,
      tuning: s.tuning,
      game: this.table ? viewFor(this.table, seat, { connected: s.members.map((m) => m.connected), debug: opts.debug }) : null,
      deadline: s.deadline,
      nextAt: s.nextAt,
      ready: [...s.ready],
    };
  }
}
