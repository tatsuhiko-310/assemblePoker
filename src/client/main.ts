// 画面：タイトル → 待合室 → 卓 → 結果。描画は状態から毎回組み立て、差分で演出を付ける。
import './style.css';
import type { RoomView, ServerMsg } from '../game/protocol';
import type { RoomState } from '../game/room';
import type { TableView } from '../game/view';
import { boardTotalDist, bustRate } from '../game/odds';
import { parseHint } from '../game/bot';
import { DEFAULT_TUNING, TUNING_RANGE, clampTuning, type Tuning } from '../rules/params';
import { ROOM } from '../rules/params';
import { sum } from '../rules/cards';
import { LocalConnection, WsConnection, createRoom, roomExists, type Connection } from './net';
import { TavernScene, webglAvailable } from './scene3d';

const SOLO_ONLY = import.meta.env.VITE_SOLO === 'true';
const KEY = 'dungeon-tavern';
const app = document.getElementById('app')!;

// ---------- 状態 ----------
type Screen = 'title' | 'room';
let screen: Screen = 'title';
let conn: Connection | null = null;
let room: RoomView | null = null;
let prev: RoomView | null = null;
let status: 'connecting' | 'open' | 'closed' = 'open';
let toast = '';
let toastTimer: number | undefined;
let busyTitle = false;
let raiseTo: number | null = null;
let raiseOpen = false;
const openDetails = new Set<string>();
let scene3d: TavernScene | null = null;
let lookCounter = false;
let dbg = { bust: false, peek: false, kinds: false };
/** 演出の再生中（デバッグの再生ボタン）に、本物の状態の代わりに見せる場の公開枚数 */
let replayShown: number | null = null;

const load = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(`${KEY}:${k}`);
    return v ? { ...d, ...JSON.parse(v) } : d;
  } catch {
    return d;
  }
};
const save = (k: string, v: unknown) => {
  try {
    localStorage.setItem(`${KEY}:${k}`, JSON.stringify(v));
  } catch {
    /* 保存できない環境 */
  }
};
let tuning: Tuning = clampTuning(load('tuning', DEFAULT_TUNING));
// 初期ゴールドの既定を 200 → 100 にした。既定のまま保存されていた値は新しい既定に移す
if (load('tuningVer', { v: 1 }).v < 2) {
  if (tuning.startingChips === 200) tuning = { ...tuning, startingChips: DEFAULT_TUNING.startingChips };
  save('tuningVer', { v: 2 });
  save('tuning', tuning);
}
let myName: string = load('profile', { name: '' }).name;
dbg = load('debug', dbg);
let use3d: boolean = load('view', { d3: true }).d3 && webglAvailable();
/** 3D のドットの粗さ（1ドットが画面の何ピクセルか。1＝ドット化しない） */
let pixelScale: number = load('pixel', { s: 2 }).s;
const PIXEL_STEPS: [number, string][] = [
  [1, 'なし'],
  [2, '細かい'],
  [3, 'ふつう'],
  [4, '粗い'],
  [6, 'とても粗い'],
];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function showToast(msg: string) {
  toast = msg;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast = '';
    render();
  }, 3200);
  render();
}

// ---------- 接続 ----------
function attach(c: Connection) {
  conn?.close();
  conn = c;
  screen = 'room';
  room = null;
  prev = null;
  c.onStatus = (s) => {
    status = s;
    render();
  };
  c.onMessage = (m: ServerMsg) => {
    if (m.type === 'room') {
      prev = room;
      room = m.room;
      if (room.game?.legal == null) {
        raiseOpen = false;
        raiseTo = null;
      }
      render();
    } else if (m.type === 'error') {
      if (!room) {
        // 入れなかった
        conn?.close();
        conn = null;
        screen = 'title';
      }
      showToast(m.message);
    }
  };
}

function startSolo() {
  save('tuning', tuning);
  attach(new LocalConnection(myName || 'あなた', tuning));
}

async function createOnline() {
  if (!checkName()) return;
  busyTitle = true;
  render();
  try {
    const code = await createRoom();
    attach(new WsConnection(code, myName));
    setTimeout(() => conn?.send({ type: 'tuning', tuning }), 400);
  } catch (e) {
    showToast(e instanceof Error ? e.message : '部屋を作れませんでした');
  } finally {
    busyTitle = false;
    render();
  }
}

async function joinOnline(raw: string) {
  if (!checkName()) return;
  const code = raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (code.length !== ROOM.codeLength) return showToast(`合言葉は${ROOM.codeLength}文字です`);
  busyTitle = true;
  render();
  const r = await roomExists(code);
  busyTitle = false;
  if (!r.ok) return showToast(r.error ?? '入れませんでした');
  attach(new WsConnection(code, myName));
}

function checkName(): boolean {
  if (!myName.trim()) {
    showToast('名前を入れてください');
    return false;
  }
  return true;
}

function leave() {
  conn?.close();
  conn = null;
  room = null;
  prev = null;
  screen = 'title';
  render();
}

// ---------- 共通部品 ----------
function card(v: number | null, kind: 'dungeon' | 'boss' | 'slot' | 'adv' | 'back', cls = ''): string {
  if (kind === 'slot') return `<div class="card slot ${cls}"></div>`;
  if (kind === 'back') return `<div class="card back ${cls}"><span class="mark"></span></div>`;
  if (kind === 'boss') return `<div class="card boss ${cls}"><span class="mark"></span><span class="cap">伏</span></div>`;
  // トラップ（0）
  if (v === 0 && kind === 'dungeon') return `<div class="card trap ${cls}"><span class="num">罠</span></div>`;
  return `<div class="card ${kind} ${cls}"><span class="num">${v}</span></div>`;
}

