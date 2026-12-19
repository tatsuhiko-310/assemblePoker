// 表示用の部品（カード・素体・機体・ステータス）
import { APT_MARK, type Card, cardColor, cardSlotType, cardWeight, chassisDef, coreInfo, isCore, mkLabel, WEAPON_NAME } from '../rules/cards';
import { BALANCE, SLOT_LABEL, SLOT_NAMES, type ChassisId } from '../rules/constants';
import { type UnitStats, computeStats, intervalOf } from '../rules/build';
import { effectiveDps } from '../rules/evaluate';
import type { Unit } from '../game/protocol';
import { robotSvg, weaponIcon } from './robot';

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const fmt = (n: number) => Math.round(n).toLocaleString('ja-JP');
export const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;

const SLOT_TAG = { arm: '腕', shoulder: '肩', core: 'コア' } as const;

export interface CardOpts {
  chassisId?: ChassisId;
  aptEngy?: number;
  aptPhys?: number;
  cls?: string;
  act?: string;
  data?: Record<string, string | number>;
  tag?: string;
  small?: boolean;
}

/** 装備カード（§11-1） */
export function cardHtml(c: Card, o: CardOpts = {}): string {
  const color = cardColor(c);
  const slot = cardSlotType(c);
  const w = cardWeight(c);
  let body: string;
  if (isCore(c)) {
    const info = coreInfo(c);
    body = `<div class="cname">${esc(info.name)}</div><div class="cmeta">${color === 'red' ? 'ENGY' : 'PHYS'} ${mkLabel(c.mk)}</div><div class="ceff">${esc(info.desc)}</div>`;
  } else {
    const wp = BALANCE.weapons[c.suit];
    let power = '';
    if (o.chassisId) {
      const def = chassisDef(o.chassisId);
      const apt = wp.attr === 'phys' ? (o.aptPhys ?? def.phys) : (o.aptEngy ?? def.engy);
      const mult = [BALANCE.aptitude.x, BALANCE.aptitude.tri, BALANCE.aptitude.maru, BALANCE.aptitude.circ][apt];
      power = `<div class="cpow">威力 ${(c.mk * wp.powerPerMk * mult).toFixed(1)} <span class="apt">${APT_MARK[apt]}</span></div>`;
    } else power = `<div class="cpow">威力 ${(c.mk * wp.powerPerMk).toFixed(1)}</div>`;
    body = `<div class="cname">${WEAPON_NAME[c.suit]}</div><div class="cmeta">${wp.attr === 'phys' ? 'PHYS' : 'ENGY'} ${mkLabel(c.mk)}</div>${power}${
      wp.reload ? `<div class="crel">装填 ${wp.reload}s</div>` : ''
    }`;
  }
  const attrs = o.act ? ` data-act="${o.act}"` : '';
  const data = Object.entries(o.data ?? {})
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join('');
  const tagName = o.act ? 'button' : 'div';
  return `<${tagName} class="card ${color} ${slot} ${o.small ? 'small' : ''} ${o.cls ?? ''}"${attrs}${data}>
    <div class="ctop"><span class="cw">${w > 0 ? '' : w < 0 ? '−' : ''}${Math.abs(w)}</span><span class="cslot">${SLOT_TAG[slot]}</span></div>
    ${weaponIcon(isCore(c) ? 'core' : c.suit)}
    ${body}${o.tag ? `<div class="ctag">${esc(o.tag)}</div>` : ''}</${tagName}>`;
}

/** テーブル上の小さいカード：重量・部位・略称・型番 */
export function miniCard(c: Card, o: { chassisId?: ChassisId; cls?: string } = {}): string {
  const color = cardColor(c);
  const slot = cardSlotType(c);
  const w = cardWeight(c);
  let sub = '';
  if (!isCore(c) && o.chassisId) {
    const wp = BALANCE.weapons[c.suit];
    const def = chassisDef(o.chassisId);
    const apt = wp.attr === 'phys' ? def.phys : def.engy;
    sub = `<span class="mp">${APT_MARK[apt]}</span>`;
  }
  const name = isCore(c) ? coreInfo(c).name.slice(0, 4) : WEAPON_NAME[c.suit];
  return `<div class="mcard ${color} ${slot} ${o.cls ?? ''}" title="${esc(name)} ${mkLabel(c.mk)}">
    <div class="mt"><b>${w < 0 ? '−' : ''}${Math.abs(w)}</b><span>${SLOT_TAG[slot]}</span></div>
    ${weaponIcon(isCore(c) ? 'core' : c.suit)}
    <div class="mn">${esc(name)}</div><div class="mk">${mkLabel(c.mk).replace('Mk.', 'Mk')}${sub}</div></div>`;
}

