// ロボット組み立てポーカー：画面（タイトル・テーブル・戦闘・結果・ラボ）
import './style.css';
import { CHASSIS, CHASSIS_DECK, chassisByCode, type Card, PARTS, affinityOdds, probAllParts, PART_LABEL, POOL, SUIT_MARK, matchesAffinity } from '../rules/cards';
import { type Build, affinityBonus, autoBuild, compBonus, hasAllParts, remainingByPart } from '../rules/build';
import { runBattle } from '../rules/battle';
import { type AffinityTier, DEFAULT_TUNING, SLIDERS, type Stats, type Tuning, rating } from '../rules/params';
import { createRng, shuffle } from '../rules/random';
import { Table, type TableState } from '../game/table';
import { decide, visibleBoard } from '../game/bot';
import { robotSvg } from './robot';
import { Replay, type ReplayFighter, fighterCard, floatText, pulse } from './replay';
import { HELP_HTML, backHtml, partLayoutHtml, bonusBadges, breakdownHtml, cardHtml, chassisHtml, chassisTag, esc, fmt, num, statsLine } from './ui';

type Screen = 'title' | 'table' | 'battle' | 'lab' | 'end';

interface Saved {
  table: TableState | null;
  screen: Screen;
  viewedHand: number;
  playerName: string;
  cpuCount: number;
}

const app = document.getElementById('app')!;
const CPU_NAMES = ['ボルト', 'ナット', 'ギア', 'リベット'];
const TUNING_KEY = 'robot-assembly-poker:tuning';

let tuning: Tuning = loadTuning();
let table: Table | null = null;
let screen: Screen = 'title';
let viewedHand = 0;
let playerName = 'あなた';
let cpuCount = 2;
let raiseOpen = false;
let raiseTo = 0;
let fast = false;
let cpuTimer = 0;
let replay: Replay | null = null;
let modal: string | null = null;
let labSeed = 1;
let labCount = 2;
let labReplay: Replay | null = null;
let labOut = '';

function loadTuning(): Tuning {
  try {
    const raw = localStorage.getItem(TUNING_KEY);
    if (raw) return { ...DEFAULT_TUNING, ...JSON.parse(raw) };
  } catch {
    /* 保存できない環境では既定値 */
  }
  return { ...DEFAULT_TUNING };
}
function saveTuning() {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify(tuning));
  } catch {
    /* noop */
  }
}

// ───────── 共通 ─────────

function header(extra = ''): string {
  return `<header class="hdr"><button class="ghost" data-act="home">ロボット組み立てポーカー</button><div class="hx">${extra}<button class="ghost" data-act="help">ルール</button></div></header>`;
}

function modalHtml(): string {
  if (!modal) return '';
  return `<div class="modal" data-act="close-modal"><div class="sheet" data-stop>${modal}<button class="btn wide" data-act="close-modal">閉じる</button></div></div>`;
}

function render() {
  if (screen !== 'battle') {
    replay?.stop();
    replay = null;
  }
  if (screen !== 'lab') {
    labReplay?.stop();
    labReplay = null;
  }
  let html = '';
  if (screen === 'title') html = titleScreen();
  else if (screen === 'table' && table) html = tableScreen(table);
  else if (screen === 'battle' && table) html = battleScreen(table);
  else if (screen === 'end' && table) html = endScreen(table);
  else if (screen === 'lab') html = labScreen();
  else html = titleScreen();
  app.innerHTML = html + modalHtml();
  if (screen === 'battle' && table) mountBattle(table);
  schedule();
}

function setModal(html: string | null) {
  modal = html;
  const old = app.querySelector('.modal');
  if (old) old.remove();
  if (html) app.insertAdjacentHTML('beforeend', modalHtml());
}

// ───────── タイトル ─────────