function slider(key: keyof Tuning, label: string, value: number, attr: string, disabled = false, fmt = (v: number) => String(v)) {
  const [min, max, step] = TUNING_RANGE[key];
  return `<label class="slider">
    <span class="lbl">${label}</span>
    <input type="range" ${attr}="${key}" min="${min}" max="${max}" step="${step}" value="${value}" ${disabled ? 'disabled' : ''}>
    <output class="v num">${fmt(value)}</output>
  </label>`;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const TUNING_LABELS: [keyof Tuning, string, ((v: number) => string)?][] = [
  ['startingChips', '初期ゴールド'],
  ['anteBase', 'アンティ初期値'],
  ['anteInterval', '何ハンドで倍'],
  ['drinkPrice', '酒代', (v) => `${v}G`],
  ['lives', '残機', (v) => `${v}機`],
];

// ---------- タイトル ----------
function renderTitle(): string {
  const online = SOLO_ONLY
    ? ''
    : `<section class="panel">
        <h2>仲間と遊ぶ</h2>
        <div class="row">
          <button class="btn" data-act="create" ${busyTitle ? 'disabled' : ''}>部屋を作る</button>
        </div>
        <div class="row join">
          <input id="code" class="code-input" maxlength="${ROOM.codeLength}" placeholder="合言葉" autocomplete="off" autocapitalize="characters" aria-label="合言葉">
          <button class="btn" data-act="join" ${busyTitle ? 'disabled' : ''}>入る</button>
        </div>
      </section>`;
  return `<div class="title-screen">
    <header class="logo">
      <div class="sub">数字だけで遊ぶ、場を越えるポーカー</div>
      <h1>ダンジョン酒場</h1>
    </header>
    <section class="panel">
      <label class="field"><span>名前</span><input id="name" maxlength="${ROOM.maxNameLength}" value="${esc(myName)}" placeholder="旅人" autocomplete="nickname"></label>
    </section>
    <section class="panel">
      <h2>ひとりで遊ぶ</h2>
      ${slider('players', '人数（自分込み）', tuning.players, 'data-tune')}
      ${slider('aggression', 'CPUの強気度', tuning.aggression, 'data-tune')}
      <details class="more" data-k="more"><summary>卓の設定</summary>
        ${TUNING_LABELS.map(([k, l, f]) => slider(k, l, tuning[k], 'data-tune', false, f)).join('')}
        <button class="btn ghost small" data-act="reset-tuning">初期値に戻す</button>
      </details>
      <button class="btn primary wide" data-act="solo">CPUと対戦する</button>
    </section>
    ${online}
    ${rulesBlock()}
  </div>`;
}

function rulesBlock(): string {
  return `<details class="panel rules" data-k="rules"><summary>遊び方</summary>
    <p>手札は冒険者（6〜13）の2枚。場はダンジョン（1〜5）の道4枚とボス2枚で、ハンドの初めに決まっている。</p>
    <p>ダンジョンの山札には<b>罠が2枚</b>混ざっている。罠は0点で、めくれると<b>道が2枚伸びる</b>（伸びた先の罠でさらに伸びる）。ボスに罠は出ない。</p>
    <p>道は 3枚 → 1枚 と開き、そのたびにベットする。残りの道とボス2枚は伏せたまま、ショーダウンで1枚ずつめくられる。</p>
    <p><b>場の合計に届かなければ全滅</b>。生き残った中で、場との差がいちばん小さいパーティがポットを取る。同点は山分け。誰も届かなければポットは消える。</p>
    <p>全員が降りて1人だけ残ったら、その人がポットを取る。このとき伏せた札はめくらない。</p>
    <p>ハンド中に一度だけ、酒場の客に一杯奢ってボスの話を聞ける。客はみな本当のことを言うが、知っていることの細かさは客ごとに違い、毎ハンド入れ替わる。酒代は一杯5ゴールド（設定で変更可）で、ポットに入らず消える。誰に奢ったかは全員に見えるが、聞いた中身は本人だけ。</p>
    <p>残機は3（設定で変更可）。ショーダウンまで残って場の合計に届かないと、残機を1つ失う（降りれば失わない）。残機がなくなると、持っているゴールドごと脱落する。残機は全員に見えるので、残り少ない相手は強く張られると降りにくい。</p>
    <p>アンティは一定ハンドごとに倍になる。ゴールドか残機が尽きたら脱落、最後の1人が勝ち。残り全員が同時に尽きたら、その中でゴールドの多い人が勝ち残る。</p>
  </details>`;
}

// ---------- 待合室 ----------
function renderLobby(r: RoomView): string {
  const isHost = r.you === r.host;
  const members = r.members
    .map(
      (m, i) => `<li class="${m.connected ? '' : 'off'}">
        <span class="nm">${esc(m.name)}</span>
        ${m.cpu ? '<span class="tag">CPU</span>' : ''}
        ${i === r.host ? '<span class="tag gold">部屋主</span>' : ''}
        ${i === r.you ? '<span class="tag">あなた</span>' : ''}
        ${!m.connected ? '<span class="tag dim">切断中</span>' : ''}
      </li>`,
    )
    .join('');
  const t = r.tuning;
  return `<div class="lobby">
    <header class="bar"><button class="btn ghost small" data-act="leave">退出</button><span class="status ${status}">${status === 'open' ? '' : '再接続中…'}</span></header>
    <section class="panel center">
      <div class="codelbl">合言葉</div>
      <div class="code num">${esc(r.code)}</div>
      <div class="dim small">この4文字を仲間に伝えて、タイトルの「入る」から来てもらう</div>
    </section>
    <section class="panel">
      <h2>席 <span class="num dim">${r.members.length}/4</span></h2>
      <ul class="members">${members}</ul>
      ${
        isHost
          ? `<div class="row">
              <button class="btn small" data-act="add-cpu" ${r.members.length >= 4 ? 'disabled' : ''}>CPUを入れる</button>
              <button class="btn small ghost" data-act="remove-cpu" ${r.members.some((m) => m.cpu) ? '' : 'disabled'}>CPUを外す</button>
            </div>`
          : ''
      }
    </section>
    <section class="panel">
      <h2>卓の設定</h2>
      ${TUNING_LABELS.map(([k, l, f]) => slider(k, l, t[k], 'data-room-tune', !isHost, f)).join('')}
      ${slider('actionSeconds', '持ち時間（秒）', t.actionSeconds, 'data-room-tune', !isHost)}
      ${slider('aggression', 'CPUの強気度', t.aggression, 'data-room-tune', !isHost)}
    </section>
    ${
      isHost
        ? `<button class="btn primary wide" data-act="start" ${r.members.length < 2 ? 'disabled' : ''}>${r.members.length < 2 ? '2人以上で始められる' : 'この席で始める'}</button>`
        : '<div class="panel center dim">部屋主が始めるのを待っています</div>'
    }
    ${rulesBlock()}
  </div>`;
}

// ---------- 卓 ----------
function seatOrder(g: TableView): number[] {
  const you = g.you ?? 0;
  const out: number[] = [];
  for (let k = 1; k < g.players.length; k++) out.push((you + k) % g.players.length);
  return out;
}

/** 残機の表示（♥が残り、♡が失った分）。失った直後のハートは揺らす */
function livesTag(g: TableView, i: number): string {
  const p = g.players[i];
  const max = Math.max(g.tuning.lives ?? 3, p.lives);
  if (p.out && p.lives > 0) return '';
  const justLost = g.phase === 'end' && g.result?.lostLife?.includes(i);
  const hearts = Array.from({ length: max }, (_, k) => `<i class="${k < p.lives ? 'on' : 'off'} ${justLost && k === p.lives ? 'lost' : ''}">${k < p.lives ? '♥' : '♡'}</i>`).join('');
  return `<span class="lives" title="残機 ${p.lives}">${hearts}</span>`;
}

function outcomeLabel(g: TableView, i: number): string {
  const p = g.players[i];
  const r = g.result;
  if (p.out && !(r && r.eliminated.includes(i))) return '<span class="badge out">脱落</span>';
  if (p.folded) return '<span class="badge dim">降りた</span>';
  if (g.phase === 'show' || ((g.phase === 'end' || g.phase === 'over') && r && r.foldWin == null)) {
    if (p.fellAt) return `<span class="badge bad">${p.fellAt}枚目で全滅</span>`;
    if (g.phase !== 'show' && r) {
      const won = r.pots.some((pt) => pt.winners.includes(i));
      const d = r.diff[i];
      return `<span class="badge ${won ? 'good' : ''}">${won ? '勝ち' : '生還'}${d != null ? ` +${d}` : ''}</span>`;
    }
    return '<span class="badge">生存中</span>';
  }
  if (r && r.foldWin === i && g.phase !== 'bet') return '<span class="badge good">総取り</span>';
  if (p.allIn) return '<span class="badge gold">オールイン</span>';
  return '';
}

function deltaFloat(g: TableView, i: number): string {
  const r = g.result;
  if (!r || g.phase !== 'end') return '';
  const changedNow = prev?.game?.phase !== 'end' || prev?.game?.handNo !== g.handNo;
  const d = r.delta[i];
  if (!d) return '';
  return `<span class="float ${d > 0 ? 'up' : 'down'} ${changedNow ? 'go' : 'stay'}">${d > 0 ? '+' : ''}${d}</span>`;
}

function timerBar(r: RoomView, i: number): string {
  const g = r.game!;
  if (r.deadline == null || g.turn !== i || g.phase !== 'bet') return '';
  return `<div class="timer" data-deadline="${r.deadline}" data-total="${r.members[i]?.connected ? r.tuning.actionSeconds * 1000 : 6000}"><i></i></div>`;
}

/** 全滅した人：落ちた瞬間だけ揺らし、その後は赤い枠のまま */
function fellClass(g: TableView, i: number): string {
  const p = g.players[i];
  if (!p.fellAt) return '';
  const before = prev?.game && prev.game.handNo === g.handNo ? prev.game.players[i]?.fellAt : null;
  return before ? 'dead' : 'dead fell';
}

function renderSeat(r: RoomView, i: number): string {
  const g = r.game!;
  const p = g.players[i];
  const m = r.members[i];
  const turn = g.phase === 'bet' && g.turn === i;
  const peek = r.solo && dbg.peek && g.debug && !p.out ? g.debug.hands[i] : null;
  const hand = p.hand ?? peek;
  const showHand = hand && hand.length;
  const drank = p.drank != null ? `<div class="drank">一杯 → ${esc(g.patrons[p.drank].name)}</div>` : '';
  const hintPeek = r.solo && dbg.peek && g.debug?.hints[i] ? `<div class="peek">「${esc(g.debug.hints[i]!)}」</div>` : '';
  const cls = ['seat', turn ? 'turn' : '', p.folded ? 'folded' : '', p.out ? 'out' : '', fellClass(g, i)].join(' ');
  return `<div class="${cls}" data-seat="${i}">
    ${g.button === i ? '<span class="dealer" title="ボタン">B</span>' : ''}
    <div class="who"><span class="nm">${esc(p.name)}</span>${m && !m.connected && !m.cpu ? '<span class="tag dim">切断</span>' : ''}${livesTag(g, i)}</div>
    <div class="chips num">${p.chips}</div>
    <div class="mini">${showHand ? hand!.map((v) => `<span class="mc ${p.hand ? '' : 'ghost'}">${v}</span>`).join('') : p.out ? '' : '<span class="mc back"></span><span class="mc back"></span>'}</div>
    <div class="state">${p.bet > 0 ? `<span class="bet num">${p.bet}</span>` : ''}${outcomeLabel(g, i)}</div>
    ${drank}${hintPeek}
    ${timerBar(r, i)}
    ${deltaFloat(g, i)}
  </div>`;
}

/** まだ出ていない罠の数（伏せ札に罠が残っていれば、さらに伸びうる） */
function trapsLeft(vals: readonly (number | null)[], shown: number): string {
  const seen = vals.slice(0, shown).filter((c) => c === 0).length;
  const left = 2 - seen;
  const hiddenPath = Math.max(0, vals.length - 2 - shown);
  return left > 0 && hiddenPath > 0 ? `（罠 残り${left}）` : '';
}

function renderBoard(g: TableView): string {
  const shown = replayShown ?? g.shown;
  const prevShown = replayShown != null ? replayShown - 1 : (prev?.game && prev.game.handNo === g.handNo ? prev.game.shown : 0);
  const boardVals = replayShown != null && g.debug ? g.debug.board : g.board;
  // 場は 道（罠で伸びる）＋ボス2枚。ボスは常に最後の2枚
  const n = boardVals.length;
  const bossAt = n - 2;
  const cards: string[] = [];
  for (let i = 0; i < n; i++) {
    const v = i < shown ? boardVals[i] : null;
    const fresh = i < shown && i >= prevShown;
    if (v != null) cards.push(card(v, 'dungeon', `${fresh ? 'flip' : ''} ${i >= bossAt ? 'boss-open' : ''} ${fresh && (i >= bossAt || v === 0) ? 'slam' : ''}`));
    else if (i >= bossAt) cards.push(card(null, 'boss', g.phase === 'bet' ? 'breathe' : g.phase === 'show' ? 'tense' : ''));
    else cards.push(card(null, 'slot'));
  }
  const F = sum(boardVals.slice(0, shown).filter((x): x is number => x != null));
  const bumped = prev?.game && prev.game.handNo === g.handNo && prev.game.boardSum !== g.boardSum;
  const potGone = g.phase === 'end' && g.result && g.result.vanished > 0;
  return `<section class="dungeon">
    <div class="dlabel">ダンジョン<span class="dim">　伏せ ${n - Math.min(shown, n)} 枚</span></div>
    <div class="cards"><div class="grp">${cards.slice(0, bossAt).join('')}</div><div class="grp bossgrp">${cards.slice(bossAt).join('')}</div></div>
    <div class="fsum ${bumped || replayShown != null ? 'bump' : ''}">
      <span class="fl">場の合計</span>
      <span class="fn num">${F}</span>
      ${shown < n ? `<span class="fq">＋伏せ札 ${n - shown}枚${trapsLeft(boardVals, shown)}</span>` : '<span class="fq final">確定</span>'}
    </div>
    <div class="pot ${potGone ? 'vanish' : ''}">
      <span class="pl">ポット</span><span class="pn num">${g.phase === 'end' || g.phase === 'over' ? (g.result ? sum(g.result.pots.map((p) => p.amount)) : 0) : g.pot}</span>
      ${potGone ? `<span class="pv">${g.result!.vanished} が消えた</span>` : ''}
    </div>
  </section>`;
}

function renderTavern(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  const canBuy = g.phase === 'bet' && me.drank == null && !me.folded && !me.out && !me.allIn && me.chips > g.drinkPrice;
  const pats = g.patrons
    .map((pt, k) => {
      const buyers = pt.buyers.map((b) => (b === you ? 'あなた' : g.players[b].name));
      const kind = r.solo && dbg.kinds && g.debug ? `<span class="kind">${esc(g.debug.patronKinds[k])}</span>` : '';
      const mine = me.drank === k;
      return `<button class="patron ${mine ? 'mine' : ''}" data-act="drink" data-patron="${k}" ${canBuy ? '' : 'disabled'}>
        <span class="pname">${esc(pt.name)}</span>
        <span class="buyers">${buyers.length ? esc(buyers.join('・')) : '&nbsp;'}</span>
        ${kind}
      </button>`;
    })
    .join('');
  const hint = g.myHint
    ? `<blockquote class="hint ${prev?.game?.myHint ? '' : 'enter'}"><span class="who">${esc(g.patrons[g.myHint.patron].name)}</span>「${esc(g.myHint.line)}」</blockquote>`
    : `<div class="hint none">${canBuy ? 'ボスについて何か聞けるかもしれない' : me.drank == null && g.phase === 'bet' && !me.folded && !me.out ? 'ゴールドが足りないと奢れない' : ''}</div>`;
  return `<section class="tavern">
    <div class="tlabel">酒場<span class="dim">　一杯 <b class="num">${g.drinkPrice}</b>（ポットに入らない）</span></div>
    <div class="patrons">${pats}</div>
    ${hint}
  </section>`;
}

function renderMe(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  const hand = me.hand ?? [];
  let risk = '';
  if (r.solo && dbg.bust && hand.length && !me.out && !me.folded && g.phase !== 'over') {
    const hint = g.myHint ? parseHint(g.myHint.line) : null;
    const b = bustRate(sum(hand), boardTotalDist(g.board, hint));
    risk = `<div class="risk num">全滅率 ${Math.round(b * 100)}%</div>`;
  }
  return `<section class="me ${g.turn === you && g.phase === 'bet' ? 'turn' : ''} ${me.folded ? 'folded' : ''} ${fellClass(g, you)}" data-seat="${you}">
    <div class="hand">${hand.length ? hand.map((v) => card(v, 'adv', prev?.game?.handNo !== g.handNo ? 'deal' : '')).join('') : card(null, 'back') + card(null, 'back')}</div>
    <div class="info">
      <div class="who">${esc(me.name)}${g.button === you ? '<span class="dealer">B</span>' : ''}${livesTag(g, you)}</div>
      <div class="chips num">${me.chips}</div>
      <div class="state">${me.bet > 0 ? `<span class="bet num">${me.bet}</span>` : ''}${outcomeLabel(g, you)}</div>
      ${risk}
    </div>
    ${timerBar(r, you)}
    ${deltaFloat(g, you)}
  </section>`;
}

function renderActions(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  const L = g.legal;
  if (g.phase === 'over') return '';
  if (g.phase === 'end') {
    const ready = r.ready.includes(you);
    return `<div class="actions"><button class="btn primary wide" data-act="next" ${ready ? 'disabled' : ''}>${ready ? 'ほかの人を待っています' : '次のハンドへ'}${r.nextAt ? ` <span class="num countdown" data-until="${r.nextAt}"></span>` : ''}</button></div>`;
  }
  if (!L) {
    let msg = '';
    if (g.phase === 'runout') msg = '全員オールイン。場をめくる…';
    else if (g.phase === 'show') msg = g.shown >= g.board.length - 1 ? '最後の1枚…' : g.shown >= g.board.length - 2 ? 'ボスをめくる…' : '伏せた札をめくる…';
    else if (me.out) msg = '脱落しました。観戦中';
    else if (me.folded) msg = 'このハンドは降りています';
    else if (me.allIn) msg = 'オールイン中';
    else msg = `${esc(g.players[g.turn]?.name ?? '')}の番`;
    return `<div class="actions wait">${msg}</div>`;
  }
  const pot = g.pot;
  const min = L.raiseMin;
  const max = L.raiseMax;
  if (raiseTo == null || raiseTo < min || raiseTo > max) raiseTo = Math.min(max, Math.max(min, g.currentBet + Math.round(pot * 0.6)));
  const quick = [
    ['最小', min],
    ['ポット半分', g.currentBet + Math.round(pot / 2)],
    ['ポット', g.currentBet + pot],
    ['オールイン', max],
  ] as const;
  const callLabel = L.check ? 'チェック' : L.call >= me.chips ? `オールイン ${L.call}` : `コール ${L.call}`;
  return `<div class="actions">
    ${
      raiseOpen && L.canRaise
        ? `<div class="raise">
            <div class="raise-top"><span class="dim">レイズ額（このラウンドの合計）</span><output class="num" id="raise-out">${raiseTo}</output></div>
            <input type="range" id="raise" min="${min}" max="${max}" step="1" value="${raiseTo}" aria-label="レイズ額">
            <div class="quick">${quick.map(([l, v]) => `<button class="btn small ghost" data-act="quick" data-v="${Math.min(max, Math.max(min, v))}">${l}</button>`).join('')}</div>
            <div class="row"><button class="btn ghost" data-act="raise-cancel">戻る</button><button class="btn gold" data-act="raise-go">${raiseTo === max ? 'オールイン' : 'レイズ'} <span class="num">${raiseTo}</span></button></div>
          </div>`
        : `<div class="row three">
            <button class="btn" data-act="fold">${L.check ? '降りる' : '降りる'}</button>
            <button class="btn call" data-act="call">${callLabel}</button>
            ${L.canRaise ? `<button class="btn gold" data-act="raise-open">${g.currentBet === 0 ? 'ベット' : 'レイズ'}</button>` : '<button class="btn" disabled>レイズ</button>'}
          </div>`
    }
  </div>`;
}

function renderResultSheet(g: TableView): string {
  if (g.phase !== 'end' || !g.result) return '';
  const r = g.result;
  const you = g.you ?? 0;
  let head: string;
  if (r.foldWin != null) head = `${r.foldWin === you ? 'あなた' : esc(g.players[r.foldWin].name)}が総取り。伏せ札はめくらない`;
  else {
    const winners = new Set(r.pots.flatMap((p) => p.winners));
    if (winners.size === 0) head = '全員が全滅。ポットは消えた';
    else head = `${[...winners].map((w) => (w === you ? 'あなた' : esc(g.players[w].name))).join('・')}の勝ち`;
  }
  const pots =
    r.foldWin == null && r.pots.length > 1
      ? `<ul class="pots">${r.pots
          .map((p, k) => `<li><span>${k === 0 ? 'メイン' : `サイド${k}`}</span><span class="num">${p.amount}</span><span>${p.vanished ? '<em class="bad">消滅</em>' : p.winners.map((w) => esc(g.players[w].name)).join('・')}</span></li>`)
          .join('')}</ul>`
      : '';
  const mine = r.delta[you];
  const enter = prev?.game?.phase !== 'end' || prev.game.handNo !== g.handNo;
  return `<div class="sheet ${enter ? 'enter' : ''}">
    <div class="sheet-head">${head}</div>
    ${r.F != null ? `<div class="dim small">場の合計 <b class="num">${r.F}</b>${r.vanished ? `　消えたゴールド <b class="num bad">${r.vanished}</b>` : ''}</div>` : ''}
    ${pots}
    ${lostLine(g)}
    <div class="mine-delta ${mine > 0 ? 'good' : mine < 0 ? 'bad' : ''}">このハンドの収支 <b class="num">${mine > 0 ? '+' : ''}${mine}</b></div>
  </div>`;
}

/** このハンドで残機を失った人 */
function lostLine(g: TableView): string {
  const lost = g.result?.lostLife ?? [];
  if (!lost.length) return '';
  const you = g.you ?? 0;
  const names = lost.map((i) => `${i === you ? 'あなた' : esc(g.players[i].name)}（残り${g.players[i].lives}）`).join('・');
  return `<div class="lost-line ${lost.includes(you) ? 'bad' : ''}">残機を失った：${names}</div>`;
}

function renderOver(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const order = g.players.map((_, i) => i).sort((a, b) => g.players[b].chips - g.players[a].chips);
  const head = g.draw ? '引き分け' : g.winner === you ? 'あなたの勝ち' : `${esc(g.players[g.winner ?? 0].name)}の勝ち`;
  const start = g.tuning.startingChips * g.players.length;
  return `<div class="over ${prev?.game?.phase !== 'over' ? 'enter' : ''}">
    <div class="over-head ${g.winner === you ? 'win' : ''}">${head}</div>
    <div class="dim">${g.draw ? '全員のゴールドが同時に尽きた' : `${g.handNo} ハンドで決着`}</div>
    <ol class="ranking">${order.map((i) => `<li class="${i === g.winner ? 'top' : ''}"><span>${esc(g.players[i].name)}${i === you ? '（あなた）' : ''}</span><span class="num">${g.players[i].chips}</span></li>`).join('')}</ol>
    <div class="stats">
      <div><span class="dim">ポットごと消えた</span><b class="num">${g.stats.vanished}</b></div>
      <div><span class="dim">酒代で消えた</span><b class="num">${g.stats.drinks}</b></div>
      <div><span class="dim">卓から消えた割合</span><b class="num">${Math.round(((g.stats.vanished + g.stats.drinks) / start) * 100)}%</b></div>
    </div>
    <div class="row">
      ${r.you === r.host ? `<button class="btn primary" data-act="rematch">${r.solo ? 'もう一度' : '待合室に戻る'}</button>` : '<span class="dim">部屋主の操作を待っています</span>'}
      <button class="btn ghost" data-act="leave">タイトルへ</button>
    </div>
  </div>`;
}

function renderDebug(r: RoomView): string {
  if (!r.solo) return '';
  const box = (k: keyof typeof dbg, l: string) => `<label class="chk"><input type="checkbox" data-dbg="${k}" ${dbg[k] ? 'checked' : ''}> ${l}</label>`;
  return `<details class="panel debug" data-k="debug"><summary>デバッグ</summary>
    ${box('bust', '自分の全滅率を表示')}
    ${box('peek', 'CPUの手札と聞いたヒントを見る')}
    ${box('kinds', '客のヒントの種類を見る')}
    <div class="row wrap">
      <button class="btn small ghost" data-fx="flip">伏せ札のめくりを再生</button>
      <button class="btn small ghost" data-fx="vanish">ポット消滅を再生</button>
      <button class="btn small ghost" data-fx="fell">全滅の演出を再生</button>
    </div>
  </details>`;
}

function renderGame(r: RoomView): string {
  const g = r.game!;
  const log = g.log
    .slice()
    .reverse()
    .map((l) => `<div class="${l.k ?? ''}">${esc(l.t)}</div>`)
    .join('');
  return `<div class="game phase-${g.phase}">
    <header class="bar">
      <button class="btn ghost small" data-act="leave" aria-label="退出">退出</button>
      <div class="meta">
        <span>ハンド <b class="num">${g.handNo}</b></span>
        <span>アンティ <b class="num">${g.ante}</b></span>
        <span class="dim">あと ${g.handsToIncrease} ハンドで <b class="num">${g.nextAnte}</b></span>
      </div>
      <span class="status ${status}">${status === 'open' ? '' : '再接続中…'}</span>
    </header>
    ${r.solo ? '' : `<div class="roomcode dim small">合言葉 <b class="num">${esc(r.code)}</b></div>`}
    <section class="seats n${g.players.length - 1}">${seatOrder(g).map((i) => renderSeat(r, i)).join('')}</section>
    ${renderBoard(g)}
    ${g.phase === 'over' ? renderOver(r) : renderResultSheet(g)}
    ${renderMe(r)}
    ${renderActions(r)}
    ${renderTavern(r)}
    ${webglAvailable() ? '<button class="btn small ghost view-toggle" data-act="toggle-3d">3D表示にする</button>' : ''}
    <details class="panel log" data-k="log"><summary>記録</summary><div class="lines">${log}</div></details>
    ${renderDebug(r)}
  </div>`;
}


// ---------- 3D の卓（HUD） ----------
function canBuyDrink(g: TableView): boolean {
  const me = g.players[g.you ?? 0];
  return g.phase === 'bet' && me.drank == null && !me.folded && !me.out && !me.allIn && me.chips > g.drinkPrice;
}

function seatTag(r: RoomView, i: number): string {
  const g = r.game!;
  const p = g.players[i];
  const m = r.members[i];
  const turn = g.phase === 'bet' && g.turn === i;
  const peek = r.solo && dbg.peek && g.debug && !p.out ? g.debug.hands[i] : null;
  const hand = p.hand ?? peek;
  const hintPeek = r.solo && dbg.peek && g.debug?.hints[i] ? `<div class="peek">「${esc(g.debug.hints[i]!)}」</div>` : '';
  const cls = ['tag3d', 'seat3d', turn ? 'turn' : '', p.folded ? 'folded' : '', p.out ? 'out' : '', fellClass(g, i)].join(' ');
  return `<div class="${cls}" data-anchor="seat-${i}">
    <div class="who"><span class="nm">${esc(p.name)}</span>${m && !m.connected && !m.cpu ? '<span class="tag dim">切断</span>' : ''}${livesTag(g, i)}</div>
    <div class="line"><span class="chips num">${p.chips}</span>${p.bet > 0 ? `<span class="bet num">${p.bet}</span>` : ''}</div>
    ${hand && hand.length ? `<div class="mini">${hand.map((v) => `<span class="mc ${p.hand ? '' : 'ghost'}">${v}</span>`).join('')}</div>` : ''}
    <div class="state">${outcomeLabel(g, i)}</div>
    ${p.drank != null ? `<div class="drank">一杯 → ${esc(g.patrons[p.drank].name)}</div>` : ''}${hintPeek}
    ${timerBar(r, i)}
    ${deltaFloat(g, i)}
  </div>`;
}

function patronTag(r: RoomView, k: number): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const pt = g.patrons[k];
  const buyers = pt.buyers.map((b) => (b === you ? 'あなた' : g.players[b].name));
  const kind = r.solo && dbg.kinds && g.debug ? `<span class="kind">${esc(g.debug.patronKinds[k])}</span>` : '';
  const mine = g.myHint?.patron === k;
  const can = canBuyDrink(g);
  return `<div class="tag3d patron3d ${mine ? 'mine' : ''}" data-anchor="patron-${k}">
    ${mine ? `<div class="speech">「${esc(g.myHint!.line)}」</div>` : ''}
    <button class="ptag" data-act="drink" data-patron="${k}" ${can ? '' : 'disabled'}>
      <span class="pname">${esc(pt.name)}</span>
      ${can ? `<span class="price">一杯 <b class="num">${g.drinkPrice}</b></span>` : ''}
      <span class="buyers">${buyers.length ? esc(buyers.join('・')) : ''}</span>
      ${kind}
    </button>
  </div>`;
}

