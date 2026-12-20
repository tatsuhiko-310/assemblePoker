// 表示用の部品
import { type Card, type Chassis, PART_LABEL, SUIT_MAKER, SUIT_MARK, affinityText, kindLabel } from '../rules/cards';
import { type Build, partValue } from '../rules/build';
import { AFFINITY_TIER_LABEL, STAT_LABEL, type Stats, TENDENCY_LABEL } from '../rules/params';
import { SUIT_COLOR } from './robot';

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const fmt = (n: number) => Math.round(n).toLocaleString('ja-JP');
export const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

const SHORT: Record<string, string> = { rarm: '右武', larm: '左武', engine: 'エンジン', armor: '装甲', core: 'コア' };

function addsText(c: Card): string {
  const v = partValue(c);
  return (Object.keys(STAT_LABEL) as (keyof Stats)[])
    .filter((k) => v[k])
    .map((k) => `${STAT_LABEL[k].slice(0, 1)}${v[k] > 0 ? '+' : '−'}${num(Math.abs(v[k]))}`)
    .join(' ');
}

/** パーツカード。数字（ランク）は持たない：スート・部位・型だけ */
export function cardHtml(c: Card, o: { cls?: string; big?: boolean; aff?: boolean } = {}): string {
  const ng = c.part === 'core' && o.aff === false;
  return `<div class="pc ${o.big ? 'big' : ''} ${c.part} k${c.kind} ${ng ? 'ng' : ''} ${o.cls ?? ''}" style="--sc:${SUIT_COLOR[c.suit]}" title="${esc(SUIT_MAKER[c.suit])} ${esc(PART_LABEL[c.part])}">
    <div class="pt"><b>${SUIT_MARK[c.suit]}</b>${o.aff ? '<i class="aff">適</i>' : ''}</div>
    <div class="pp">${SHORT[c.part]}</div>
    <div class="pk">${esc(kindLabel(c))}</div>
    ${o.big ? `<div class="pa">${addsText(c)}</div>` : ''}${ng ? '<div class="ngm">組込不可</div>' : ''}</div>`;
}

export function backHtml(): string {
  return `<div class="pc back"></div>`;
}

export function chassisHtml(ch: Chassis, cls = ''): string {
  return `<div class="chs ${ch.tendency} ${cls}">
    <div class="code">${esc(ch.code)}</div>
    <div class="cn">${esc(ch.name)}</div>
    <div class="ca">${esc(affinityText(ch))}<b class="bz big">適正ボーナス</b></div>
    <div class="ct">ベース傾向：${TENDENCY_LABEL[ch.tendency]}</div></div>`;
}

/** 素体の小さな札（席や戦闘で使う） */
export function chassisTag(ch: Chassis): string {
  return `<span class="chtag ${ch.tendency}" style="--sc:${SUIT_COLOR[ch.suit]}" title="${esc(ch.name)}"><b>${SUIT_MARK[ch.suit]}</b>${esc(ch.code)} ${TENDENCY_LABEL[ch.tendency]}</span>`;
}

export function statsLine(s: Stats): string {
  return `<span class="sl"><em>機</em>${num(s.mob)}</span><span class="sl"><em>火</em>${num(s.fire)}</span><span class="sl"><em>体</em>${num(s.hp)}</span><span class="sl"><em>軽</em>${num(s.red)}</span>`;
}

export function bonusBadges(b: Build): string {
  const out: string[] = [];
  if (b.complete) out.push('<span class="bd comp">部位コンプリート</span>');
  if (b.suit) out.push(`<span class="bd suit">スート統一 ${SUIT_MARK[b.cards[0].suit]}${b.cards.length}</span>`);
  if (b.affinityTier !== 0) out.push(`<span class="bd aff ${typeof b.affinityTier === 'string' ? 'big' : ''}">${AFFINITY_TIER_LABEL[b.affinityTier]}</span>`);
  return out.join('');
}