function titleScreen(): string {
  const resume = table && table.s.phase !== 'gameEnd';
  return `${header()}<main class="title">
    <div class="hero">${robotSvg('standard', POOL.filter((c) => [0, 13, 25, 37, 38].includes(c.id)))}</div>
    <h1>ロボット組み立て<br>ポーカー</h1>
    <p class="lead">配られたパーツで機体を組み、賭けて、戦わせる。勝ち残った機体の持ち主がポットを総取り。</p>
    ${resume ? `<button class="btn primary wide" data-act="resume">続きから（ハンド ${table!.s.handNo}/${table!.s.tuning.handCount}）</button>` : ''}
    <section class="card-panel">
      <label class="fld">名前<input id="pname" maxlength="10" value="${esc(playerName)}"></label>
      <div class="fld">CPU の人数<div class="seg">${[1, 2, 3, 4].map((n) => `<button data-act="cpu" data-n="${n}" class="${n === cpuCount ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <p class="sm">${cpuCount + 1}人で対戦・${tuning.handCount}ハンド・持ち点 ${fmt(tuning.startingChips)}（SB ${tuning.sb} / BB ${tuning.bb}）</p>
      <button class="btn primary wide" data-act="start">${resume ? '新しく始める' : 'ゲーム開始'}</button>
    </section>
    <button class="btn wide" data-act="lab">調整ラボ（パラメータ・演出・検証）</button>
    <details class="rules"><summary>遊び方</summary>${HELP_HTML}</details>
  </main>`;
}

function startGame() {
  const inp = document.getElementById('pname') as HTMLInputElement | null;
  playerName = (inp?.value.trim() || 'あなた').slice(0, 10);
  const names = [{ name: playerName, cpu: false }, ...CPU_NAMES.slice(0, cpuCount).map((n) => ({ name: n, cpu: true }))];
  table = Table.create(names, { ...tuning }, (Math.random() * 2 ** 32) >>> 0);
  viewedHand = 0;
  fast = false;
  raiseOpen = false;
  screen = 'table';
  render();
}

// ───────── テーブル ─────────

const POS: Record<number, string[]> = { 1: ['t'], 2: ['tl', 'tr'], 3: ['l', 't', 'r'], 4: ['l', 'tl', 'tr', 'r'] };

function badges(t: Table, i: number): string {
  const s = t.s;
  const b: string[] = [];
  if (i === s.button) b.push('<i class="bdg btn-d">D</i>');
  if (i === s.sbSeat) b.push('<i class="bdg">SB</i>');
  if (i === s.bbSeat) b.push('<i class="bdg">BB</i>');
  return b.join('');
}

function myBuild(t: Table): { build: Build; seen: Card[] } {
  const me = t.s.seats[0];
  const seen = [...me.hole, ...visibleBoard(t)];
  return { build: autoBuild(seen, t.chassisOf(0), t.s.tuning), seen };
}

function seatHtml(t: Table, i: number, pos: string): string {
  const s = t.s;
  const p = s.seats[i];
  const showdown = s.phase !== 'bet' && s.result?.kind === 'battle' && s.result.participants.includes(i);
  const cls = [
    'seat',
    `pos-${pos}`,
    s.toAct === i ? 'turn' : '',
    p.folded ? 'folded' : '',
    p.out ? 'out' : '',
    s.result?.awards.some((a) => a.seat === i) && s.phase !== 'bet' ? 'won' : '',
  ].join(' ');
  const cards = p.out ? '' : showdown ? p.hole.map((c) => cardHtml(c, { cls: 'sm' })).join('') : p.folded ? '' : backHtml() + backHtml();
  return `<div class="${cls}">
    <div class="ava"><span>${esc(p.name.slice(0, 1))}</span></div>
    <div class="plate"><div class="nm">${esc(p.name)}${badges(t, i)}</div><div class="stack">${p.out ? '脱落' : fmt(p.chips)}</div></div>
    ${p.out ? '' : `<div class="seatch">${chassisTag(t.chassisOf(i))}</div>`}
    <div class="hole">${cards}</div>
    ${p.lastAction && !p.out ? `<div class="lastact">${esc(p.lastAction)}</div>` : ''}
    ${p.bet ? `<div class="betchip"><span>${fmt(p.bet)}</span></div>` : ''}
  </div>`;
}

function tableScreen(t: Table): string {
  const s = t.s;
  const n = s.seats.length;
  const pos = POS[n - 1];
  const board = visibleBoard(t);
  const me = s.seats[0];
  const { build, seen } = myBuild(t);
  const used = new Set(build.cards.map((c) => c.id));
  const ch = t.chassisOf(0);
  const boardHtml = partLayoutHtml(board, (c) => ({ cls: used.has(c.id) && !me.folded ? 'used' : '', aff: matchesAffinity(ch, c) }), 5 - board.length);
  const street = ['プリフロップ', 'フロップ', 'ターン', 'リバー'][s.street];
  const rem = remainingByPart(seen, ch);
  const have = new Set(build.cards.map((c) => c.part));
  const missing = PARTS.filter((p) => !have.has(p));

  return `<div class="tbl">
    ${header(`<span class="hand">ハンド ${s.handNo}/${s.tuning.handCount}</span>`)}
    <div class="oval">
      ${s.seats
        .slice(1)
        .map((_, k) => seatHtml(t, k + 1, pos[k]))
        .join('')}
      <div class="tcenter">
        <div class="pot">ポット <b>${fmt(t.pot())}</b><small>${s.phase === 'bet' ? street : ''}</small></div>
        <div class="board">${boardHtml}</div>
        ${resultPanel(t)}
      </div>
      <div class="tblock">${chassisHtml(ch, 'bp reveal')}<div class="dwg"><small>SHEET</small><b>${String(s.handNo).padStart(2, '0')}/${s.tuning.handCount}</b></div></div>
      ${me.bet ? `<div class="betchip mine"><span>${fmt(me.bet)}</span></div>` : ''}
    </div>
    <section class="mine-area ${s.toAct === 0 ? 'turn' : ''} ${me.folded || me.out ? 'dim' : ''}">
      <div class="myrow">
        <div class="myplate"><div class="nm">${esc(me.name)}${badges(t, 0)}</div><div class="stack">${me.out ? '脱落' : fmt(me.chips)}</div>${me.lastAction ? `<div class="la">${esc(me.lastAction)}</div>` : ''}</div>
        <div class="myhole">${me.hole.map((c, k) => cardHtml(c, { big: true, cls: `f${k} ${used.has(c.id) && !me.folded ? 'used' : ''}`, aff: matchesAffinity(ch, c) })).join('')}</div>
      </div>
      ${
        me.out
          ? ''
          : `<button class="now" data-act="mybuild">
        <div class="nrobot">${robotSvg(ch.tendency, build.cards, { cls: 'mini' })}</div>
        <div class="ninfo"><div class="nt">現在の機体 <small>（手札＋公開された場から自動で最大化）</small></div>
          <div class="nstats">${statsLine(build.stats)}</div>
          <div class="nb">${bonusBadges(build) || '<span class="sm">ボーナスなし</span>'}</div>
          ${missing.length ? `<div class="miss">未装備：${missing.map((p) => `${PART_LABEL[p]}<small>（残り${rem[p]}枚）</small>`).join('・')}</div>` : ''}
        </div></button>`
      }
      ${dock(t)}
    </section>
    <details class="log"><summary>ログ</summary><ol>${s.log
      .slice(-30)
      .reverse()
      .map((l) => `<li>${esc(l.text)}</li>`)
      .join('')}</ol></details>
  </div>`;
}

function resultPanel(t: Table): string {
  const s = t.s;
  if (s.phase === 'bet' || !s.result) return '';
  if (s.result.kind === 'fold') {
    const a = s.result.awards[0];
    return `<div class="respanel"><b>${esc(s.seats[a.seat].name)}</b> がポット ${fmt(a.amount)} を獲得<small>全員が降りたので戦闘なし</small>
      <button class="btn primary" data-act="next">${nextLabel(t)}</button></div>`;
  }
  return `<div class="respanel">ショーダウン<button class="btn primary" data-act="watch">戦闘を見る</button></div>`;
}

function nextLabel(t: Table): string {
  const s = t.s;
  const alive = s.seats.filter((p) => !p.out).length;
  return alive <= 1 || s.handNo >= s.tuning.handCount ? '最終結果へ' : '次のハンドへ';
}

function dock(t: Table): string {
  const s = t.s;
  const me = s.seats[0];
  if (s.phase !== 'bet') return '';
  const l = t.legal(0);
  if (!l) {
    const who = s.toAct != null ? s.seats[s.toAct].name : '';
    const watching = me.folded || me.out;
    return `<div class="dock wait"><span>${watching ? '観戦中' : ''}${who ? `${esc(who)} が考え中…` : ''}</span>${watching ? `<button class="btn" data-act="fast">${fast ? '早送り中' : '早送り'}</button>` : ''}</div>`;
  }
  const pot = t.pot();
  if (raiseOpen && l.raiseMin != null) {
    const presets = [
      ['最小', l.raiseMin],
      ['½ポット', s.currentBet + Math.round(pot / 2 / 100) * 100],
      ['ポット', s.currentBet + Math.round(pot / 100) * 100],
    ] as [string, number][];
    return `<div class="dock raise">
      <div class="rrow">${presets
        .filter(([, v]) => v >= l.raiseMin! && v <= l.raiseMax!)
        .map(([lb, v]) => `<button class="btn sm" data-act="preset" data-v="${v}">${lb}</button>`)
        .join('')}<output id="rv">${fmt(raiseTo)}</output></div>
      <input id="rslider" type="range" min="${l.raiseMin}" max="${l.raiseMax}" step="100" value="${raiseTo}" aria-label="レイズ額">
      <div class="brow"><button class="btn" data-act="raise-cancel">戻る</button><button class="btn primary" data-act="raise-go">${raiseTo >= l.raiseMax! ? 'オールイン' : `${fmt(raiseTo)} にレイズ`}</button></div></div>`;
  }
  return `<div class="dock">
    <button class="btn fold" data-act="fold">フォールド</button>
    ${l.check ? '<button class="btn" data-act="check">チェック</button>' : `<button class="btn" data-act="call">コール ${fmt(l.call!)}</button>`}
    ${l.raiseMin != null ? `<button class="btn" data-act="raise-open">${s.currentBet ? 'レイズ' : 'ベット'}</button>` : ''}
    <button class="btn allin" data-act="allin">オールイン ${fmt(l.allIn + me.bet)}</button></div>`;
}

function afterAction() {
  raiseOpen = false;
  if (table && table.s.phase === 'result') {
    fast = false;
    // ショーダウンの手札を一瞬見せてから戦闘へ
    if (table.s.result?.kind === 'battle') {
      const hand = table.s.handNo;
      setTimeout(() => {
        if (table && screen === 'table' && table.s.handNo === hand && table.s.phase === 'result' && viewedHand !== hand) {
          screen = 'battle';
          render();
        }
      }, 1400);
    }
  }
  render();
}

function schedule() {
  clearTimeout(cpuTimer);
  if (!table || screen !== 'table') return;
  const s = table.s;
  if (s.phase !== 'bet' || s.toAct == null || !s.seats[s.toAct].cpu) return;
  const delay = fast ? 90 : 650 + Math.random() * 650;
  cpuTimer = window.setTimeout(() => {
    if (!table || table.s.toAct == null) return;
    const i = table.s.toAct;
    table.act(i, decide(table, i, Math.random));
    afterAction();
  }, delay);
}

function humanAct(type: 'fold' | 'check' | 'call' | 'allin' | 'raise') {
  if (!table) return;
  const err = type === 'raise' ? table.act(0, { type, to: raiseTo }) : table.act(0, { type });
  if (err) {
    setModal(`<p>${esc(err)}</p>`);
    return;
  }
  afterAction();
}

function myBuildModal() {
  if (!table) return;
  const { build, seen } = myBuild(table);
  const ch = table.chassisOf(0);
  const rem = remainingByPart(seen, ch);
  setModal(`<h2>現在の機体</h2>${chassisHtml(ch)}
    <div class="mb-robot">${robotSvg(ch.tendency, build.cards)}</div>
    <div class="cards-row">${build.cards.map((c) => cardHtml(c, { big: true, aff: matchesAffinity(ch, c) })).join('') || '<p class="sm">装備なし（素体のまま戦う）</p>'}</div>
    <div class="nb">${bonusBadges(build)}</div>
    ${breakdownHtml(build)}
    <h3>見えていないパーツの残り枚数 <small>各部位8枚。コアは素体と同じスートの2枚だけ</small></h3>
    <div class="remain">${PARTS.map((p) => `<span>${PART_LABEL[p]} <b>${rem[p]}</b></span>`).join('')}</div>`);
}

// ───────── 戦闘 ─────────

function fightersOf(t: Table): ReplayFighter[] {
  const r = t.s.result!;
  return r.participants.map((i) => ({ id: i, name: t.s.seats[i].name, build: r.builds![i], me: i === 0, ch: t.chassisOf(i) }));
}

function battleScreen(t: Table): string {
  const s = t.s;
  const fs = fightersOf(t);
  return `<div class="arena-wrap">
    ${header(`<span class="hand">ハンド ${s.handNo}/${s.tuning.handCount}</span>`)}
    <div class="arena-top"><div class="pot">ポット <b>${fmt(t.pot() || s.result!.awards.reduce((a, b) => a + b.amount, 0))}</b></div></div>
    <div class="arena n${fs.length}">${fs.map((f, k) => fighterCard(f, fs.length === 2 ? k === 1 : false)).join('')}</div>
    <div class="ctl"><div class="seg">${[1, 2, 4].map((v) => `<button data-act="speed" data-v="${v}" class="${v === 1 ? 'on' : ''}">×${v}</button>`).join('')}</div><button class="btn" data-act="skip">スキップ</button></div>
    <ol class="blog" id="blog"></ol>
    <div id="awards"></div>
  </div>`;
}

function mountBattle(t: Table) {
  const host = app.querySelector<HTMLElement>('.arena')!;
  const blog = app.querySelector<HTMLElement>('#blog')!;
  const fs = fightersOf(t);
  replay?.stop();
  replay = new Replay(
    host,
    t.s.result!.battle!,
    fs,
    (line) => {
      blog.insertAdjacentHTML('afterbegin', `<li>${esc(line)}</li>`);
    },
    () => showAwards(t),
  );
  // ボーナス演出：組み上がった瞬間に役を見せる
  fs.forEach((f) => {
    const el = host.querySelector(`.ftr[data-id="${f.id}"]`);
    el?.querySelectorAll('.bd').forEach((b, k) => setTimeout(() => pulse(b, 'pop', 700), 200 + k * 180));
  });
  setTimeout(() => replay?.start(), 900);
}

function showAwards(t: Table) {
  viewedHand = t.s.handNo;
  const s = t.s;
  const r = s.result!;
  const el = app.querySelector('#awards');
  if (!el) return;
  const potName = (k: number) => (k === 0 ? 'メインポット' : `サイドポット${k}`);
  el.innerHTML = `<section class="awards">
    <h2>${esc(s.seats[r.battle!.winner].name)} の機体が勝ち残った</h2>
    <ul>${r.awards.map((a) => `<li>${potName(a.pot)}：<b>${esc(s.seats[a.seat].name)}</b> +${fmt(a.amount)}</li>`).join('')}</ul>
    <details><summary>各機体の計算内訳</summary>${r.participants
      .map((i) => `<h3>${esc(s.seats[i].name)} <small>順位 ${r.battle!.ranking.indexOf(i) + 1}</small></h3><div class="cards-row">${r.builds![i].cards.map((c) => cardHtml(c, { cls: 'sm' })).join('')}</div>${breakdownHtml(r.builds![i])}`)
      .join('')}</details>
    <div class="brow"><button class="btn" data-act="back-table">テーブルを見る</button><button class="btn primary" data-act="next">${nextLabel(t)}</button></div>
  </section>`;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function nextHand() {
  if (!table) return;
  table.nextHand();
  raiseOpen = false;
  fast = false;
  screen = table.s.phase === 'gameEnd' ? 'end' : 'table';
  render();
}

// ───────── 最終結果 ─────────

function endScreen(t: Table): string {
  const s = t.s;
  const order = t.standings();
  const won = order[0] === 0;
  return `${header()}<main class="end">
    <h1>${won ? 'あなたの勝ち' : `${esc(s.seats[order[0]].name)} の勝ち`}</h1>
    <p class="lead">${s.handNo}ハンドで終了</p>
    <ol class="stand">${order.map((i, k) => `<li class="${i === 0 ? 'me' : ''}"><span class="rk">${k + 1}</span>${esc(s.seats[i].name)}<b>${fmt(s.seats[i].chips)}</b></li>`).join('')}</ol>
    <h3>ハンドの記録</h3>
    <div class="scroll"><table><thead><tr><th>#</th><th>あなたの素体</th><th>決着</th><th>獲得</th><th>ポット</th></tr></thead><tbody>${s.history
      .map(
        (h) =>
          `<tr><td>${h.hand}</td><td>${esc(h.chassis[0] ?? '')}</td><td>${h.kind === 'fold' ? '降り' : '戦闘'}</td><td>${h.winners.map((w) => esc(s.seats[w].name)).join('・')}</td><td>${fmt(h.pot)}</td></tr>`,
      )
      .join('')}</tbody></table></div>
    <div class="brow"><button class="btn" data-act="home">タイトルへ</button><button class="btn primary" data-act="again">もう一度</button></div>
  </main>`;
}

// ───────── ラボ ─────────

function sliderVal(k: keyof Tuning, v: number) {
  return k === 'startingChips' ? fmt(v) : k === 'handCount' ? String(v) : String(Math.round(v * 1000) / 1000);
}

function labScreen(): string {
  return `${header()}<main class="lab">
    <h1>調整ラボ</h1>
    <p class="sm">数値はすべて仮の値です。スライダーの変更はこの端末に保存され、<b>次に始めるゲームから</b>反映されます。</p>
    <section class="card-panel">
      <h2>調整パラメータ</h2>
      ${SLIDERS.map(
        (d) => `<div class="sld"><div class="sh"><span class="pr p${d.priority}">${d.priority}</span>${esc(d.label)}<output data-out="${d.key}">${sliderVal(d.key, tuning[d.key])}</output></div>
        <input type="range" data-key="${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${tuning[d.key]}" aria-label="${esc(d.label)}">
        <div class="sm">${esc(d.note)}</div></div>`,
      ).join('')}
      <button class="btn" data-act="reset-tuning">既定値に戻す</button>
    </section>

    <section class="card-panel">
      <h2>試作バトル</h2>
      <p class="sm">ランダムな素体・手札・場で全員の機体を自動で組み、今のパラメータで戦わせます。</p>
      <div class="fld">人数<div class="seg">${[2, 3, 4, 5].map((n) => `<button data-act="lab-n" data-n="${n}" class="${n === labCount ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="brow"><button class="btn primary" data-act="lab-new">新しい配りで戦わせる</button><button class="btn" data-act="lab-again">同じ配りで再戦</button></div>
      <div id="labbattle"></div>
    </section>

    <section class="card-panel">
      <h2>演出の単体確認</h2>
      <div class="stage" id="stage">${stageHtml()}</div>
      <div class="fxbtns">
        <button class="btn sm" data-fx="gauge">ゲージ満タン→行動</button>
        <button class="btn sm" data-fx="hit">攻撃ヒット</button>
        <button class="btn sm" data-fx="reduce">軽減</button>
        <button class="btn sm" data-fx="ko">KO</button>
        <button class="btn sm" data-fx="complete">ボーナス：コンプリート</button>
        <button class="btn sm" data-fx="suit">ボーナス：スート統一</button>
        <button class="btn sm" data-fx="affinity">ボーナス：適正</button>
        <button class="btn sm" data-fx="equip">装備で外観変化</button>
        <button class="btn sm" data-fx="chassis">素体公開</button>
      </div>
    </section>

    <section class="card-panel">
      <h2>検証</h2>
      <div class="brow"><button class="btn" data-act="check-prob">部位が揃う確率</button><button class="btn" data-act="check-order">2人戦の序列チェック</button></div>
      <div id="labout">${labOut}</div>
    </section>
  </main>`;
}

const STAGE_A = [POOL[0], POOL[2], POOL[5], POOL[7], POOL[8]]; // ♠ 右A・左A・エンジンB・装甲B・コア（スート統一＋コンプリート）
const STAGE_B = [POOL[11], POOL[22], POOL[34]];

function stageHtml(): string {
  return `<div class="ftr" data-id="0"><div class="fbody">${robotSvg('standard', STAGE_A)}</div><div class="bar atb"><i style="width:0%"></i></div><div class="fbadges"></div></div>
    <div class="ftr" data-id="1"><div class="fbody">${robotSvg('heavy', STAGE_B, { flip: true, accent: '#ff6b5a' })}</div><div class="bar atb"><i style="width:0%"></i></div><div class="fbadges"></div></div>
    <div class="stage-ch"></div>`;
}

function runFx(kind: string) {
  const stage = app.querySelector<HTMLElement>('#stage');
  if (!stage) return;
  const a = stage.querySelector<HTMLElement>('.ftr[data-id="0"]')!;
  const b = stage.querySelector<HTMLElement>('.ftr[data-id="1"]')!;
  a.classList.remove('ko');
  b.classList.remove('ko');
  const badge = (cls: string, text: string) => {
    const box = a.querySelector('.fbadges')!;
    box.innerHTML = `<span class="bd ${cls}">${text}</span>`;
    pulse(box.firstElementChild, 'pop', 700);
  };
  switch (kind) {
    case 'gauge': {
      const bar = a.querySelector<HTMLElement>('.atb i')!;
      bar.style.transition = 'width .8s linear';
      bar.style.width = '100%';
      setTimeout(() => {
        pulse(a.querySelector('.atb'), 'full', 300);
        pulse(a, 'lunge', 380);
        bar.style.transition = 'none';
        bar.style.width = '0%';
      }, 820);
      break;
    }
    case 'hit':
      pulse(a, 'lunge', 380);
      pulse(b, 'hit', 380);
      floatText(b.querySelector('.fbody')!, '−12', 'dmg');
      break;
    case 'reduce':
      pulse(b, 'hit', 380);
      floatText(b.querySelector('.fbody')!, '−6', 'dmg');
      setTimeout(() => floatText(b.querySelector('.fbody')!, '軽減 4', 'red'), 120);
      break;
    case 'ko':
      pulse(b, 'hit', 380);
      setTimeout(() => {
        b.classList.add('ko');
        floatText(b.querySelector('.fbody')!, 'KO', 'ko');
      }, 300);
      break;
    case 'complete':
      badge('comp', '部位コンプリート');
      break;
    case 'suit':
      badge('suit', `スート統一 ${SUIT_MARK.S}4`);
      break;
    case 'affinity':
      badge('aff', '適正 3');
      break;
    case 'equip': {
      const body = a.querySelector<HTMLElement>('.fbody')!;
      STAGE_A.forEach((_, k) =>
        setTimeout(() => {
          body.innerHTML = robotSvg('standard', STAGE_A.slice(0, k + 1));
          pulse(body.querySelector('svg'), 'equip', 400);
        }, k * 420),
      );
      body.innerHTML = robotSvg('standard', []);
      break;
    }
    case 'chassis': {
      const box = stage.querySelector<HTMLElement>('.stage-ch')!;
      const ch = CHASSIS[Math.floor(Math.random() * CHASSIS.length)];
      box.innerHTML = chassisHtml(ch, 'reveal');
      break;
    }
  }
}

function dealLab(seed: number, n: number) {
  const r = createRng(seed);
  const t = { ...tuning };
  const chDeck = shuffle([...CHASSIS_DECK], r.next);
  const chs = Array.from({ length: n }, (_, i) => chassisByCode(chDeck[i % chDeck.length]));
  const deck = shuffle([...POOL], r.next);
  const board = deck.slice(n * 2, n * 2 + 5);
  const builds = Array.from({ length: n }, (_, i) => autoBuild([deck[i * 2], deck[i * 2 + 1], ...board], chs[i], t));
  const battle = runBattle(
    builds.map((b, i) => ({ id: i, stats: b.stats })),
    t,
    r.next,
  );
  return { chs, builds, battle, board };
}

function runLabBattle() {
  const host = app.querySelector<HTMLElement>('#labbattle');
  if (!host) return;
  labReplay?.stop();
  const { chs, builds, battle, board } = dealLab(labSeed, labCount);
  const fs: ReplayFighter[] = builds.map((b, i) => ({ id: i, name: `機体${i + 1}`, build: b, me: i === 0, ch: chs[i] }));
  host.innerHTML = `<div class="lab-top"><div class="sm">場のカード</div><div class="cards-row">${board.map((c) => cardHtml(c, { cls: 'sm' })).join('')}</div></div>
    <div class="arena n${fs.length}">${fs.map((f, k) => fighterCard(f, fs.length === 2 && k === 1)).join('')}</div>
    <div class="ctl"><span class="sm">シード ${labSeed}</span><button class="btn sm" data-act="lab-skip">スキップ</button></div>
    <ol class="blog" id="labblog"></ol>`;
  const blog = host.querySelector<HTMLElement>('#labblog')!;
  labReplay = new Replay(
    host.querySelector('.arena')!,
    battle,
    fs,
    (line) => blog.insertAdjacentHTML('afterbegin', `<li>${esc(line)}</li>`),
    () => {},
  );
  labReplay.start();
}

function checkProb() {
  const r = createRng(12345);
  const N = 40000;
  let hit = 0;
  let hit4 = 0;
  let hitCore = 0;
  for (let k = 0; k < N; k++) {
    const d = shuffle([...POOL], r.next).slice(0, 7);
    if (hasAllParts(d)) hit++;
    if (d.some((c) => c.part === 'core' && c.suit === 'S')) hitCore++;
    if (new Set(d.filter((c) => c.part !== 'core').map((c) => c.part)).size === 4) hit4++;
  }
  const pc = (v: number) => `${(v * 100).toFixed(v < 0.01 ? 2 : 1)}%`;
  const four = ['rarm', 'larm', 'engine', 'armor'] as const;
  const odds = affinityOdds();
  const bR = (v: Stats) => num(Math.round(rating(v) * 10) / 10);
  labOut = `<p class="sm">プール${POOL.length}枚から7枚（手札2＋場5）。${fmt(N)}回の試行と厳密値</p><div class="scroll"><table>
    <tr><th></th><th>試行</th><th>厳密値</th></tr>
    <tr><td>5部位すべてが含まれる</td><td><b>${pc(hit / N)}</b></td><td>${pc(probAllParts(PARTS))}</td></tr>
    <tr><td>コア以外の4部位（部位コンプリートの条件）</td><td><b>${pc(hit4 / N)}</b></td><td>${pc(probAllParts(four))}</td></tr>
    <tr><td>素体と同じスートのコアが含まれる</td><td><b>${pc(hitCore / N)}</b></td><td>${pc(7 / POOL.length)}</td></tr>
  </table></div>
  <h3>適正スートのパーツが集まる確率と強さ <small>厳密値。同じ部位は1枠なので「装備できる枚数」で数える。ボーナスは評価値（今のパラメータ）</small></h3>
  <div class="scroll"><table>
    <tr><th></th><th>ちょうど</th><th>以上</th><th>ボーナス</th></tr>
    ${[1, 2, 3, 4].map((k) => `<tr><td>適正パーツ ${k}枚</td><td>${pc(odds.exactly[k])}</td><td><b>${pc(odds.atLeast[k])}</b></td><td>${bR(affinityBonus(k as AffinityTier, tuning))}</td></tr>`).join('')}
    <tr><td>適正コンプ（右腕・左腕・エンジン・装甲がすべて適正スート）</td><td></td><td><b>${pc(odds.fourComplete)}</b></td><td>${bR(affinityBonus('comp', tuning))}</td></tr>
    <tr><td>適正フルコンプ（コア込みで5枠すべて適正スート）</td><td></td><td><b>${pc(odds.fiveComplete)}</b></td><td>${bR(affinityBonus('full', tuning))}</td></tr>
    <tr><td>部位コンプ（スート関係なし・コア以外の4部位）</td><td></td><td><b>${pc(probAllParts(four))}</b></td><td>${bR(compBonus(tuning))}</td></tr>
  </table></div>
  <p class="sm">ボーナスは「成立確率 p に対して評価値 ≒ 5 × log2(1/p)」を目安に置いています。適正コンプ・フルコンプには部位コンプのボーナスも加算されます。</p>`;
  const el = app.querySelector('#labout');
  if (el) el.innerHTML = labOut;
}

function checkOrder() {
  const N = 3000;
  let higher = 0;
  let equal = 0;
  let totalT = 0;
  let acts = 0;
  let comp = 0;
  let suit = 0;
  let coreIn = 0;
  const byRole: Record<string, { n: number; win: number }> = {};
  const diff = { mob: 0, fire: 0, hp: 0, red: 0 };
  let timeouts = 0;
  for (let k = 0; k < N; k++) {
    const { builds, battle } = dealLab(100000 + k, 2);
    const [a, b] = builds;
    diff.mob += Math.abs(a.stats.mob - b.stats.mob);
    diff.fire += Math.abs(a.stats.fire - b.stats.fire);
    diff.hp += Math.abs(a.stats.hp - b.stats.hp);
    diff.red += Math.abs(a.stats.red - b.stats.red);
    if (Math.abs(a.rating - b.rating) < 1e-9) equal++;
    else if ((a.rating > b.rating ? 0 : 1) === battle.winner) higher++;
    totalT += battle.log[battle.log.length - 1].t;
    acts += battle.log.filter((e) => e.kind === 'act').length;
    if (battle.log.some((e) => e.kind === 'timeout')) timeouts++;
    for (const x of builds) {
      if (x.complete) comp++;
      if (x.suit) suit++;
      if (x.cards.some((c) => c.part === 'core')) coreIn++;
    }
    builds.forEach((x, i) => {
      const keys = [`aff:${x.affinityTier}`];
      if (x.complete) keys.push('comp');
      if (x.suit) keys.push(`suit:${x.cards.length}`);
      for (const key of keys) {
        const row = (byRole[key] ??= { n: 0, win: 0 });
        row.n++;
        if (battle.winner === i) row.win++;
      }
    });
  }
  const pct = (v: number, d: number) => `${((v / d) * 100).toFixed(1)}%`;
  const roleName: Record<string, string> = {
    'aff:0': '適正なし', 'aff:1': '適正 1', 'aff:2': '適正 2', 'aff:3': '適正 3', 'aff:4': '適正 4', 'aff:comp': '適正コンプ', 'aff:full': '適正フルコンプ',
    comp: '部位コンプ', 'suit:3': 'スート統一 3枚', 'suit:4': 'スート統一 4枚',
  };
  const roleRows = Object.keys(roleName)
    .filter((k) => byRole[k])
    .map((k) => `<tr><td>${roleName[k]}</td><td>${pct(byRole[k].n, N * 2)}</td><td>${pct(byRole[k].win, byRole[k].n)}</td></tr>`)
    .join('');
  labOut = `<div class="scroll"><table>
    <tr><td>評価値が高い方が戦闘でも勝つ割合</td><td><b>${pct(higher, N - equal)}</b></td></tr>
    <tr><td>評価値が完全に同じだった割合</td><td>${pct(equal, N)}</td></tr>
    <tr><td>2機の性能差（平均）</td><td>機動 ${num(Math.round((diff.mob / N) * 10) / 10)}・火力 ${num(Math.round((diff.fire / N) * 10) / 10)}・体力 ${num(Math.round(diff.hp / N))}・軽減 ${num(Math.round((diff.red / N) * 10) / 10)}</td></tr>
    <tr><td>戦闘の平均時間</td><td>${num(Math.round((totalT / N) * 10) / 10)} 秒</td></tr>
    <tr><td>1戦あたりの平均行動回数</td><td>${num(Math.round((acts / N) * 10) / 10)}</td></tr>
    <tr><td>時間切れ</td><td>${pct(timeouts, N)}</td></tr>
    <tr><td>部位コンプリートの成立率（機体あたり）</td><td>${pct(comp, N * 2)}</td></tr>
    <tr><td>スート統一の成立率</td><td>${pct(suit, N * 2)}</td></tr>
    <tr><td>コアを組み込めた率</td><td>${pct(coreIn, N * 2)}</td></tr>
  </table></div>
  <h3>役ごとの出現率と2人戦の勝率 <small>自動組み立てが実際に選んだ役</small></h3>
  <div class="scroll"><table><tr><th>役</th><th>出現率</th><th>勝率</th></tr>${roleRows}</table></div>
  <p class="sm">${fmt(N)}回の2人戦（現在のパラメータ）。評価値は自動組み立ての指標で、戦闘の勝敗とは別物です。この差が大きいほど「数値上強そうでも相性で負ける」場面が多くなります。</p>`;
  const el = app.querySelector('#labout');
  if (el) el.innerHTML = labOut;
}

// ───────── 入力 ─────────

app.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement;
  const fx = target.closest<HTMLElement>('[data-fx]');
  if (fx) {
    runFx(fx.dataset.fx!);
    return;
  }
  const el = target.closest<HTMLElement>('[data-act]');
  if (!el) return;
  if (el.dataset.act === 'close-modal' && target.closest('[data-stop]') && !target.closest('button')) return;
  const act = el.dataset.act!;
  switch (act) {
    case 'home':
      screen = 'title';
      modal = null;
      render();
      break;
    case 'help':
      setModal(HELP_HTML);
      break;
    case 'close-modal':
      setModal(null);
      break;
    case 'cpu': {
      const inp = document.getElementById('pname') as HTMLInputElement | null;
      if (inp) playerName = inp.value.slice(0, 10);
      cpuCount = Number(el.dataset.n);
      render();
      break;
    }
    case 'start':
    case 'again':
      startGame();
      break;
    case 'resume':
      screen = table && table.s.phase === 'result' && table.s.result?.kind === 'battle' && viewedHand !== table.s.handNo ? 'battle' : 'table';
      render();
      break;
    case 'lab':
      screen = 'lab';
      render();
      break;
    case 'fold':
    case 'check':
    case 'call':
    case 'allin':
      humanAct(act);
      break;
    case 'raise-open': {
      const l = table?.legal(0);
      if (!l || l.raiseMin == null) break;
      raiseOpen = true;
      raiseTo = l.raiseMin;
      render();
      break;
    }
    case 'raise-cancel':
      raiseOpen = false;
      render();
      break;
    case 'preset':
      raiseTo = Number(el.dataset.v);
      render();
      break;
    case 'raise-go': {
      const l = table?.legal(0);
      if (l && raiseTo >= (l.raiseMax ?? Infinity)) humanAct('allin');
      else humanAct('raise');
      break;
    }
    case 'fast':
      fast = !fast;
      render();
      break;
    case 'mybuild':
      myBuildModal();
      break;
    case 'watch':
      screen = 'battle';
      render();
      break;
    case 'back-table':
      screen = 'table';
      render();
      break;
    case 'next':
      nextHand();
      break;
    case 'speed':
      if (replay) replay.speed = Number(el.dataset.v);
      app.querySelectorAll('[data-act="speed"]').forEach((b) => b.classList.toggle('on', b === el));
      break;
    case 'skip':
      replay?.skip();
      break;
    case 'reset-tuning':
      tuning = { ...DEFAULT_TUNING };
      saveTuning();
      render();
      break;
    case 'lab-n':
      labCount = Number(el.dataset.n);
      app.querySelectorAll('[data-act="lab-n"]').forEach((b) => b.classList.toggle('on', b === el));
      break;
    case 'lab-new':
      labSeed = (Math.random() * 1e6) | 0;
      runLabBattle();
      break;
    case 'lab-again':
      runLabBattle();
      break;
    case 'lab-skip':
      labReplay?.skip();
      break;
    case 'check-prob':
      checkProb();
      break;
    case 'check-order':
      el.textContent = '計算中…';
      setTimeout(() => {
        checkOrder();
        el.textContent = '2人戦の序列チェック';
      }, 20);
      break;
  }
});