function boardTag(g: TableView): string {
  const shown = replayShown ?? g.shown;
  const vals = replayShown != null && g.debug ? g.debug.board : g.board;
  const F = sum(vals.slice(0, shown).filter((x): x is number => x != null));
  const bumped = prev?.game && prev.game.handNo === g.handNo && prev.game.boardSum !== g.boardSum;
  const potGone = g.phase === 'end' && g.result && g.result.vanished > 0;
  const pot = g.phase === 'end' || g.phase === 'over' ? (g.result ? sum(g.result.pots.map((p) => p.amount)) : 0) : g.pot;
  return `<div class="board3d" data-anchor="board" data-align="below">
    <div class="fsum ${bumped || replayShown != null ? 'bump' : ''}"><span class="fl">場の合計</span><span class="fn num">${F}</span><span class="fq ${shown >= vals.length ? 'final' : ''}">${shown < vals.length ? `＋伏せ ${vals.length - shown}枚${trapsLeft(vals, shown)}` : '確定'}</span></div>
    <div class="pot ${potGone ? 'vanish' : ''}"><span class="pl">ポット</span><span class="pn num">${pot}</span>${potGone ? `<span class="pv">${g.result!.vanished} が消えた</span>` : ''}</div>
  </div>`;
}

function renderHud(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  const log = g.log.slice().reverse().map((l) => `<div class="${l.k ?? ''}">${esc(l.t)}</div>`).join('');
  let risk = '';
  if (r.solo && dbg.bust && me.hand?.length && !me.out && !me.folded && g.phase !== 'over') {
    const hint = g.myHint ? parseHint(g.myHint.line) : null;
    risk = `<span class="risk num">全滅率 ${Math.round(bustRate(sum(me.hand), boardTotalDist(g.board, hint)) * 100)}%</span>`;
  }
  const hintLine = g.myHint
    ? `<div class="hintline ${prev?.game?.myHint ? '' : 'enter'}"><span class="who">${esc(g.patrons[g.myHint.patron].name)}</span>「${esc(g.myHint.line)}」</div>`
    : canBuyDrink(g) && !lookCounter
      ? `<div class="hintline none">視線を上げると、カウンターの客に一杯奢れる</div>`
      : '';
  return `<header class="bar3d">
      <button class="btn ghost small" data-act="leave">退出</button>
      <div class="meta">
        <span>ハンド <b class="num">${g.handNo}</b></span>
        <span>アンティ <b class="num">${g.ante}</b></span>
        <span class="dim">あと${g.handsToIncrease}で <b class="num">${g.nextAnte}</b></span>
        ${r.solo ? '' : `<span class="dim">合言葉 <b class="num">${esc(r.code)}</b></span>`}
      </div>
      <span class="status ${status}">${status === 'open' ? '' : '再接続中…'}</span>
    </header>
    ${boardTag(g)}
    ${(() => {
      const showdown = g.phase === 'show' || ((g.phase === 'end' || g.phase === 'over') && g.result?.foldWin == null);
      return me.hand?.length && !me.out && !me.folded && !showdown ? `<div class="peekhint" data-anchor="myhand" data-align="center">長押しで見る</div>` : '';
    })()}
    ${seatOrder(g).map((i) => seatTag(r, i)).join('')}
    ${g.patrons.map((_, k) => patronTag(r, k)).join('')}
    <button class="btn look-btn" data-act="look">${lookCounter ? '卓へ戻る' : 'カウンターを見る'}</button>
    ${g.phase === 'over' ? `<div class="center-sheet">${renderOver(r)}</div>` : ''}
    <div class="dock">
      ${g.phase === 'end' ? renderResultSheet(g) : ''}
      ${hintLine}
      <div class="me3d ${g.turn === you && g.phase === 'bet' ? 'turn' : ''} ${fellClass(g, you)}">
        <span class="who">${esc(me.name)}</span>${livesTag(g, you)}
        <span class="chips num">${me.chips}</span>
        ${me.bet > 0 ? `<span class="bet num">${me.bet}</span>` : ''}
        ${outcomeLabel(g, you)}
        ${risk}
        ${timerBar(r, you)}
        ${deltaFloat(g, you)}
      </div>
      ${renderActions(r)}
    </div>
    <details class="drawer" data-k="drawer"><summary>メニュー</summary>
      <div class="drawer-body">
        <button class="btn small ghost" data-act="toggle-3d">2D表示にする</button>
        <div class="pixel-pick"><span>ドットの粗さ</span>${PIXEL_STEPS.map(([v, l]) => `<button class="btn small ${v === pixelScale ? '' : 'ghost'}" data-act="pixel" data-s="${v}">${l}</button>`).join('')}</div>
        <details class="panel log" data-k="log" open><summary>記録</summary><div class="lines">${log}</div></details>
        ${renderDebug(r)}
        ${rulesBlock()}
      </div>
    </details>`;
}