export function cardBack(label = ''): string {
  return `<div class="card back"><span>${esc(label)}</span></div>`;
}

export function cardSlotEmpty(label = '?'): string {
  return `<div class="card empty"><span>${esc(label)}</span></div>`;
}

/** 素体カード */
export function chassisHtml(id: ChassisId, extra = ''): string {
  const d = chassisDef(id);
  return `<div class="chassis ${id === 'junk' ? 'junk' : ''}">
    ${robotSvg(id, {})}
    <div class="chinfo">
      <div class="chname">${esc(d.name)}</div>
      <div class="chstats">フレーム重量 <b>${d.frameWeight}</b> · HP <b>${d.hp}</b></div>
      <div class="chstats">エネ <b class="red-t">${APT_MARK[d.engy]}</b> / 物理 <b class="blue-t">${APT_MARK[d.phys]}</b> · 耐性 ${d.resist === 'phys' ? '物理' : 'エネルギー'}</div>
      <div class="chnote">${esc(d.note)}</div>${extra}
    </div></div>`;
}

export function warnFor(stats: UnitStats): string {
  const ref = intervalOf(BALANCE.weight.warnReferenceWeight);
  const ratio = stats.interval / ref;
  if (ratio >= BALANCE.weight.warnIntervalRatio)
    return `<div class="warn">重い構成です。行動間隔が軽量機（総重量${BALANCE.weight.warnReferenceWeight}）の ${ratio.toFixed(1)} 倍になります</div>`;
  return '';
}

