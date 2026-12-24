// 酒場の客と、伏せた2枚（b1, b2、合計 B）についてのヒント。
// 客の名前は中身を示さない。4種のヒントは毎ハンド客に割り当て直す。
import type { RandomFn } from './random';
import { DUNGEON } from './cards';

export type HintKind = 'exact' | 'rough' | 'band' | 'liar';
export const HINT_KINDS: HintKind[] = ['exact', 'rough', 'band', 'liar'];
export const PATRON_NAMES = ['赤ら顔の男', '隅の女', '痩せた吟遊詩人', '樽のそばの老人'];
export const HINT_LABEL: Record<HintKind, string> = {
  exact: '正確（片方の数字）',
  rough: '大まか（合計6以上か）',
  band: '幅（合計を含む幅3）',
  liar: '嘘つき（2割で外れ）',
};

export interface Hint {
  kind: HintKind;
  /** exact / liar：言った数字 */
  value?: number;
  /** rough：B ≥ 6 か */
  high?: boolean;
  /** band：B の範囲 */
  lo?: number;
  hi?: number;
  line: string;
}

const B_MIN = DUNGEON.min * 2;
const B_MAX = DUNGEON.max * 2;

/** 幅ヒントの下端。B−offset を、範囲が 2〜10 に収まるようにずらす */
function bandLow(B: number, offset: number): number {
  return Math.min(B_MAX - 2, Math.max(B_MIN, B - offset));
}

export function makeHint(kind: HintKind, b1: number, b2: number, rand: RandomFn, liarRate: number): Hint {
  const B = b1 + b2;
  switch (kind) {
    case 'exact': {
      const value = rand() < 0.5 ? b1 : b2;
      return { kind, value, line: `奥にいるのは ${value} だ。この目で見た` };
    }
    case 'rough': {
      const high = B >= 6;
      return { kind, high, line: high ? '荒れてるぞ、今年は' : '大したことはねえよ' };
    }
    case 'band': {
      // 幅3の範囲。B が範囲のどこにあるかはランダム（中央固定だと B が分かってしまう）
      const lo = bandLow(B, Math.floor(rand() * 3));
      return { kind, lo, hi: lo + 2, line: `合わせて ${lo} から ${lo + 2} ってとこだろう` };
    }
    case 'liar': {
      let value = rand() < 0.5 ? b1 : b2;
      if (rand() < liarRate) {
        const others: number[] = [];
        for (let n = DUNGEON.min; n <= DUNGEON.max; n++) if (n !== value) others.push(n);
        value = others[Math.floor(rand() * others.length)];
      }
      return { kind, value, line: `${value} だよ、${value}。間違いねえ` };
    }
  }
}

/**
 * 伏せた2枚が (a, b) だったとき、このヒントが出る確率（比例でよい）。
 * 共倒れ率や CPU の判断で、場の分布をヒントで条件づけるのに使う。
 */
export function hintLikelihood(h: Hint, a: number, b: number, liarRate: number): number {
  const B = a + b;
  switch (h.kind) {
    case 'exact':
      return ((a === h.value ? 1 : 0) + (b === h.value ? 1 : 0)) / 2;
    case 'rough':
      return (B >= 6) === h.high ? 1 : 0;
    case 'band': {
      let n = 0;
      for (let k = 0; k < 3; k++) if (bandLow(B, k) === h.lo) n++;
      return n / 3;
    }
    case 'liar': {
      const n = DUNGEON.max - DUNGEON.min;
      const truth = ((a === h.value ? 1 : 0) + (b === h.value ? 1 : 0)) / 2;
      const lie = ((a !== h.value ? 1 : 0) + (b !== h.value ? 1 : 0)) / 2 / n;
      return (1 - liarRate) * truth + liarRate * lie;
    }
  }
}