function render3d(r: RoomView) {
  let root = app.querySelector<HTMLElement>('.game3d');
  if (!root || !scene3d) {
    scene3d?.dispose();
    app.innerHTML = '<div class="game3d"><div class="stage"></div><div class="hud"></div></div>';
    root = app.querySelector<HTMLElement>('.game3d')!;
    scene3d = new TavernScene(root.querySelector<HTMLElement>('.stage')!, {
      onPatron: (k) => conn?.send({ type: 'drink', patron: k }),
      onLook: (c) => {
        lookCounter = c;
        render();
      },
    });
    scene3d.setOverlay(root.querySelector<HTMLElement>('.hud')!);
    scene3d.setPixelScale(pixelScale);
  }
  const hud = root.querySelector<HTMLElement>('.hud')!;
  // 名札の位置は次のフレームまで前の位置のままにする（ちらつき防止）
  const pos = new Map<string, string>();
  hud.querySelectorAll<HTMLElement>('[data-anchor]').forEach((el) => pos.set(el.dataset.anchor!, el.style.transform));
  hud.innerHTML = renderHud(r) + (toast ? `<div class="toast" role="status">${esc(toast)}</div>` : '');
  hud.querySelectorAll<HTMLElement>('[data-anchor]').forEach((el) => {
    const t = pos.get(el.dataset.anchor!);
    if (t) el.style.transform = t;
    else el.style.visibility = 'hidden';
  });
  const g = r.game!;
  scene3d.update(r, { peek: r.solo && dbg.peek && g.debug ? g.debug.hands : null, replayShown });
}

