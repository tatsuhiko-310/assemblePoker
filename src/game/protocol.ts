// クライアント ↔ サーバーのメッセージ定義（§12-5）と、プレイヤー視点のビュー
import type { ChassisId, SlotName } from '../rules/constants';
import type { Card, ChassisCard } from '../rules/cards';
import type { Slots } from '../rules/build';
import type { LogEntry } from '../rules/battle';
import type { SlotPick } from '../rules/evaluate';

export type Seat = 0 | 1;

// ---- クライアント → サーバー ----
export type ClientMsg =
  | { type: 'join'; code: string; name: string; token: string; handCount?: number }
  | { type: 'ready' }
  | { type: 'bet'; action: 'check' | 'bet' | 'call' | 'raise' | 'fold'; amount?: number }
  | { type: 'assign'; slots: SlotPick }
  | { type: 'swap'; unitId: string; slot: SlotName; cardIndex: number }
  | { type: 'swap'; skip: true }
  | { type: 'scrap'; cardIndex: number }
  | { type: 'order'; unitIds: string[] }
  | { type: 'rematch' }
  | { type: 'ping' };

// ---- サーバー → クライアント ----
// 仕様 §12-5 の個別イベント（handStart / hole / board / phase …）は、再接続に強いよう
// 「その時点のプレイヤー視点スナップショット（state）」1種類にまとめて送る。
export type ServerMsg =
  | { type: 'state'; view: View }
  | { type: 'error'; message: string }
  | { type: 'joined'; seat: Seat; code: string }
  | { type: 'pong' };

export interface Unit {
  id: string;
  chassisId: ChassisId;
  slots: Slots;
}

export interface PublicPlayer {
  name: string;
  chips: number;
  units: Unit[];
  stockCount: number;
  connected: boolean;
  ready: boolean;
  present: boolean;
}

export type BetActionKind = 'blind' | 'check' | 'bet' | 'call' | 'raise' | 'fold' | 'shortcall';

export interface ActionRecord {
  seat: Seat;
  street: number;
  action: BetActionKind;
  /** そのアクションで投入した額 */
  amount: number;
}

export interface LegalActions {
  check: boolean;
  /** コールに必要な額（null ならコール不可） */
  call: number | null;
  /** 持ち金不足で残骸コールになる */
  shortCall: boolean;
  /** ベット／レイズで選べる「このラウンドの合計額（to）」 */
  bet: number[];
  raise: number[];
  fold: boolean;
}

export interface HandView {
  handNo: number;
  button: Seat;
  sb: number;
  bb: number;
  chassis: ChassisCard;
  /** 公開済みの場（0/3/4/5枚） */
  board: Card[];
  street: number;
  myHole: Card[];
  contrib: [number, number];
  roundContrib: [number, number];
  currentBet: number;
  toAct: Seat | null;
  shortCall: [boolean, boolean];
  actions: ActionRecord[];
  legal: LegalActions | null;
  cap: number;
}

export interface OutcomeView {
  winner: Seat | null;
  reason: 'fold' | 'showdown' | 'void';
  /** ショーダウン時のみ */
  holes?: [Card[], Card[]];
  ranks?: [{ label: string; madeIds: number[]; bestIds: number[] }, { label: string; madeIds: number[]; bestIds: number[] }];
  board: Card[];
  chassis: ChassisCard;
  shortCall: boolean;
}

export interface PrizeView {
  winner: Seat;
  mode: 'build' | 'swap';
  shortCall: boolean;
  done: boolean;
  scrapSeat: Seat | null;
  scrapDone: boolean;
  board: Card[];
  chassis: ChassisCard;
  /** 勝者のみ：プール（場5枚＋ストック）と自動提案 */
  pool?: Card[];
  boardCount?: number;
  maxFromBoard?: number;
  suggestion?: SlotPick;
  /** 公開：直近で組まれた／差し替えた機体 */
  builtUnitId?: string;
  scrappedIndex?: number;
}

export interface BattleView {
  log: LogEntry[];
  winner: Seat | 'draw';
  orders: [string[], string[]];
}

export interface HandSummary {
  handNo: number;
  winner: Seat | null;
  reason: 'fold' | 'showdown' | 'void';
  chassisId: ChassisId;
  label?: string;
}

export type Phase = 'lobby' | 'bet' | 'result' | 'prize' | 'order' | 'end';

export interface View {
  phase: Phase;
  you: Seat;
  code: string;
  handNo: number;
  handCount: number;
  serverNow: number;
  deadline: number | null;
  /** スクラップ側の締め切り（prize フェイズで並行） */
  scrapDeadline: number | null;
  players: [PublicPlayer, PublicPlayer];
  myStock: Card[];
  hand: HandView | null;
  outcome: OutcomeView | null;
  prize: PrizeView | null;
  resultReady: [boolean, boolean];
  orderSubmitted: [boolean, boolean];
  battle: BattleView | null;
  history: HandSummary[];
  rematch: [boolean, boolean];
  /** 0体救済で支給された機体があれば */
  rescued: [boolean, boolean];
}
