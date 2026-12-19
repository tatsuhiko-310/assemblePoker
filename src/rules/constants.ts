// 仕様書 §13 バランス定数テーブル。唯一の真実の源。
// ロジック側に数値リテラルを散らさず、バランス調整はこのファイルの書き換えだけで完結させる。

export const BALANCE = {
  // ---- 試合 ----
  match: {
    startingChips: 20000,
    handCount: 6, // 5 / 6 / 8 から選択可
    handCountOptions: [5, 6, 8],
    maxUnits: 3,
    blinds: [
      // handNo は 1 始まり
      { fromHand: 1, sb: 300, bb: 600 },
      { fromHand: 4, sb: 600, bb: 1200 },
    ],
    betMultipliers: [1, 2, 4], // BB の何倍を賭けられるか
    maxRaisesPerRound: 1,
    maxContributionPerHand: 5000, // 1ハンドの投入上限（ブラインド込み）
    scrapOnShowdownLoss: 1, // ショーダウン敗者が場から取れる枚数
    shortCallPrize: { chassis: true, equipment: 1 }, // 残骸コールで勝った場合の賞品
    stockLimit: null, // ストック上限なし（平均3.4枚しか溜まらない）
    fullRosterSwapSlots: 1, // 3体保有時に勝った場合に差し替えられるスロット数
    rescueChassis: 'junk', // 0体のまま終えた場合に支給する素体（§17 #6）
  },

  // ---- 重量 → 挙動 ----
  weight: {
    minTotal: 1, // 軽量化シャーシで 0 以下になる場合のクランプ
    intervalBase: 150, // 行動間隔 = (base + W) / divisor
    intervalDivisor: 250,
    avoidZeroAt: 570, // 回避率 = (avoidZeroAt - W) / avoidDivisor
    avoidDivisor: 6,
    avoidCap: 80, // ％
    categories: [
      // 表示名のみ。計算には使わない
      { max: 150, name: '超軽量' },
      { max: 250, name: '軽量' },
      { max: 400, name: '中量' },
      { max: 550, name: '重量' },
      { max: Infinity, name: '超重量' },
    ],
    // UI の警告：軽量機（この総重量）の何倍の行動間隔になったら警告するか
    warnReferenceWeight: 100,
    warnIntervalRatio: 1.8,
  },

  // ---- 武器系統 ----
  weapons: {
    assault: { attr: 'phys', slot: 'arm', weightPerMk: 5, powerPerMk: 3.6, baseHit: 0.7, reload: null },
    ballista: { attr: 'phys', slot: 'shoulder', weightPerMk: 9, powerPerMk: 7.5, baseHit: 0.7, reload: 3.8 },
    beam: { attr: 'engy', slot: 'arm', weightPerMk: 4, powerPerMk: 2.2, baseHit: 1.0, reload: null },
    cannon: { attr: 'engy', slot: 'shoulder', weightPerMk: 8, powerPerMk: 4.8, baseHit: 1.0, reload: 3.6 },
  },

  // ---- 武器適正 ----
  aptitude: { x: 0.4, tri: 0.7, maru: 1.0, circ: 1.3 }, // ✕ △ ◯ ◎

  // ---- 耐性 ----
  resist: { base: 0.2, coreBonus: 0.15, cap: 0.5 },

  // ---- 素体 ----
  // engy / phys は 0=✕ 1=△ 2=◯ 3=◎
  chassis: [
    { id: 'falcon', name: 'ファルコン', frameWeight: 85, hp: 175, engy: 3, phys: 1, resist: 'phys', copies: 3, note: '最軽量。同じ装備でも一番速く動ける' },
    { id: 'raptor', name: 'ラプター', frameWeight: 95, hp: 185, engy: 0, phys: 3, resist: 'engy', copies: 3, note: '軽量だが物理専用。エネ装備は腐る' },
    { id: 'arc', name: 'アーク', frameWeight: 145, hp: 200, engy: 3, phys: 0, resist: 'phys', copies: 3, note: '軽めの中量。カノンを積めれば化ける' },
    { id: 'sentinel', name: 'センチネル', frameWeight: 160, hp: 215, engy: 2, phys: 2, resist: 'phys', copies: 3, note: '万能型。何を積んでも形になる' },
    { id: 'vulcan', name: 'ヴァルカン', frameWeight: 180, hp: 225, engy: 1, phys: 3, resist: 'engy', copies: 3, note: '物理特化の中量。バリスタと噛み合う' },
    { id: 'behemoth', name: 'ベヒモス', frameWeight: 265, hp: 270, engy: 3, phys: 1, resist: 'phys', copies: 3, note: '重装エネ。必中の高火力を支える' },
    { id: 'titan', name: 'タイタン', frameWeight: 290, hp: 285, engy: 2, phys: 3, resist: 'engy', copies: 3, note: '最重量。バリスタ2門の砲台' },
    { id: 'junk', name: 'ジャンクフレーム', frameWeight: 195, hp: 175, engy: 1, phys: 1, resist: 'phys', copies: 4, note: '重いのにHPが低く適正も低いハズレ枠' },
  ],

  // ---- コア装備（絵札）----
  // suitColor: 'blue'=物理系(♠♣相当) / 'red'=エネ系(♥♦相当)
  cores: {
    J: {
      blue: { effect: 'aptPhysUp', value: 1, name: '物理演算チップ', desc: '物理適正 +1段階' },
      red: { effect: 'aptEngyUp', value: 1, name: 'エネルギー変換器', desc: 'エネ適正 +1段階' },
    },
    Q: {
      blue: { effect: 'physHitUp', value: 0.15, name: '反動制御装置', desc: '物理の命中率 +15%' },
      red: { effect: 'weightDown', value: 60, name: '軽量化シャーシ', desc: '総重量 −60' },
    },
    K: {
      blue: { effect: 'physResUp', value: 0.15, name: '複合装甲', desc: '物理耐性 +15%' },
      red: { effect: 'engyResUp', value: 0.15, name: '電磁シールド', desc: 'エネ耐性 +15%' },
    },
  },

  // ---- 戦闘 ----
  battle: {
    tickSeconds: 1 / 60,
    timeLimitSeconds: 120,
    healBetweenRounds: 0.4, // 勝ち残った機体が次の相手の前に回復する割合
    firingOrder: ['larm', 'rarm', 'lshoulder', 'rshoulder'],
    minHitChance: 0.01, // 掛け算の結果がこれを下回らないようにする
  },

  // ---- 評価用の仮想標準敵（§13-5）----
  dummyTarget: { avoid: 0.4, physResist: 0.1, engyResist: 0.1, hp: 220 },

  // ---- 制限時間（秒）----
  timeouts: { bet: 30, equip: 60, swap: 30, scrap: 20, order: 60, handResult: 15, reconnect: 60 },

  // ---- ルーム ----
  room: {
    codeChars: '23456789ABCDEFGHJKMNPQRSTUVWXYZ',
    codeLength: 4,
    createRetries: 10,
    disposeAfterEndMinutes: 30,
    reserveMinutes: 10,
  },
} as const;

export type Balance = typeof BALANCE;
export type WeaponKind = keyof typeof BALANCE.weapons;
export type Attr = 'phys' | 'engy';
export type SlotType = 'arm' | 'shoulder' | 'core';
export type SlotName = 'larm' | 'rarm' | 'lshoulder' | 'rshoulder' | 'core';
export const SLOT_NAMES: readonly SlotName[] = ['larm', 'rarm', 'lshoulder', 'rshoulder', 'core'];
export const SLOT_TYPE: Record<SlotName, SlotType> = {
  larm: 'arm',
  rarm: 'arm',
  lshoulder: 'shoulder',
  rshoulder: 'shoulder',
  core: 'core',
};
export const SLOT_LABEL: Record<SlotName, string> = {
  larm: '左腕',
  rarm: '右腕',
  lshoulder: '左肩',
  rshoulder: '右肩',
  core: 'コア',
};
export type ChassisDef = (typeof BALANCE.chassis)[number];
export type ChassisId = ChassisDef['id'];
export type CoreEffect = 'aptPhysUp' | 'aptEngyUp' | 'physHitUp' | 'weightDown' | 'physResUp' | 'engyResUp';