// ---------- 描画 ----------
function render() {
  const focus = document.activeElement as HTMLInputElement | null;
  const focusId = focus?.id;
  const sel = focus && 'selectionStart' in focus ? focus.selectionStart : null;
  // 描き直しで開いていた折りたたみが閉じないようにする
  app.querySelectorAll<HTMLDetailsElement>('details[data-k]').forEach((d) => (d.open ? openDetails.add(d.dataset.k!) : openDetails.delete(d.dataset.k!)));
  const in3d = use3d && screen === 'room' && room?.stage === 'game' && room.game;
  if (!in3d && scene3d) {
    scene3d.dispose();
    scene3d = null;
    lookCounter = false;
  }
  let html = '';
  if (in3d) render3d(room!);
  else if (screen === 'title') html = renderTitle();
  else if (!room) html = `<div class="loading">${status === 'open' ? '準備中…' : '酒場へ向かっています…'}<button class="btn ghost small" data-act="leave">やめる</button></div>`;
  else if (room.stage === 'lobby') html = renderLobby(room);
  else html = renderGame(room);
  if (!in3d) app.innerHTML = html + (toast ? `<div class="toast" role="status">${esc(toast)}</div>` : '');
  app.querySelectorAll<HTMLDetailsElement>('details[data-k]').forEach((d) => (d.open = openDetails.has(d.dataset.k!)));
  if (focusId) {
    const el = document.getElementById(focusId) as HTMLInputElement | null;
    if (el) {
      el.focus();
      if (sel != null && el.setSelectionRange) el.setSelectionRange(sel, sel);
    }
  }
  tickTimers();
}

