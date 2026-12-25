// カードはスートなし・数字のみ。
// ダンジョン山札：1〜5 を各4枚（20枚）＋トラップ2枚。冒険者山札：6〜13 を各4枚（32枚）。
// 場は「道」4枚＋「ボス」2枚。道にトラップ（0点）がめくれるたびに、道が2枚伸びる（伸びた先のトラップも同じ）。
// ボスの2枚は数字カードだけから出る。
export const DUNGEON = { min: 1, max: 5, copies: 4 } as const;
export const ADVENTURER = { min: 6, max: 13, copies: 4 } as const;
/** トラップの値（0点） */
export const TRAP = 0;
export const TRAP_COUNT = 2;
/** トラップ1枚で伸びる道の枚数 */
export const TRAP_EXTRA = 2;
export const PATH_BASE = 4;
export const BOSS_SIZE = 2;
/** トラップがない場合の場の枚数 */
export const BOARD_SIZE = PATH_BASE + BOSS_SIZE;
export const HAND_SIZE = 2;
/** BET1 は 0 枚、BET2 は 3 枚、BET3 は 4 枚が公開された状態で行う */
export const SHOWN_BY_STREET = [0, 3, 4] as const;

function makeDeck(spec: { min: number; max: number; copies: number }): number[] {
  const d: number[] = [];
  for (let n = spec.min; n <= spec.max; n++) for (let i = 0; i < spec.copies; i++) d.push(n);
  return d;
}

export const dungeonDeck = () => [...makeDeck(DUNGEON), ...Array<number>(TRAP_COUNT).fill(TRAP)];
export const adventurerDeck = () => makeDeck(ADVENTURER);
export const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);
export const isTrap = (c: number | null | undefined) => c === TRAP;

/**
 * シャッフル済みのダンジョン山札から場を作る。道（トラップで伸びる）の後ろにボス2枚を並べた列を返す。
 * ボスは道の後に残った山札から、数字カードだけを順に取る。
 */
export function dealBoard(deck: readonly number[]): number[] {
  const path: number[] = [];
  let need = PATH_BASE;
  let i = 0;
  while (path.length < need) {
    const c = deck[i++];
    path.push(c);
    if (c === TRAP) need += TRAP_EXTRA;
  }
  const boss = deck.slice(i).filter((c) => c !== TRAP).slice(0, BOSS_SIZE);
  return [...path, ...boss];
}

/** 公開済み shown 枚の時点で、卓に置かれている（表・裏を問わず）場の枚数。ボス2枚を含む */
export function placedCount(board: readonly number[], shown: number): number {
  const pathLen = board.length - BOSS_SIZE;
  let traps = 0;
  for (let i = 0; i < Math.min(shown, pathLen); i++) if (board[i] === TRAP) traps++;
  return Math.min(pathLen, PATH_BASE + traps * TRAP_EXTRA) + BOSS_SIZE;
}

/**
 * 見せてよい場の並び（道の置かれた分＋ボス2枚）。未公開は null。
 * 並び順は列そのものと同じで、道がすべて置かれていない間はボスが詰めて後ろに付く。
 */
export function visibleBoard(board: readonly number[], shown: number): (number | null)[] {
  const pathLen = board.length - BOSS_SIZE;
  const placedPath = placedCount(board, shown) - BOSS_SIZE;
  const out: (number | null)[] = [];
  for (let i = 0; i < placedPath; i++) out.push(i < shown ? board[i] : null);
  for (let k = 0; k < BOSS_SIZE; k++) out.push(pathLen + k < shown ? board[pathLen + k] : null);
  return out;
}
