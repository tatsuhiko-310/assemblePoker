// 数値はすべてここに集約する。仕様書は数値を決めていないため、以下は仮の初期値。
// 「調整可能パラメータ」の節にある項目は Tuning としてスライダーで振れるようにしてある。

/** 4つのステータス：機動・火力・体力・軽減 */
export interface Stats {
  mob: number;
  fire: number;
  hp: number;
  red: number;
}

export const ZERO: Stats = { mob: 0, fire: 0, hp: 0, red: 0 };

export const STAT_LABEL: Record<keyof Stats, string> = { mob: '機動', fire: '火力', hp: '体力', red: '軽減' };

export type Tendency = 'light' | 'standard' | 'heavy';
export const TENDENCY_LABEL: Record<Tendency, string> = { light: '軽量', standard: '標準', heavy: '重装' };

/** 素体のベース値（ベース傾向ごと） */
export const BASE: Record<Tendency, Stats> = {
  light: { mob: 14, fire: 7, hp: 70, red: 0 },
  standard: { mob: 11, fire: 9, hp: 90, red: 1 },
  heavy: { mob: 8, fire: 11, hp: 115, red: 2 },
};

/** 装備1枚の加算値。A=高機動型 B=高火力型（装甲は B=高体力高軽減） */
export const PART_VALUES = {
  // A型と B型ではっきり性格が分かれるように振り切る（B型の武装・装甲は機動が下がる）
  rarm: { A: { mob: 6, fire: 2, hp: 0, red: 0 }, B: { mob: -1, fire: 7, hp: 0, red: 0 } },
  larm: { A: { mob: 6, fire: 2, hp: 0, red: 0 }, B: { mob: -1, fire: 7, hp: 0, red: 0 } },
  engine: { A: { mob: 8, fire: 0, hp: 0, red: 0 }, B: { mob: 0, fire: 5, hp: 5, red: 0 } },
  armor: { A: { mob: 4, fire: 0, hp: 20, red: 1 }, B: { mob: -2, fire: 0, hp: 45, red: 4 } },
  core: { mob: 2, fire: 2, hp: 12, red: 1 },
} as const;

/**
 * ボーナスの加算値（倍率はスライダー）。
 * 出やすさに応じて強さを決める：7枚（手札2＋場5）での成立確率 p に対し、
 * 評価値で およそ 5 × log2(1/p) になるように置いた（コメントの % は成立確率、[ ] は評価値）。
 */
export const BONUS_VALUES = {
  /** B_c 部位コンプリート：コア以外の4部位 48.8% [5] */
  complete: { mob: 1, fire: 2, hp: 10, red: 0 },
  /** B_s スート統一（適正スート以外）：装備がすべて同じスートで3枚 約46%（揃えると2枠空く）[7]／4枚 約2.3% [27] */
  suit: {
    3: { mob: 2, fire: 2, hp: 20, red: 0 },
    4: { mob: 6, fire: 8, hp: 50, red: 2 },
  },
  /** B_f 適正：素体のスートの装備枚数で段階が上がる（1枚ごとの加算ではない） */
  affinity: {
    /** 1枚以上 89.4% [1] */
    1: { mob: 0, fire: 0, hp: 10, red: 0 },
    /** 2枚以上 53.6% [4.5] */
    2: { mob: 1, fire: 2, hp: 5, red: 0 },
    /** 3枚以上 16.5% [13] */
    3: { mob: 3, fire: 4, hp: 20, red: 1 },
    /** 4枚（コア込み）2.1% [28] */
    4: { mob: 6, fire: 8, hp: 60, red: 2 },
    /** 適正コンプ：右腕・左腕・エンジン・装甲がすべて適正スート 0.78% [35] */
    comp: { mob: 7, fire: 10, hp: 70, red: 3 },
    /** 適正フルコンプ：コアも含めて5枠すべて適正スート 0.078% [52] */
    full: { mob: 11, fire: 15, hp: 105, red: 4 },
  },
} as const;

export type AffinityTier = 0 | 1 | 2 | 3 | 4 | 'comp' | 'full';
export const AFFINITY_TIER_LABEL: Record<Exclude<AffinityTier, 0>, string> = {
  1: '適正 1',
  2: '適正 2',
  3: '適正 3',
  4: '適正 4',
  comp: '適正コンプ',
  full: '適正フルコンプ',
};

/** 自動組み立ての評価値 = Σ ステータス × 重み（加算式なので最大値は一意） */
export const RATING_WEIGHT: Stats = { mob: 1, fire: 1.5, hp: 0.1, red: 2 };