/** 持ち時間バーと「次のハンドまで」の秒数だけを更新する */
function tickTimers() {
  const now = Date.now();
  app.querySelectorAll<HTMLElement>('.timer').forEach((el) => {
    const d = Number(el.dataset.deadline);
    const total = Number(el.dataset.total);
    const left = Math.max(0, d - now);
    const bar = el.firstElementChild as HTMLElement;
    bar.style.width = `${Math.min(100, (left / total) * 100)}%`;
    el.classList.toggle('low', left < 8000);
  });
  app.querySelectorAll<HTMLElement>('.countdown').forEach((el) => {
    const left = Math.max(0, Math.ceil((Number(el.dataset.until) - now) / 1000));
    el.textContent = `(${left})`;
  });
}
setInterval(tickTimers, 250);

// ---------- 入力 ----------
app.addEventListener('click', (ev) => {
  const t = (ev.target as HTMLElement).closest<HTMLElement>('[data-act],[data-fx]');
  if (!t || (t as HTMLButtonElement).disabled) return;
  const fx = t.dataset.fx;
  if (fx) return playFx(fx);
  const act = t.dataset.act!;
  const g = room?.game;
  switch (act) {
    case 'solo':
      return startSolo();
    case 'create':
      return void createOnline();
    case 'join':
      return void joinOnline((document.getElementById('code') as HTMLInputElement).value);
    case 'reset-tuning':
      tuning = { ...DEFAULT_TUNING, players: tuning.players, aggression: tuning.aggression };
      save('tuning', tuning);
      return render();
    case 'leave':
      return leave();
    case 'add-cpu':
      return conn?.send({ type: 'addCpu' });
    case 'remove-cpu':
      return conn?.send({ type: 'removeCpu' });
    case 'start':
      return conn?.send({ type: 'start' });
    case 'fold':
      return conn?.send({ type: 'act', action: g?.legal?.check ? { type: 'fold' } : { type: 'fold' } });
    case 'call':
      return conn?.send({ type: 'act', action: { type: 'call' } });
    case 'raise-open':
      raiseOpen = true;
      return render();
    case 'raise-cancel':
      raiseOpen = false;
      return render();
    case 'quick':
      raiseTo = Number(t.dataset.v);
      return render();
    case 'raise-go':
      raiseOpen = false;
      if (raiseTo != null) conn?.send({ type: 'act', action: { type: 'raise', to: raiseTo } });
      return;
    case 'drink':
      return conn?.send({ type: 'drink', patron: Number(t.dataset.patron) });
    case 'next':
      return conn?.send({ type: 'next' });
    case 'look':
      lookCounter = !lookCounter;
      scene3d?.setLook(lookCounter);
      return render();
    case 'pixel':
      pixelScale = Number(t.dataset.s) || 2;
      save('pixel', { s: pixelScale });
      scene3d?.setPixelScale(pixelScale);
      return render();
    case 'toggle-3d':
      use3d = !use3d && webglAvailable();
      save('view', { d3: use3d });
      return render();
    case 'rematch':
      return conn?.send({ type: 'rematch' });
  }
});