app.addEventListener('input', (ev) => {
  const el = ev.target as HTMLInputElement;
  if (el.id === 'rslider') {
    raiseTo = Number(el.value);
    const out = app.querySelector('#rv');
    if (out) out.textContent = fmt(raiseTo);
    const go = app.querySelector('[data-act="raise-go"]');
    const l = table?.legal(0);
    if (go && l) go.textContent = raiseTo >= l.raiseMax! ? 'オールイン' : `${fmt(raiseTo)} にレイズ`;
    return;
  }
  const key = el.dataset.key as keyof Tuning | undefined;
  if (key) {
    tuning = { ...tuning, [key]: Number(el.value) };
    saveTuning();
    const out = app.querySelector(`[data-out="${key}"]`);
    if (out) out.textContent = sliderVal(key, tuning[key]);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modal) setModal(null);
});

// ───────── 起動・状態の保持 ─────────

type Hot = { ready?: (f: (d: unknown) => void) => void; data?: unknown; snapshot?: (f: () => unknown) => void };
const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;

function boot(d: Partial<Saved> | undefined) {
  // 以前の形式（素体が全員共通）の保存データは読み込まない
  if (d && d.table && d.table.seats?.every((p) => typeof p.chassis === 'string')) {
    table = new Table(d.table);
    screen = d.screen && d.screen !== 'lab' ? d.screen : 'table';
    viewedHand = d.viewedHand ?? 0;
  }
  if (d?.playerName) playerName = d.playerName;
  if (d?.cpuCount) cpuCount = d.cpuCount;
  hot?.snapshot?.((): Saved => ({ table: table?.s ?? null, screen, viewedHand, playerName, cpuCount }));
  render();
}

if (hot?.ready) hot.ready((d) => boot(d as Partial<Saved> | undefined));
else boot(hot?.data as Partial<Saved> | undefined);