/** 計算の内訳（S = ベース + 装備 + B_c + B_s + B_f） */
export function breakdownHtml(b: Build): string {
  const rows: [string, Stats][] = [
    ['ベース', b.base],
    ['装備', b.parts],
    ['B_c', b.bonus.complete],
    ['B_s', b.bonus.suit],
    ['B_f', b.bonus.affinity],
    ['合計', b.stats],
  ];
  const keys = Object.keys(STAT_LABEL) as (keyof Stats)[];
  return `<div class="scroll"><table class="bk"><thead><tr><th></th>${keys.map((k) => `<th>${STAT_LABEL[k]}</th>`).join('')}</tr></thead><tbody>${rows
    .map(([l, s]) => `<tr class="${l === '合計' ? 'sum' : ''}"><td>${l}</td>${keys.map((k) => `<td>${s[k] ? num(s[k]) : '—'}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

export const HELP_HTML = `
<h2>遊び方</h2>
<p>手札2枚と場の共有カード5枚、計7枚から最大5枚を自動で選んでロボットを組み上げ、ショーダウンに残った全員の機体が<b>ATB戦闘</b>で戦います。最後まで残った機体の持ち主がポットを獲得します。</p>
<ul>
<li>進行はテキサスホールデムと同じ：プリフロップ → フロップ3枚 → ターン1枚 → リバー1枚。</li>
<li>素体はハンドごとに<b>1人1枚ずつ</b>配られ、全員に公開されます（席の横の札）。同じ場のカードでも、素体のスートと重さが違うので組み上がる機体が変わります。</li>
<li>全員が降りて1人だけ残ったら、戦闘なしでポット獲得。</li>
<li>10ハンドでチップ最多の人が勝ち。チップが0になると脱落。</li>
</ul>
<h3>パーツ（36枚）</h3>
<p>各スート9枚 × 4スート。カードに数字はありません。右武装・左武装・エンジン・装甲は「高機動」と「低機動・高火力（装甲は高体力高軽減）」の2種、コアは各スート1枚。</p>
<p><b>コアは素体と同じスートのものしか組み込めません。</b>スートの違うコアは「組込不可」と表示され、組み立てに使われません。</p>
<p>右武装・左武装・エンジン・装甲はプール全体で<b>8枚</b>ずつ、コアは4枚（使えるのは素体と同じスートの1枚だけ）。見えていない残り枚数から「あと1枚が来るか」を読めます。</p>
<h3>枠のルール</h3>
<ul><li>5枠（右腕・左腕・エンジン・装甲・コア）。同じ部位は1つまで。</li>
<li>A型（高機動）と B型（高火力・装甲は高体力高軽減）は性格がはっきり分かれます。B型の武装と装甲は機動が下がります。</li>
<li>装備が足りない部位は素体の素の性能のまま。装備ゼロでも普通に戦う。</li></ul>
<h3>性能はすべて足し算</h3>
<p>ステータス ＝ 素体ベース ＋ 装備 ＋ B_c（部位コンプリート：右腕・左腕・エンジン・装甲の4部位が揃う。コアは不要）＋ B_s（スート統一：適正スート以外で、装備が全部同じスート。3枚／4枚）＋ B_f（適正：素体と同じスートの装備枚数で段階的に上がる）</p>
<h3>役の強さは出やすさで決まる</h3>
<p>手札2＋場5の7枚で成立する確率が低い役ほど、ボーナスが大きくなります。</p>
<div class="scroll"><table><tr><th>役</th><th>成立確率</th></tr><tr><td>適正 1枚</td><td>89%</td></tr><tr><td>適正 2枚</td><td>54%</td></tr><tr><td>部位コンプ（スート関係なし）</td><td>49%</td></tr><tr><td>適正 3枚</td><td>17%</td></tr><tr><td>適正 4枚</td><td>2.1%</td></tr><tr><td>適正コンプ（コア以外の4部位がすべて適正）</td><td>0.78%</td></tr><tr><td>適正フルコンプ（5枠すべて適正）</td><td>0.078%</td></tr></table></div>
<ul><li>機動：ATBゲージの溜まる速さ／火力：1回のダメージ／体力：耐久／軽減：被ダメージから固定で引く</li>
<li>ダメージ ＝ 火力 − 軽減。戦闘に命中率やクリティカルはなく、カードを開いた時点で勝敗は決まっています（3人以上のときの狙う相手だけはランダム）。</li></ul>
<h3>スート＝規格メーカー</h3>
<p>♠ 軍用規格 ／ ♥ 民生規格 ／ ♦ 競技規格 ／ ♣ 重工規格</p>`;

const SLOT_ORDER: { key: string; part: Card['part']; label: string; no: number }[] = [
  { key: 'armor', part: 'armor', label: '装甲', no: 1 },
  { key: 'rarm', part: 'rarm', label: '右腕', no: 2 },
  { key: 'larm', part: 'larm', label: '左腕', no: 3 },
  { key: 'engine', part: 'engine', label: 'エンジン', no: 4 },
  { key: 'core1', part: 'core', label: 'コア', no: 5 },
  { key: 'core2', part: 'core', label: 'コア', no: 5 },
];

/**
 * 部位ごとの定位置にカードを置く（機体の形）
 *     ［装甲］
 *  ［右腕］［左腕］
 * ［エンジン］ ［コア］［コア］
 * 同じ部位が複数あるときは同じ枠に重ねる（コアは2枠に振り分け）
 */
export function partLayoutHtml(cards: Card[], opt: (c: Card) => { cls?: string; aff?: boolean }, hidden = 0): string {
  const slots: Record<string, Card[]> = {};
  let coreN = 0;
  for (const c of cards) {
    const key = c.part === 'core' ? (coreN++ % 2 === 0 ? 'core1' : 'core2') : c.part;
    (slots[key] ??= []).push(c);
  }
  const cell = (s: (typeof SLOT_ORDER)[number]) => {
    const list = slots[s.key] ?? [];
    const inner = list.length
      ? list.map((c, k) => cardHtml(c, { ...opt(c), cls: `${opt(c).cls ?? ''} st${Math.min(k, 2)}` })).join('')
      : `<div class="pc slot"><span>${s.label}</span></div>`;
    return `<div class="pslot s-${s.key} ${list.length > 1 ? 'multi' : ''}"><i class="callout"><b>${s.no}</b>${s.label}</i><div class="pstack">${inner}${list.length > 1 ? `<i class="pcount">×${list.length}</i>` : ''}</div></div>`;
  };
  return `<div class="playout"><i class="cl-v"></i><i class="dim-w"><span>5 SLOTS</span></i>${SLOT_ORDER.map(cell).join('')}${hidden ? `<div class="phid">未公開 ${hidden}枚</div>` : ''}</div>`;
}