app.addEventListener('input', (ev) => {
  const el = ev.target as HTMLInputElement;
  if (el.id === 'name') {
    myName = el.value;
    save('profile', { name: myName });
    return;
  }
  if (el.id === 'raise') {
    raiseTo = Number(el.value);
    const out = document.getElementById('raise-out');
    if (out) out.textContent = el.value;
    const go = app.querySelector('[data-act="raise-go"]');
    if (go && room?.game?.legal) go.innerHTML = `${raiseTo === room.game.legal.raiseMax ? 'オールイン' : 'レイズ'} <span class="num">${raiseTo}</span>`;
    return;
  }
  const out = el.parentElement?.querySelector('output');
  if (el.dataset.tune) {
    const k = el.dataset.tune as keyof Tuning;
    tuning = clampTuning({ ...tuning, [k]: Number(el.value) });
    save('tuning', tuning);
    if (out) out.textContent = TUNING_LABELS.find(([kk]) => kk === k)?.[2]?.(tuning[k]) ?? String(tuning[k]);
  }
  if (el.dataset.roomTune) {
    const k = el.dataset.roomTune as keyof Tuning;
    if (out) out.textContent = TUNING_LABELS.find(([kk]) => kk === k)?.[2]?.(Number(el.value)) ?? el.value;
  }
});

