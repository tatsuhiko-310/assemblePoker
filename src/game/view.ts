// 各プレイヤーに「見てよいものだけ」を渡すための視点。
import { BOSS_SIZE, equipPrice } from '../rules/cards';
import { HINT_LABEL } from '../rules/hints';
import type { Tuning } from '../rules/params';
import type { HandResult, Legal, LogEntry, Phase } from './table';
import { Table } from './table';

export interface PlayerView {
  name: string;
  cpu: boolean;
  chips: number;
  /** このダンジョンで使ったコイン */
  spent: number;
  /** 撤退した */
  folded: boolean;
  challenged: boolean;
  /** 自分の「挑む／撤退」の選択（ほかの人の分は全員がそろうまで null） */
  decision: 'go' | 'retreat' | null;
  out: boolean;
  acted: boolean;
  drank: number | null;
  /** 見えている手札（自分のもの、または踏破で公開されたもの） */
  hand: number[] | null;
  /** 見えている装備（自分のもの、または踏破で公開されたもの） */
  equip: number[] | null;
  /** 買った装備の枚数（全員に見える） */
  equipCount: number;
  fellAt: number | null;
  connected: boolean;
}

export interface TableView {
  you: number | null;
  tuning: Tuning;
  handNo: number;
  dungeons: number;
  drinkPrice: number;
  entryFee: number;
  button: number;
  /** ダンジョンの並び（最後の2枚がボス）。未公開は null */
  board: (number | null)[];
  shown: number;
  /** 公開済みの魔物の数字の合計 */
  boardSum: number;
  reward: number;
  street: number;
  turn: number;
  phase: Phase;
  showStep: number;
  /** 売り場に残っている装備の枚数 */
  equipLeft: number;
  players: PlayerView[];
  patrons: { name: string; buyers: number[] }[];
  myHint: { patron: number; line: string } | null;
  legal: Legal | null;
  result: HandResult | null;
  log: LogEntry[];
  stats: TableStats;
  winner: number | null;
  draw: boolean;
  seq: number;
  debug?: { hands: number[][]; equips: number[][]; hints: (string | null)[]; patronKinds: string[]; board: number[] };
}

export type TableStats = { spent: number; entry: number; drinks: number; rewards: number; unclaimed: number };

export function viewFor(t: Table, you: number | null, opts: { connected?: boolean[]; debug?: boolean } = {}): TableView {
  const s = t.s;
  const reveal = s.phase === 'show' || ((s.phase === 'end' || s.phase === 'over') && s.result != null);
  const players: PlayerView[] = s.players.map((p, i) => {
    const open = i === you || (reveal && p.challenged && !p.folded && !p.out);
    return {
      name: p.name,
      cpu: p.cpu,
      chips: p.chips,
      spent: p.spent,
      folded: p.folded,
      challenged: p.challenged,
      decision: i === you ? p.decision : null,
      out: p.out,
      acted: p.acted,
      drank: p.drank,
      hand: open && p.hand.length ? [...p.hand] : null,
      equip: open ? [...p.equip] : null,
      equipCount: p.equip.length,
      fellAt: p.fellAt,
      connected: opts.connected?.[i] ?? true,
    };
  });
  const me = you != null ? s.players[you] : null;
  const v: TableView = {
    you,
    tuning: s.tuning,
    handNo: s.handNo,
    dungeons: s.tuning.dungeons,
    drinkPrice: t.drinkPrice,
    entryFee: t.entryFee,
    button: s.button,
    board: t.visible(),
    shown: s.shown,
    boardSum: t.boardSum(),
    reward: s.reward,
    street: s.street,
    turn: s.turn,
    phase: s.phase,
    showStep: s.showStep,
    equipLeft: s.equipDeck.length,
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
      equips: s.players.map((p) => [...p.equip]),
      hints: s.players.map((p) => (p.drank !== null ? s.patrons[p.drank].hint.line : null)),
      patronKinds: s.patrons.map((pt) => HINT_LABEL[pt.hint.kind]),
      board: [...s.board],
    };
  }
  return v;
}

/** ボスの始まる位置 */
export const bossAt = (g: { board: unknown[] }) => g.board.length - BOSS_SIZE;
/** 次の装備の値段（自分以外の席でも、買った枚数から分かる） */
export const nextPrice = (p: PlayerView) => equipPrice(p.equipCount);
/** 行動の場面か（全員が同時に動く） */
export const acting = (g: TableView) => g.phase === 'shop' || g.phase === 'decide';
