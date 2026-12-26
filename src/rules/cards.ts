// カードの定義。
// ダンジョン山札：魔物 1〜5 × 属性4種（獣・不死・竜・魔）＝20枚。カードは「属性×10＋数字」の整数で表す（例：竜の3＝23）。
// 冒険者山札：5〜12 を各4枚（32枚）。手札は2枚。
// 装備山札：武器 +1〜+4（14枚）と、属性ごとの護符（各2枚・8枚）。護符はその属性のいちばん強い魔物を1枚無効にする。
//   装備は「武器＝数字そのもの（1〜4）」「護符＝20＋属性（20〜23）」の整数で表す。

export const ATTR_COUNT = 4;
/** 属性の1文字表記（カードの印） */
export const ATTR_MARK = ['獣', '屍', '竜', '魔'] as const;
/** 属性の名前 */
export const ATTR_NAME = ['獣', '不死', '竜', '魔'] as const;

export const DUNGEON = { min: 1, max: 5 } as const;
export const ADVENTURER = { min: 5, max: 12, copies: 4 } as const;
export const HAND_SIZE = 2;
/** ダンジョンの規模（枚数）と報酬 */
export const DUNGEON_SIZES = [4, 5, 6, 7] as const;
export const REWARD: Record<number, number> = { 4: 10, 5: 16, 6: 24, 7: 34 };
/** 最後まで伏せておく枚数（ボス） */
export const BOSS_SIZE = 2;
/** 1回目の買い物の時点で伏せている枚数（ボス2枚＋途中で開く1枚） */
export const HIDDEN_AT_START = 3;

export const WEAPONS = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4] as const;
export const CHARMS_PER_ATTR = 2;
const CHARM_BASE = 20;

export const dVal = (c: number) => c % 10;
export const dAttr = (c: number) => Math.floor(c / 10);
export const dCard = (attr: number, v: number) => attr * 10 + v;

export const isCharm = (e: number) => e >= CHARM_BASE;
export const charmAttr = (e: number) => e - CHARM_BASE;
export const charm = (attr: number) => CHARM_BASE + attr;

/** n 枚買ったあと、次の1枚の値段（1枚目 3、2枚目 5、3枚目 7…） */
export const equipPrice = (bought: number) => 2 * bought + 3;

export function dungeonDeck(): number[] {
  const d: number[] = [];
  for (let a = 0; a < ATTR_COUNT; a++) for (let v = DUNGEON.min; v <= DUNGEON.max; v++) d.push(dCard(a, v));
  return d;
}

export function adventurerDeck(): number[] {
  const d: number[] = [];
  for (let n = ADVENTURER.min; n <= ADVENTURER.max; n++) for (let i = 0; i < ADVENTURER.copies; i++) d.push(n);
  return d;
}

export function equipDeck(): number[] {
  const d: number[] = [...WEAPONS];
  for (let a = 0; a < ATTR_COUNT; a++) for (let i = 0; i < CHARMS_PER_ATTR; i++) d.push(charm(a));
  return d;
}

export const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);

/** 装備の攻撃力（武器の合計） */
export const weaponSum = (equip: readonly number[]) => sum(equip.filter((e) => !isCharm(e)));

/**
 * 護符で無効になる魔物の位置。dungeon は見えている分だけでよい（null は飛ばす）。
 * 護符1枚につき、その属性で まだ無効になっていない いちばん強い魔物を1枚消す。
 */
export function killedBy(equip: readonly number[], dungeon: readonly (number | null)[]): number[] {
  const killed: number[] = [];
  for (const e of equip) {
    if (!isCharm(e)) continue;
    const a = charmAttr(e);
    let best = -1;
    dungeon.forEach((c, i) => {
      if (c == null || dAttr(c) !== a || killed.includes(i)) return;
      if (best < 0 || dVal(c) > dVal(dungeon[best]!)) best = i;
    });
    if (best >= 0) killed.push(best);
  }
  return killed;
}

/** 無効化したあとのダンジョンの強さ */
export function dungeonPower(dungeon: readonly (number | null)[], killed: readonly number[] = []): number {
  let s = 0;
  dungeon.forEach((c, i) => {
    if (c != null && !killed.includes(i)) s += dVal(c);
  });
  return s;
}

/** 踏破の値＝手札＋武器 −（無効化後のダンジョンの強さ）。0 以上なら踏破 */
export function margin(hand: readonly number[], equip: readonly number[], dungeon: readonly (number | null)[]): number {
  return sum(hand) + weaponSum(equip) - dungeonPower(dungeon, killedBy(equip, dungeon));
}

/** 見せてよいダンジョンの並び。未公開は null */
export function visibleBoard(board: readonly number[], shown: number): (number | null)[] {
  return board.map((c, i) => (i < shown ? c : null));
}

/** 装備の表記（+3 / 竜の護符） */
export const equipLabel = (e: number) => (isCharm(e) ? `${ATTR_NAME[charmAttr(e)]}の護符` : `武器+${e}`);