export interface Tuning {
  /** 素体ベース値の倍率（ベース ÷ 装備の比率を動かす） */
  baseScale: number;
  /** 初期持ち点（BB は固定 200 なので 4000 = 20BB） */
  startingChips: number;
  sb: number;
  bb: number;
  /** 軽減値の大きさ（装甲・ベース・ボーナスの軽減すべてに掛かる） */
  reductionScale: number;
  completeBonus: number;
  suitBonus: number;
  /** B_f 適正ボーナスの倍率 */
  affinity: number;
  /** 機動 → ATB ゲージ速度（%/秒 = 機動 × 係数） */
  gaugeCoef: number;
  /** A型（高機動）と B型（高火力）の差：両者の平均からの差分の倍率。0 で同じ性能 */
  kindSpread: number;
  /** 軽量 / 標準 / 重装のベース差（標準からの差分の倍率） */
  tendencySpread: number;
  /** 同格時の揺らぎ幅（行動間隔に ±この割合） */
  tieJitter: number;
  handCount: number;
  /** スート統一ボーナスに必要な最少枚数 */
  suitMinCards: number;
  /** ダメージの下限（無攻撃を起こさない） */
  minDamage: number;
  /** 戦闘の打ち切り秒数（体力割合で判定） */
  battleTimeLimit: number;
}

export const DEFAULT_TUNING: Tuning = {
  baseScale: 1,
  startingChips: 4000,
  sb: 100,
  bb: 200,
  reductionScale: 1,
  completeBonus: 1,
  suitBonus: 1,
  affinity: 1,
  gaugeCoef: 8,
  kindSpread: 1,
  tendencySpread: 1,
  tieJitter: 0.03,
  handCount: 10,
  suitMinCards: 3,
  minDamage: 1,
  battleTimeLimit: 120,
};

export interface SliderDef {
  key: keyof Tuning;
  label: string;
  priority: '高' | '中' | '低';
  min: number;
  max: number;
  step: number;
  note: string;
}

/** 仕様書「調整可能パラメータ」の表 */
export const SLIDERS: SliderDef[] = [
  { key: 'baseScale', label: '素体ベース値の倍率', priority: '高', min: 0.3, max: 2, step: 0.05, note: '強いと「どうせ同じ」、弱いと実質ペナルティ' },
  { key: 'startingChips', label: '初期持ち点（BB 200）', priority: '高', min: 1000, max: 20000, step: 200, note: '高いほど降りて待つのが最適解になる' },
  { key: 'reductionScale', label: '軽減値の大きさ', priority: '高', min: 0, max: 3, step: 0.1, note: '機動型と火力型の釣り合い' },
  { key: 'completeBonus', label: 'B_c コンプリートボーナス', priority: '中', min: 0, max: 3, step: 0.1, note: '約49%で出る役の価値（既定は評価値+5）' },
  { key: 'suitBonus', label: 'B_s スート統一ボーナス', priority: '中', min: 0, max: 3, step: 0.1, note: '適正スート以外で装備をすべて同じスートに（3枚／4枚の2段階）' },
  { key: 'affinity', label: 'B_f 適正ボーナス', priority: '中', min: 0, max: 3, step: 0.1, note: '適正スートの装備枚数で段階的に上がる（1〜4枚・適正コンプ・フルコンプ）' },
  { key: 'gaugeCoef', label: '機動 → ゲージ速度', priority: '中', min: 2, max: 20, step: 0.5, note: '戦闘の尺とテンポ' },
  { key: 'kindSpread', label: 'A型／B型の性能差', priority: '中', min: 0, max: 2, step: 0.1, note: '機体の性格（速い・重火力・硬い）の分かれ方' },
  { key: 'tendencySpread', label: '軽量/標準/重装のベース差', priority: '低', min: 0, max: 2.5, step: 0.1, note: '回ごとの戦闘の雰囲気' },
  { key: 'tieJitter', label: '同格時の揺らぎ幅', priority: '低', min: 0.005, max: 0.2, step: 0.005, note: '引き分けの決着のつき方' },
  { key: 'handCount', label: '1ゲームのハンド数', priority: '低', min: 3, max: 20, step: 1, note: '1プレイの長さ' },
];

export function addStats(a: Stats, b: Stats, k = 1): Stats {
  return { mob: a.mob + b.mob * k, fire: a.fire + b.fire * k, hp: a.hp + b.hp * k, red: a.red + b.red * k };
}

export function rating(s: Stats): number {
  return s.mob * RATING_WEIGHT.mob + s.fire * RATING_WEIGHT.fire + s.hp * RATING_WEIGHT.hp + s.red * RATING_WEIGHT.red;
}
