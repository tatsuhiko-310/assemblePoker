// クライアント⇔サーバーのメッセージ。ソロ（ブラウザ内ホスト）も同じ形でやりとりする。
import type { Tuning } from '../rules/params';
import type { Action } from './table';
import type { TableView } from './view';

export interface Member {
  name: string;
  cpu: boolean;
  connected: boolean;
}

export interface RoomView {
  code: string;
  solo: boolean;
  stage: 'lobby' | 'game';
  members: Member[];
  /** 部屋を作った人（設定と開始ができる） */
  host: number;
  you: number;
  tuning: Tuning;
  game: TableView | null;
  /** 現在の手番の締め切り（epoch ms）。オンラインのみ */
  deadline: number | null;
  /** 次のダンジョンへ進む予定時刻 */
  nextAt: number | null;
  /** 「次へ」を押した席 */
  ready: number[];
}

export type ClientMsg =
  | { type: 'join'; name: string; token: string }
  | { type: 'tuning'; tuning: Partial<Tuning> }
  | { type: 'addCpu' }
  | { type: 'removeCpu' }
  | { type: 'start' }
  | { type: 'act'; action: Action }
  | { type: 'drink'; patron: number }
  | { type: 'next' }
  | { type: 'rematch' }
  | { type: 'ping' };

export type ServerMsg =
  | { type: 'room'; room: RoomView }
  | { type: 'error'; message: string }
  | { type: 'pong' };