app.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement;
  if (el.dataset.roomTune) {
    const k = el.dataset.roomTune as keyof Tuning;
    const next = { ...room!.tuning, [k]: Number(el.value) };
    save('tuning', { ...tuning, ...next, players: tuning.players });
    conn?.send({ type: 'tuning', tuning: next });
  }
  if (el.dataset.dbg) {
    dbg = { ...dbg, [el.dataset.dbg]: el.checked };
    save('debug', dbg);
    render();
  }
});

app.addEventListener('keydown', (ev) => {
  const el = ev.target as HTMLInputElement;
  if (ev.key === 'Enter' && el.id === 'code') void joinOnline(el.value);
});

// ---------- 演出の確認（デバッグ） ----------
function playFx(fx: string) {
  const g = room?.game;
  if (!g) return;
  if (fx === 'flip') {
    if (!g.debug) return;
    const steps: number[] = [];
    for (let n = 4; n <= g.debug.board.length; n++) steps.push(n);
    steps.forEach((n, k) =>
      setTimeout(() => {
        replayShown = n;
        render();
      }, k * 1100),
    );
    setTimeout(() => {
      replayShown = null;
      render();
    }, steps.length * 1100 + 1400);
  }
  if (fx === 'vanish' && scene3d) scene3d.vanishPot();
  if (fx === 'fell' && scene3d) scene3d.shakeAll();
  if (fx === 'vanish') {
    const el = app.querySelector('.pot');
    el?.classList.remove('vanish');
    void (el as HTMLElement | null)?.offsetWidth;
    el?.classList.add('vanish');
  }
  if (fx === 'fell') {
    app.querySelectorAll('.seat, .me').forEach((el) => {
      el.classList.remove('fell');
      void (el as HTMLElement).offsetWidth;
      el.classList.add('fell');
    });
    setTimeout(render, 1600);
  }
}

// ---------- 起動と状態の保持 ----------
interface Snapshot {
  v: 2;
  solo: RoomState | null;
  dbg: typeof dbg;
}

function boot(saved?: Partial<Snapshot> | null) {
  if (saved && saved.v === 2 && saved.solo && saved.solo.table) {
    try {
      dbg = saved.dbg ?? dbg;
      attach(new LocalConnection(myName || 'あなた', tuning, saved.solo));
    } catch {
      screen = 'title';
    }
  }
  render();
}

const hot = (window as unknown as { claude?: { hot?: { snapshot(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown } } }).claude?.hot;
hot?.snapshot((): Snapshot => ({ v: 2, solo: conn instanceof LocalConnection ? conn.room.s : null, dbg }));
if (hot?.ready) hot.ready((d) => boot(d as Partial<Snapshot>));
else boot((hot?.data as Partial<Snapshot>) ?? null);
