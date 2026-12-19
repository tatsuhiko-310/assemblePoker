// 決定論的な擬似乱数（mulberry32）。rules/ は乱数を「生成」せず、
// シードから導出したこの乱数列を引数で受け取る（§15-1）。
export type RandomFn = () => number;

export interface Rng {
  next: RandomFn;
  /** 現在の内部状態（保存・復元用） */
  readonly state: number;
}

export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  return {
    next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    get state() {
      return s;
    },
  };
}

export function shuffle<T>(arr: T[], rand: RandomFn): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
