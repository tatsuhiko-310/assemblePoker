// カードはスートなし・数字のみ。
// ダンジョン山札：1〜5 を各4枚（20枚）。冒険者山札：6〜13 を各4枚（32枚）。
// 場は「道」4枚＋「ボス」2枚の6枚。
export const DUNGEON = { min: 1, max: 5, copies: 4 } as const;
export const ADVENTURER = { min: 6, max: 13, copies: 4 } as const;
export const PATH_BASE = 4;
export const BOSS_SIZE = 2;
/** 場の枚数 */
export const BOARD_SIZE = PATH_BASE + BOSS_SIZE;
export const HAND_SIZE = 2;
/** BET1 は 0 枚、BET2 は 3 枚、BET3 は 4 枚が公開された状態で行う */
export const SHOWN_BY_STREET = [0, 3, 4] as const;

function makeDeck(spec: { min: number; max: number; copies: number }): number[] {
  const d: number[] = [];
  for (let n = spec.min; n <= spec.max; n++) for (let i = 0; i < spec.copies; i++) d.push(n);
  return d;
}

export const dungeonDeck = () => makeDeck(DUNGEON);
export const adventurerDeck = () => makeDeck(ADVENTURER);
export const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);

/** シャッフル済みのダンジョン山札から場（道4枚＋ボス2枚）を作る */
export function dealBoard(deck: readonly number[]): number[] {
  return deck.slice(0, BOARD_SIZE);
}

/** 見せてよい場の並び（道4枚＋ボス2枚）。未公開は null */
export function visibleBoard(board: readonly number[], shown: number): (number | null)[] {
  return board.map((c, i) => (i < shown ? c : null));
}
