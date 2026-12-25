// 各プレイヤーに「見てよいものだけ」を渡すための視点。
import { sum, visibleBoard } from '../rules/cards';
import { HINT_LABEL } from '../rules/hints';
import type { Tuning } from '../rules/params';
import type { HandResult, Legal, LogEntry, Phase } from './table';
import { Table } from './table';

export interface PlayerView {
  name: string;
  cpu: boolean;
  chips: number;
  bet: number;
  paid: number;
  folded: boolean;
  allIn: boolean;
  out: boolean;
  drank: number | null;
  /** 見えている手札（自分のもの、またはショーダウンで公開されたもの） */
  hand: number[] | null;
  fellAt: number | null;
  /** 残機 */
  lives: number;
  connected: boolean;
}

export interface TableView {
  you: number | null;
  tuning: Tuning;
  handNo: number;
  ante: number;
  nextAnte: number;
  handsToIncrease: number;
  drinkPrice: number;
  button: number;
  /** 卓に置かれた場（道＋ボス2枚、ボスは常に最後の2枚）。未公開は null、トラップは 0 */
  board: (number | null)[];
  shown: number;
  boardSum: number;
  pot: number;
  currentBet: number;
  minRaise: number;
  turn: number;
  phase: Phase;
  showStep: number;
  players: PlayerView[];
  patrons: { name: string; buyers: number[] }[];
  /** 自分が聞いたヒント（客の台詞） */
  myHint: { patron: number; line: string } | null;
  legal: Legal | null;
  result: HandResult | null;
  log: LogEntry[];
  stats: { vanished: number; drinks: number };
  winner: number | null;
  draw: boolean;
  seq: number;
  /** ソロのデバッグ表示用（オンラインでは送らない） */
  debug?: { hands: number[][]; hints: (string | null)[]; patronKinds: string[]; board: number[] };
}

export function viewFor(t: Table, you: number | null, opts: { connected?: boolean[]; debug?: boolean } = {}): TableView {
  const s = t.s;
  const showdown = s.phase === 'show' || (s.phase === 'end' && s.result?.foldWin == null) || (s.phase === 'over' && s.result?.foldWin == null);
  const players: PlayerView[] = s.players.map((p, i) => ({
    name: p.name,
    cpu: p.cpu,
    chips: p.chips,
    bet: p.bet,
    paid: p.paid,
    folded: p.folded,
    allIn: p.allIn,
    out: p.out,
    drank: p.drank,
    hand: i === you || (showdown && !p.folded && !p.out && p.hand.length) ? [...p.hand] : null,
    fellAt: p.fellAt,
    lives: t.livesOf(i),
    connected: opts.connected?.[i] ?? true,
  }));
  const me = you != null ? s.players[you] : null;
  const v: TableView = {
    you,
    tuning: s.tuning,
    handNo: s.handNo,
    ante: s.ante,
    nextAnte: t.nextAnte,
    handsToIncrease: t.handsToIncrease,
    drinkPrice: t.drinkPrice,
    button: s.button,
    board: visibleBoard(s.board, s.shown),
    shown: s.shown,
    boardSum: t.boardSum(),
    pot: t.pot,
    currentBet: s.currentBet,
    minRaise: s.minRaise,
    turn: s.turn,
    phase: s.phase,
    showStep: s.showStep,
    players,
    patrons: s.patrons.map((pt, k) => ({ name: pt.name, buyers: s.players.map((p, i) => (p.drank === k && !p.out ? i : -1)).filter((i) => i >= 0) })),
    myHint: me && me.drank !== null ? { patron: me.drank, line: s.patrons[me.drank].hint.line } : null,
    legal: you != null ? t.legal(you) : null,
    result: s.result,
    log: s.log.slice(-40),
    stats: { ...s.stats },
    winner: s.winner,
    draw: s.draw,
    seq: s.seq,
  };
  if (opts.debug) {
    v.debug = {
      hands: s.players.map((p) => [...p.hand]),
      hints: s.players.map((p) => (p.drank !== null ? s.patrons[p.drank].hint.line : null)),
      patronKinds: s.patrons.map((pt) => HINT_LABEL[pt.hint.kind]),
      board: [...s.board],
    };
  }
  return v;
}

/** 自分の手札合計（UI では表示しないが CPU と検証で使う） */
export const handTotal = (h: number[] | null) => (h ? sum(h) : 0);
