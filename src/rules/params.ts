// 調整できる数値はすべてここに集める（仕様書「調整用パラメータ」）。
export interface Tuning {
  /** 人数（2〜5）。ソロでは自分を含む人数 */
  players: number;
  /** 初期コイン */
  startingChips: number;
  /** 何ダンジョンで終わるか */
  dungeons: number;
  /** 挑むときの入場料 */
  entryFee: number;
  /** 酒代（固定のコイン） */
  drinkPrice: number;
  /** CPU の強気度（0〜100） */
  aggression: number;
  /** 1手の持ち時間（秒）。オンラインのみ */
  actionSeconds: number;
}

export const DEFAULT_TUNING: Tuning = {
  players: 3,
  startingChips: 40,
  dungeons: 8,
  entryFee: 2,
  drinkPrice: 3,
  aggression: 50,
  actionSeconds: 30,
};

export const TUNING_RANGE: Record<keyof Tuning, [number, number, number]> = {
  players: [2, 5, 1],
  startingChips: [20, 200, 5],
  dungeons: [3, 20, 1],
  entryFee: [0, 10, 1],
  drinkPrice: [0, 10, 1],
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

/** 演出・進行のタイミング（ミリ秒）。サーバーとソロで共通 */
export const TIMING = {
  /** 踏破：手札公開→伏せ札を1枚ずつめくる間 */
  showStepMs: 1600,
  /** ダンジョン終了から次のダンジョンまで（全員が「次へ」を押せば即座に進む） */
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