/** ステータスの数値ブロック */
export function statsHtml(s: UnitStats, opts: { dps?: number; showBar?: boolean } = {}): string {
  const dps = opts.dps ?? effectiveDps(s);
  const minI = intervalOf(1);
  const maxI = intervalOf(700);
  const pos = Math.max(0, Math.min(1, (s.interval - minI) / (maxI - minI)));
  const res = [
    s.physResist > 0 ? `物理耐性 ${pct(s.physResist)}` : '',
    s.engyResist > 0 ? `エネ耐性 ${pct(s.engyResist)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return `<div class="stats">
    <div class="srow"><span>総重量</span><b>${s.totalWeight}</b><em class="cat">${s.category}</em></div>
    <div class="srow"><span>行動間隔</span><b>${s.interval.toFixed(2)}秒</b><span>回避</span><b>${pct(s.avoid)}</b></div>
    ${opts.showBar ? `<div class="ibar" aria-hidden="true"><i style="left:${(pos * 100).toFixed(1)}%"></i><span>速い</span><span>遅い</span></div>` : ''}
    <div class="srow"><span>HP</span><b>${s.maxHp}</b><span>実効DPS</span><b class="dps">${dps.toFixed(1)}</b></div>
    ${res ? `<div class="srow sm">${res}</div>` : ''}
  </div>`;
}

/** 完成機体のカード（相手にも公開） */
export function unitHtml(u: Unit, opts: { flip?: boolean; label?: string; cls?: string; act?: string; extra?: string } = {}): string {
  const s = computeStats(u.chassisId, u.slots);
  const gear = SLOT_NAMES.map((slot) => {
    const c = u.slots[slot];
    if (!c) return `<li class="none"><span>${SLOT_LABEL[slot]}</span>—</li>`;
    const label = isCore(c) ? coreInfo(c).name : `${WEAPON_NAME[c.suit]} ${mkLabel(c.mk)}`;
    return `<li class="${cardColor(c)}"><span>${SLOT_LABEL[slot]}</span>${esc(label)}</li>`;
  }).join('');
  const act = opts.act ? ` data-act="${opts.act}" data-unit="${esc(u.id)}"` : '';
  return `<div class="unit ${opts.cls ?? ''}"${act}>
    <div class="uhead">${robotSvg(u.chassisId, u.slots, { flip: opts.flip })}<div><div class="uname">${opts.label ? `<small>${esc(opts.label)}</small>` : ''}${esc(s.name)} <em class="cat">${s.category}</em></div>
    <div class="usum">HP ${s.maxHp} · 間隔 ${s.interval.toFixed(2)}s · 回避 ${pct(s.avoid)} · DPS ${effectiveDps(s).toFixed(1)}</div></div></div>
    <ul class="gear">${gear}</ul>${opts.extra ?? ''}</div>`;
}

export function timerHtml(deadline: number | null, total: number): string {
  if (deadline == null) return '';
  return `<div class="timer" data-deadline="${deadline}" data-total="${total * 1000}"><span class="tt">残り --秒</span><div class="tbar"><i></i></div></div>`;
}

export const HELP_HTML = `
<h2>遊び方</h2>
<p>6ハンドのホールデムで<b>素体1枚＋場の装備5枚</b>を奪い合い、最大3体のロボットを組み上げて、最後に1対1の勝ち抜き戦で決着をつけます。</p>
<ul>
<li>ベットしたチップは<b>勝敗にかかわらず消えます</b>（ポットはありません）。チップは6ハンドかけて使う装備購入予算です。</li>
<li>1ハンドの投入上限は<b>5,000</b>（ブラインド込み）。全力で取りに行けるのは4回までです。</li>
<li>役は型番（Mk.01〜13）で判定します。Mk.01 は役では最強、装備としては最弱です。フラッシュは同じ系統5枚。</li>
<li>ホールカードは賞品になりません。賞品は場の5枚だけです。積めなかった装備はストックへ。</li>
<li>ショーダウンで負けても、場から1枚をスクラップとしてストックに拾えます（降りた場合は無し）。</li>
<li>持ち金が足りないときは<b>残骸コール</b>（全額投入）。勝っても素体＋場の装備1枚のみ。</li>
<li>3体そろった後に勝つと、場の1枚で既存機体の1スロットを差し替えられます（素体は破棄）。</li>
<li>勝ち抜き戦では、勝ち残った機体は次の相手の前に最大HPの40%を回復します。</li>
</ul>
<h3>武器系統</h3>
<div class="scroll"><table><thead><tr><th>系統</th><th>属性</th><th>部位</th><th>重量</th><th>威力</th><th>命中</th><th>発射</th></tr></thead><tbody>
<tr><td>アサルト</td><td class="blue-t">物理</td><td>腕</td><td>型番×5</td><td>型番×3.6</td><td>70%</td><td>行動ごと</td></tr>
<tr><td>バリスタ</td><td class="blue-t">物理</td><td>肩</td><td>型番×9</td><td>型番×7.5</td><td>70%</td><td>3.8秒ごと</td></tr>
<tr><td>ビーム</td><td class="red-t">エネ</td><td>腕</td><td>型番×4</td><td>型番×2.2</td><td>100%</td><td>行動ごと</td></tr>
<tr><td>カノン</td><td class="red-t">エネ</td><td>肩</td><td>型番×8</td><td>型番×4.8</td><td>100%</td><td>3.6秒ごと</td></tr>
</tbody></table></div>
<p class="sm">肩のリロードは実時間で、型番にも総重量にも依存しません。装填が済んでも、撃つのは機体の次の行動時です。</p>
<h3>コア装備（絵札）</h3>
<div class="scroll"><table><thead><tr><th></th><th class="blue-t">青（物理）</th><th class="red-t">赤（エネルギー）</th></tr></thead><tbody>
<tr><td>J</td><td>物理演算チップ：物理適正 +1段階</td><td>エネルギー変換器：エネ適正 +1段階</td></tr>
<tr><td>Q</td><td>反動制御装置：物理の命中率 +15%</td><td>軽量化シャーシ：総重量 −60</td></tr>
<tr><td>K</td><td>複合装甲：物理耐性 +15%</td><td>電磁シールド：エネ耐性 +15%</td></tr>
</tbody></table></div>
<h3>重量の効き方</h3>
<p>行動間隔 = (150 + 総重量) ÷ 250 秒 ／ 回避率 = (570 − 総重量) ÷ 6 ％（0〜80%）<br>命中率 = 系統の命中率 × (1 − 相手の回避率)</p>
<div class="scroll"><table><thead><tr><th>総重量</th><th>カテゴリ</th><th>行動間隔</th><th>回避率</th></tr></thead><tbody>
${[100, 120, 180, 250, 320, 400, 480, 570]
  .map(
    (w) =>
      `<tr><td>${w}</td><td>${BALANCE.weight.categories.find((c) => w <= c.max)!.name}</td><td>${intervalOf(w).toFixed(2)}s</td><td>${Math.round(
        Math.min(80, Math.max(0, (570 - w) / 6)),
      )}%</td></tr>`,
  )
  .join('')}
</tbody></table></div>
<h3>ベット判断の軸</h3>
<ul>
<li>素体の適正と場の装備の属性：適正◎の属性が場に多ければ賞品価値が高い。✕なら0.4倍に減衰。</li>
<li>場の部位の偏り：腕5枚なら2枚しか積めない。余りはストックへ。</li>
<li>軽量化シャーシ（赤Q）：重い場ほど価値が跳ね上がる。</li>
<li>保有機体数：体数は強い。相手に素体を渡さないこと自体が報酬になる。</li>
<li>このハンドの投入額：前半で使うと終盤に出せる額が減る。</li>
</ul>`;
