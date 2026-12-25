// 調整できる数値はすべてここに集める（仕様書「調整用パラメータ」）。
export interface Tuning {
  /** 人数（2〜5）。ソロでは自分を含む人数 */
  players: number;
  startingChips: number;
  anteBase: number;
  /** 何ハンドごとにアンティが倍になるか */
  anteInterval: number;
  /** 酒代（固定のゴールド） */
  drinkPrice: number;
  /** 残機。ショーダウンで場に届かないたびに1つ減り、0で脱落 */
  lives: number;
  /** CPU の強気度（0〜100） */
  aggression: number;
  /** 1手の持ち時間（秒）。オンラインのみ */
  actionSeconds: number;
}

export const DEFAULT_TUNING: Tuning = {
  players: 3,
  startingChips: 100,
  anteBase: 2,
  anteInterval: 5,
  drinkPrice: 5,
  lives: 3,
  aggression: 50,
  actionSeconds: 30,
};

export const TUNING_RANGE: Record<keyof Tuning, [number, number, number]> = {
  players: [2, 5, 1],
  startingChips: [50, 1000, 10],
  anteBase: [1, 20, 1],
  anteInterval: [2, 20, 1],
  drinkPrice: [0, 30, 1],
  lives: [1, 5, 1],
  aggression: [0, 100, 5],
  actionSeconds: [10, 120, 5],
};

export function clampTuning(t: Partial<Tuning> | null | undefined): Tuning {
  const out = { ...DEFAULT_TUNING };
  for (const k of Object.keys(DEFAULT_TUNING) as (keyof Tuning)[]) {
    const v = Number(t?.[k]);
    if (!Number.isFinite(v)) continue;
    const [lo, hi, step] = TUNING_RANGE[k];
    const snapped = Math.round(v / step) * step;
    out[k] = Math.min(hi, Math.max(lo, Number(snapped.toFixed(4))));
  }
  return out;
}

/** アンティ＝基準×2^floor((ハンド−1)/間隔) */
export function anteFor(handNo: number, t: Tuning): number {
  return t.anteBase * 2 ** Math.floor((Math.max(1, handNo) - 1) / t.anteInterval);
}

/** 次にアンティが上がるまでのハンド数（このハンドを含まない） */
export function handsUntilIncrease(handNo: number, t: Tuning): number {
  return t.anteInterval - ((Math.max(1, handNo) - 1) % t.anteInterval);
}

/** 演出・進行のタイミング（ミリ秒）。サーバーとソロで共通 */
export const TIMING = {
  /** ショーダウン：手札公開→5枚目→6枚目の間 */
  showStepMs: 1800,
  /** 全員オールイン時、場をめくる間 */
  runoutMs: 1200,
  /** ハンド終了から次のハンドまで（全員が「次へ」を押せば即座に進む） */
  handEndMs: 12000,
  /** CPU の考える時間 */
  cpuMinMs: 700,
  cpuMaxMs: 1600,
  /** 切断中のプレイヤーの持ち時間 */
  disconnectedActionMs: 6000,
};

export const ROOM = {
  codeLength: 4,
  codeChars: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  createRetries: 10,
  /** 待合室で切断したまま席を保つ時間 */
  lobbyDropMs: 60000,
  /** 誰も接続していない部屋・終了した部屋を破棄するまで */
  disposeMs: 30 * 60000,
  maxNameLength: 12,
};
