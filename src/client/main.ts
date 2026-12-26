// 画面：タイトル → 待合室 → 卓 → 結果。描画は状態から毎回組み立て、差分で演出を付ける。
import './style.css';
import type { RoomView, ServerMsg } from '../game/protocol';
import type { RoomState } from '../game/room';
import { acting, type PlayerView, type TableView } from '../game/view';
import { estimate } from '../game/odds';
import { situation } from '../game/bot';
import { DEFAULT_TUNING, TUNING_RANGE, clampTuning, type Tuning } from '../rules/params';
import { ROOM } from '../rules/params';
import { ATTR_MARK, ATTR_NAME, DUNGEON_SIZES, REWARD, charmAttr, dAttr, dVal, isCharm, killedBy, margin, sum } from '../rules/cards';
import { LocalConnection, WsConnection, createRoom, roomExists, type Connection } from './net';
import { ATTR_COLOR, TavernScene, webglAvailable } from './scene3d';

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
// ルールを「踏破」に作り直したので、以前の卓の設定はコインまわりを新しい既定に戻す
if (load('tuningVer', { v: 1 }).v < 3) {
  tuning = { ...DEFAULT_TUNING, players: tuning.players, aggression: tuning.aggression };
  save('tuningVer', { v: 3 });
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
  if (kind === 'dungeon' && v != null) {
    const a = dAttr(v);
    return `<div class="card dungeon a${a} ${cls}"><span class="num">${dVal(v)}</span><span class="attr" style="color:${ATTR_COLOR[a]}">${ATTR_MARK[a]}</span></div>`;
  }
  return `<div class="card ${kind} ${cls}"><span class="num">${v}</span></div>`;
}

/** 装備の小さな札 */
function equipChip(e: number | null): string {
  if (e == null) return '<span class="eq back">？</span>';
  if (isCharm(e)) {
    const a = charmAttr(e);
    return `<span class="eq charm" style="color:${ATTR_COLOR[a]};border-color:${ATTR_COLOR[a]}" title="${ATTR_NAME[a]}の護符">護${ATTR_MARK[a]}</span>`;
  }
  return `<span class="eq weapon" title="武器+${e}">+${e}</span>`;
}

function equipRow(p: PlayerView): string {
  if (p.equipCount === 0) return '';
  const items = p.equip ? p.equip.map(equipChip) : Array.from({ length: p.equipCount }, () => equipChip(null));
  return `<div class="equips">${items.join('')}</div>`;
}

function slider(key: keyof Tuning, label: string, value: number, attr: string, disabled = false, fmt = (v: number) => String(v)) {
  const [min, max, step] = TUNING_RANGE[key];
  return `<label class="slider">
    <span class="lbl">${label}</span>
    <input type="range" ${attr}="${key}" min="${min}" max="${max}" step="${step}" value="${value}" ${disabled ? 'disabled' : ''}>
    <output class="v num">${fmt(value)}</output>
  </label>`;
}

const TUNING_LABELS: [keyof Tuning, string, ((v: number) => string)?][] = [
  ['dungeons', 'ダンジョンの数'],
  ['startingChips', '初期コイン'],
  ['entryFee', '入場料', (v) => `${v}G`],
  ['drinkPrice', '酒代', (v) => `${v}G`],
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
      <div class="sub">報酬と危険を量り、装備を整えて挑む</div>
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
  const rw = DUNGEON_SIZES.map((n) => `${n}体＝${REWARD[n]}`).join('／');
  return `<details class="panel rules" data-k="rules"><summary>遊び方</summary>
    <p>決まった数のダンジョンを順に巡り、最後に<b>コインがいちばん多い人</b>の勝ち。コインが尽きて入場料も払えなくなったら脱落。</p>
    <p>ダンジョンは魔物（1〜5、属性は獣・不死・竜・魔）が4〜7体。数が多いほど報酬が大きい（${rw}）。最初は最後の3体が伏せてあり、1回目の買い物のあとに1体が姿を見せる。最後の2体（ボス）は挑むまで分からない。</p>
    <p>手札は冒険者（5〜12）の2枚。手番はなく、全員が同時に<b>装備</b>を買って強くなれる。値段は1枚目3、2枚目5、3枚目7…と上がり、何が出るかは引くまで分からない。<b>武器</b>は+1〜+4。<b>護符</b>はその属性のいちばん強い魔物を1体無効にする。何枚買ったかは全員に見えるが、中身は本人だけ。</p>
    <p>買い物が2回済んだら、<b>挑むか撤退するか</b>を決める。全員が決めてから一斉に明かす。挑むなら入場料。撤退しても装備の代金は戻らない。</p>
    <p>挑んだ人は、<b>手札＋武器 −（護符で無効にした後の魔物の合計）</b>が0以上なら踏破。踏破した中で値がいちばん高い人が報酬を取る。同点は山分け。誰も踏破できなければ報酬は出ない。</p>
    <p>ダンジョンごとに一度、酒場の客に一杯奢ってボスの話を聞ける。客はみな本当のことを言うが、知っていることの細かさは客ごとに違い、毎回入れ替わる。</p>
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
      <h2>席 <span class="num dim">${r.members.length}/5</span></h2>
      <ul class="members">${members}</ul>
      ${
        isHost
          ? `<div class="row">
              <button class="btn small" data-act="add-cpu" ${r.members.length >= 5 ? 'disabled' : ''}>CPUを入れる</button>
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

const revealing = (g: TableView) => g.phase === 'show' || ((g.phase === 'end' || g.phase === 'over') && !!g.result);

function outcomeLabel(g: TableView, i: number): string {
  const p = g.players[i];
  const r = g.result;
  if (p.out && !(r && r.eliminated.includes(i))) return '<span class="badge out">脱落</span>';
  if (p.folded) return '<span class="badge dim">撤退</span>';
  if (revealing(g) && p.challenged) {
    if (p.fellAt) return `<span class="badge bad">${p.fellAt}体目で力尽きた</span>`;
    if (g.phase !== 'show' && r) {
      const won = r.winners.includes(i);
      const m = r.margins[i];
      return `<span class="badge ${won ? 'good' : ''}">${won ? '報酬獲得' : '踏破'}${m != null ? ` 余力${m}` : ''}</span>`;
    }
    return '<span class="badge">進行中</span>';
  }
  if (p.challenged) return '<span class="badge gold">挑む</span>';
  if (g.phase === 'shop') return p.acted ? '<span class="badge dim">準備完了</span>' : p.out ? '' : '<span class="badge think">装備を選んでいる</span>';
  if (g.phase === 'decide') {
    if (p.decision) return `<span class="badge gold">${p.decision === 'go' ? '挑むと決めた' : '撤退すると決めた'}</span>`;
    return p.acted ? '<span class="badge dim">決めた</span>' : '<span class="badge think">考えている</span>';
  }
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
  const p = g.players[i];
  if (r.deadline == null || !acting(g) || p.acted || p.folded || p.out) return '';
  return `<div class="timer" data-deadline="${r.deadline}" data-total="${r.members[i]?.connected ? r.tuning.actionSeconds * 1000 : 6000}"><i></i></div>`;
}

/** 力尽きた人：落ちた瞬間だけ揺らし、その後は赤い枠のまま */
function fellClass(g: TableView, i: number): string {
  const p = g.players[i];
  if (!p.fellAt) return '';
  const before = prev?.game && prev.game.handNo === g.handNo ? prev.game.players[i]?.fellAt : null;
  return before ? 'dead' : 'dead fell';
}

/** ソロのデバッグ：CPU の手札と装備を覗く */
function peekOf(r: RoomView, i: number): { hand: number[] | null; equip: number[] | null } {
  const g = r.game!;
  const p = g.players[i];
  const on = r.solo && dbg.peek && g.debug && !p.out;
  return { hand: p.hand ?? (on ? g.debug!.hands[i] : null), equip: p.equip ?? (on ? g.debug!.equips[i] : null) };
}

function renderSeat(r: RoomView, i: number): string {
  const g = r.game!;
  const p = g.players[i];
  const m = r.members[i];
  const turn = acting(g) && !p.acted && !p.folded && !p.out;
  const pk = peekOf(r, i);
  const hand = pk.hand;
  const drank = p.drank != null ? `<div class="drank">一杯 → ${esc(g.patrons[p.drank].name)}</div>` : '';
  const hintPeek = r.solo && dbg.peek && g.debug?.hints[i] ? `<div class="peek">「${esc(g.debug.hints[i]!)}」</div>` : '';
  const cls = ['seat', turn ? 'turn' : '', p.folded ? 'folded' : '', p.out ? 'out' : '', fellClass(g, i)].join(' ');
  return `<div class="${cls}" data-seat="${i}">
    <div class="who"><span class="nm">${esc(p.name)}</span>${m && !m.connected && !m.cpu ? '<span class="tag dim">切断</span>' : ''}</div>
    <div class="chips num">${p.chips}</div>
    <div class="mini">${hand && hand.length ? hand.map((v) => `<span class="mc ${p.hand ? '' : 'ghost'}">${v}</span>`).join('') : p.out ? '' : '<span class="mc back"></span><span class="mc back"></span>'}</div>
    ${equipRow({ ...p, equip: pk.equip })}
    <div class="state">${p.spent > 0 && acting(g) ? `<span class="bet num">−${p.spent}</span>` : ''}${outcomeLabel(g, i)}</div>
    ${drank}${hintPeek}
    ${timerBar(r, i)}
    ${deltaFloat(g, i)}
  </div>`;
}

/** 自分の装備で無効になる魔物（見えている分だけで判断） */
function myKilled(g: TableView, board: (number | null)[]): number[] {
  const me = g.players[g.you ?? 0];
  if (revealing(g) && g.result && g.phase !== 'show') return g.result.killed[g.you ?? 0] ?? [];
  return me.equip && !me.out && !me.folded ? killedBy(me.equip, board) : [];
}

/** 自分の今の余力（見えている魔物だけで計算） */
function myMargin(g: TableView, board: (number | null)[]): number | null {
  const me = g.players[g.you ?? 0];
  if (!me.hand || me.out || me.folded) return null;
  return margin(me.hand, me.equip ?? [], board);
}

function renderBoard(g: TableView): string {
  const shown = replayShown ?? g.shown;
  const prevShown = replayShown != null ? replayShown - 1 : prev?.game && prev.game.handNo === g.handNo ? prev.game.shown : 0;
  const vals = replayShown != null && g.debug ? g.debug.board.map((c, i) => (i < shown ? c : null)) : g.board;
  const n = vals.length;
  const bAt = n - 2;
  const killed = myKilled(g, vals);
  const cards: string[] = [];
  for (let i = 0; i < n; i++) {
    const v = vals[i];
    const fresh = v != null && i >= prevShown;
    if (v != null) cards.push(card(v, 'dungeon', `${fresh ? 'flip' : ''} ${i >= bAt ? 'boss-open' : ''} ${fresh && i >= bAt ? 'slam' : ''} ${killed.includes(i) ? 'killed' : ''}`));
    else if (i >= bAt) cards.push(card(null, 'boss', acting(g) ? 'breathe' : g.phase === 'show' ? 'tense' : ''));
    else cards.push(card(null, 'slot'));
  }
  const F = sum(vals.filter((x): x is number => x != null).map(dVal));
  const bumped = prev?.game && prev.game.handNo === g.handNo && prev.game.boardSum !== g.boardSum;
  const gone = g.phase === 'end' && g.result && g.result.winners.length === 0;
  const mm = myMargin(g, vals);
  return `<section class="dungeon">
    <div class="dlabel">ダンジョン <b class="num">${g.handNo}</b>/${g.dungeons}<span class="dim">　魔物 ${n} 体・伏せ ${n - Math.min(shown, n)} 体</span></div>
    <div class="cards"><div class="grp">${cards.slice(0, bAt).join('')}</div><div class="grp bossgrp">${cards.slice(bAt).join('')}</div></div>
    <div class="fsum ${bumped || replayShown != null ? 'bump' : ''}">
      <span class="fl">見えている魔物</span>
      <span class="fn num">${F}</span>
      ${shown < n ? `<span class="fq">＋伏せ ${n - shown}体</span>` : '<span class="fq final">全員判明</span>'}
    </div>
    ${mm != null && !g.players[g.you ?? 0].folded ? `<div class="mymargin ${mm < 0 ? 'bad' : ''}">あなたの余力（見えている分）<b class="num">${mm >= 0 ? '+' : ''}${mm}</b></div>` : ''}
    <div class="pot ${gone ? 'vanish' : ''}">
      <span class="pl">報酬</span><span class="pn num">${g.reward}</span>
      ${gone ? '<span class="pv">誰の手にも渡らなかった</span>' : ''}
    </div>
  </section>`;
}

function renderTavern(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  const canBuy = canBuyDrink(g);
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
    : `<div class="hint none">${canBuy ? 'ボスについて何か聞けるかもしれない' : me.drank == null && acting(g) && !me.folded && !me.out ? 'コインが足りないと奢れない' : ''}</div>`;
  return `<section class="tavern">
    <div class="tlabel">酒場<span class="dim">　一杯 <b class="num">${g.drinkPrice}</b></span></div>
    <div class="patrons">${pats}</div>
    ${hint}
  </section>`;
}

function debugOdds(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  if (!r.solo || !dbg.bust || !me.hand || me.out || me.folded || !acting(g)) return '';
  const o = estimate(situation(g, you), Math.random, 400);
  return `<div class="risk num">踏破 ${Math.round(o.clear * 100)}%・報酬 ${Math.round(o.win * 100)}%</div>`;
}

/** 装備のカード（プレイボード用） */
function equipCard(e: number | null): string {
  if (e == null) return '<div class="ecard slot"></div>';
  if (isCharm(e)) {
    const a = charmAttr(e);
    return `<div class="ecard charm" style="--ac:${ATTR_COLOR[a]}"><span class="ev">${ATTR_MARK[a]}</span><span class="el">${ATTR_NAME[a]}の護符</span></div>`;
  }
  return `<div class="ecard weapon"><span class="ev">+${e}</span><span class="el">武器</span></div>`;
}

/** 手札を押している間だけ表を見る */
let peekHold = false;

/** 自分のプレイボード：左にコイン、右上に装備、右下に手札 */
function renderMyBoard(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  const hand = me.hand ?? [];
  const equip = me.equip ?? [];
  const open = revealing(g) && me.challenged;
  const fresh = prev?.game?.handNo !== g.handNo;
  const slots = Math.max(3, equip.length);
  const eq = Array.from({ length: slots }, (_, k) => equipCard(equip[k] ?? null)).join('');
  const cards = hand.length
    ? hand.map((v) => `<div class="hcard ${fresh ? 'deal' : ''}"><div class="hface">${card(v, 'adv')}</div><div class="hback">${card(null, 'back')}</div></div>`).join('')
    : card(null, 'back') + card(null, 'back');
  const canPeek = hand.length && !open && !me.out;
  return `<section class="myboard ${acting(g) && !me.acted && !me.folded && !me.out ? 'turn' : ''} ${me.folded ? 'folded' : ''} ${fellClass(g, you)}" data-seat="${you}">
    <div class="mb-coins">
      <div class="coinpile" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <div class="mb-num"><b class="num">${me.chips}</b><span class="dim">コイン</span></div>
      ${me.spent > 0 && acting(g) ? `<span class="bet num">−${me.spent}</span>` : ''}
      ${deltaFloat(g, you)}
    </div>
    <div class="mb-right">
      <div class="mb-label dim">装備</div>
      <div class="mb-equip">${eq}</div>
      <div class="mb-label dim">手札${canPeek ? '<span class="peeknote">押している間だけ見える</span>' : ''}</div>
      <div class="mb-hand ${open || (peekHold && canPeek) ? 'open' : ''} ${canPeek ? 'can-peek' : ''}">${cards}</div>
    </div>
    <div class="mb-state">${outcomeLabel(g, you)}${debugOdds(r)}</div>
    ${timerBar(r, you)}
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
    const last = g.handNo >= g.dungeons;
    return `<div class="actions"><button class="btn primary wide" data-act="next" ${ready ? 'disabled' : ''}>${ready ? 'ほかの人を待っています' : last ? '結果を見る' : '次のダンジョンへ'}${r.nextAt ? ` <span class="num countdown" data-until="${r.nextAt}"></span>` : ''}</button></div>`;
  }
  if (!L) {
    let msg = '';
    if (g.phase === 'show') msg = g.shown >= g.board.length - 1 ? '最後の1体…' : g.shown >= g.board.length - 2 ? 'ボスが現れる…' : '奥へ進む…';
    else if (me.out) msg = '脱落しました。観戦中';
    else if (me.folded) msg = 'このダンジョンからは撤退しました';
    else {
      const left = g.players.filter((p) => !p.acted && !p.folded && !p.out).length;
      msg = `ほかの人を待っています（あと ${left} 人）`;
    }
    return `<div class="actions wait">${msg}</div>`;
  }
  if (L.phase === 'shop') {
    const why = !L.canBuy ? (g.equipLeft === 0 ? '売り切れ' : 'コイン不足') : '';
    return `<div class="actions">
      <div class="dim small center">${g.street === 0 ? '買い物（1回目）' : '買い物（2回目・最後）'}　装備の残り ${g.equipLeft} 枚</div>
      <div class="row">
        <button class="btn gold" data-act="buy" ${L.canBuy ? '' : 'disabled'}>装備を買う <span class="num">${L.price}</span>${why ? `<span class="dim small">（${why}）</span>` : ''}</button>
        <button class="btn" data-act="pass">${me.equipCount ? '準備を終える' : '買わない'}</button>
      </div>
    </div>`;
  }
  return `<div class="actions">
    <div class="row">
      <button class="btn" data-act="retreat">撤退する</button>
      <button class="btn gold" data-act="go" ${L.canGo ? '' : 'disabled'}>挑む${L.entry ? `（入場料 <span class="num">${L.entry}</span>）` : ''}</button>
    </div>
  </div>`;
}

function renderResultSheet(g: TableView): string {
  if (g.phase !== 'end' || !g.result) return '';
  const r = g.result;
  const you = g.you ?? 0;
  const nm = (i: number) => (i === you ? 'あなた' : esc(g.players[i].name));
  let head: string;
  if (r.winners.length) head = `${r.winners.map(nm).join('・')}が報酬 ${r.reward} を獲得`;
  else if (r.margins.some((m) => m != null)) head = '誰も踏破できなかった';
  else head = '誰も挑まなかった';
  const rows = r.margins
    .map((m, i) => (m == null ? '' : `<li><span>${nm(i)}</span><span class="num">${m >= 0 ? '+' : ''}${m}</span><span>${r.winners.includes(i) ? '<em class="good">獲得</em>' : m < 0 ? '<em class="bad">力尽きた</em>' : '踏破'}</span></li>`))
    .join('');
  const mine = r.delta[you];
  const enter = prev?.game?.phase !== 'end' || prev.game.handNo !== g.handNo;
  return `<div class="sheet ${enter ? 'enter' : ''}">
    <div class="sheet-head">${head}</div>
    <div class="dim small">魔物の合計 <b class="num">${r.F}</b>　余力＝手札＋武器−（護符で消した後の魔物）</div>
    ${rows ? `<ul class="pots">${rows}</ul>` : ''}
    <div class="mine-delta ${mine > 0 ? 'good' : mine < 0 ? 'bad' : ''}">このダンジョンの収支 <b class="num">${mine > 0 ? '+' : ''}${mine}</b></div>
  </div>`;
}

function renderOver(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const order = g.players.map((_, i) => i).sort((a, b) => g.players[b].chips - g.players[a].chips);
  const head = g.draw ? '引き分け' : g.winner === you ? 'あなたの勝ち' : `${esc(g.players[g.winner ?? 0].name)}の勝ち`;
  return `<div class="over ${prev?.game?.phase !== 'over' ? 'enter' : ''}">
    <div class="over-head ${g.winner === you ? 'win' : ''}">${head}</div>
    <div class="dim">${g.handNo} のダンジョンを巡った</div>
    <ol class="ranking">${order.map((i) => `<li class="${i === g.winner ? 'top' : ''}"><span>${esc(g.players[i].name)}${i === you ? '（あなた）' : ''}</span><span class="num">${g.players[i].chips}</span></li>`).join('')}</ol>
    <div class="stats">
      <div><span class="dim">装備に使った</span><b class="num">${g.stats.spent}</b></div>
      <div><span class="dim">入場料と酒代</span><b class="num">${g.stats.entry + g.stats.drinks}</b></div>
      <div><span class="dim">手にした報酬</span><b class="num">${g.stats.rewards}</b></div>
      <div><span class="dim">取られなかった報酬</span><b class="num">${g.stats.unclaimed}</b></div>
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
    ${box('bust', '自分の踏破の見込みを表示')}
    ${box('peek', 'CPUの手札・装備と聞いたヒントを見る')}
    ${box('kinds', '客のヒントの種類を見る')}
    <div class="row wrap">
      <button class="btn small ghost" data-fx="flip">伏せ札のめくりを再生</button>
      <button class="btn small ghost" data-fx="vanish">報酬が消える演出を再生</button>
      <button class="btn small ghost" data-fx="fell">力尽きる演出を再生</button>
    </div>
  </details>`;
}

function metaLine(g: TableView): string {
  return `<span>ダンジョン <b class="num">${g.handNo}</b>/${g.dungeons}</span>
    <span>報酬 <b class="num">${g.reward}</b></span>
    <span class="dim">${g.phase === 'shop' ? (g.street === 0 ? '買い物1' : '買い物2') : g.phase === 'decide' ? '挑むか撤退か' : g.phase === 'show' ? '踏破' : ''}</span>`;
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
      <div class="meta">${metaLine(g)}</div>
      <span class="status ${status}">${status === 'open' ? '' : '再接続中…'}</span>
    </header>
    ${r.solo ? '' : `<div class="roomcode dim small">合言葉 <b class="num">${esc(r.code)}</b></div>`}
    ${renderBoard(g)}
    <section class="seats n${g.players.length - 1}">${seatOrder(g).map((i) => renderSeat(r, i)).join('')}</section>
    ${g.phase === 'over' ? renderOver(r) : renderResultSheet(g)}
    ${renderMyBoard(r)}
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
  return acting(g) && me.drank == null && !me.folded && !me.out && me.chips >= g.drinkPrice;
}

function seatTag(r: RoomView, i: number): string {
  const g = r.game!;
  const p = g.players[i];
  const m = r.members[i];
  const turn = acting(g) && !p.acted && !p.folded && !p.out;
  const pk = peekOf(r, i);
  const hand = pk.hand;
  const hintPeek = r.solo && dbg.peek && g.debug?.hints[i] ? `<div class="peek">「${esc(g.debug.hints[i]!)}」</div>` : '';
  const cls = ['tag3d', 'seat3d', turn ? 'turn' : '', p.folded ? 'folded' : '', p.out ? 'out' : '', fellClass(g, i)].join(' ');
  return `<div class="${cls}" data-anchor="seat-${i}">
    <div class="who"><span class="nm">${esc(p.name)}</span>${m && !m.connected && !m.cpu ? '<span class="tag dim">切断</span>' : ''}</div>
    <div class="line"><span class="chips num">${p.chips}</span>${p.spent > 0 && acting(g) ? `<span class="bet num">−${p.spent}</span>` : ''}</div>
    ${hand && hand.length && !p.hand ? `<div class="mini">${hand.map((v) => `<span class="mc ghost">${v}</span>`).join('')}</div>` : ''}
    ${equipRow({ ...p, equip: pk.equip })}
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
  const vals = replayShown != null && g.debug ? g.debug.board.map((c, i) => (i < shown ? c : null)) : g.board;
  const F = sum(vals.filter((x): x is number => x != null).map(dVal));
  const bumped = prev?.game && prev.game.handNo === g.handNo && prev.game.boardSum !== g.boardSum;
  const gone = g.phase === 'end' && g.result && g.result.winners.length === 0;
  const mm = myMargin(g, vals);
  const killed = myKilled(g, vals);
  return `<div class="board3d" data-anchor="board" data-align="below">
    <div class="fsum ${bumped || replayShown != null ? 'bump' : ''}"><span class="fl">見えている魔物</span><span class="fn num">${F}</span><span class="fq ${shown >= vals.length ? 'final' : ''}">${shown < vals.length ? `＋伏せ ${vals.length - shown}体` : '全員判明'}</span></div>
    <div class="pot ${gone ? 'vanish' : ''}"><span class="pl">報酬</span><span class="pn num">${g.reward}</span>${gone ? '<span class="pv">誰の手にも渡らなかった</span>' : ''}${mm != null ? `<span class="mymargin ${mm < 0 ? 'bad' : ''}">あなたの余力 <b class="num">${mm >= 0 ? '+' : ''}${mm}</b>${killed.length ? `<span class="dim">（護符で${killed.length}体無効）</span>` : ''}</span>` : ''}</div>
  </div>`;
}

function renderHud(r: RoomView): string {
  const g = r.game!;
  const you = g.you ?? 0;
  const me = g.players[you];
  const log = g.log.slice().reverse().map((l) => `<div class="${l.k ?? ''}">${esc(l.t)}</div>`).join('');
  const hintLine = g.myHint
    ? `<div class="hintline ${prev?.game?.myHint ? '' : 'enter'}"><span class="who">${esc(g.patrons[g.myHint.patron].name)}</span>「${esc(g.myHint.line)}」</div>`
    : canBuyDrink(g) && !lookCounter
      ? `<div class="hintline none">視線を上げると、カウンターの客に一杯奢れる</div>`
      : '';
  const busy = acting(g) && !me.acted && !me.folded && !me.out;
  return `<header class="bar3d">
      <button class="btn ghost small" data-act="leave">退出</button>
      <div class="meta">${metaLine(g)}${r.solo ? '' : `<span class="dim">合言葉 <b class="num">${esc(r.code)}</b></span>`}</div>
      <span class="status ${status}">${status === 'open' ? '' : '再接続中…'}</span>
    </header>
    ${boardTag(g)}
    ${seatOrder(g).map((i) => seatTag(r, i)).join('')}
    ${g.patrons.map((_, k) => patronTag(r, k)).join('')}
    <button class="btn look-btn" data-act="look">${lookCounter ? '卓へ戻る' : 'カウンターを見る'}</button>
    ${me.hand?.length && !me.out && !me.folded && !revealing(g) ? `<div class="peekhint" data-anchor="myhand" data-align="center">長押しで見る</div>` : ''}
    <div class="mytag ${busy ? 'turn' : ''} ${fellClass(g, you)}" data-anchor="mycoins" data-align="center">
      <span class="chips num">${me.chips}</span>
      ${me.spent > 0 && acting(g) ? `<span class="bet num">−${me.spent}</span>` : ''}
      ${deltaFloat(g, you)}
    </div>
    ${g.phase === 'over' ? `<div class="center-sheet">${renderOver(r)}</div>` : ''}
    <div class="dock">
      ${g.phase === 'end' ? renderResultSheet(g) : ''}
      ${hintLine}
      <div class="me3d ${busy ? 'turn' : ''} ${fellClass(g, you)}">
        ${outcomeLabel(g, you)}
        ${debugOdds(r)}
        ${timerBar(r, you)}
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

/** 持ち時間バーと「次のダンジョンまで」の秒数だけを更新する */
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
    case 'buy':
    case 'pass':
    case 'go':
    case 'retreat':
      return conn?.send({ type: 'act', action: { type: act } });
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

// 手札は押している間だけ表を見る
app.addEventListener('pointerdown', (ev) => {
  const h = (ev.target as HTMLElement).closest<HTMLElement>('.mb-hand.can-peek');
  if (!h) return;
  peekHold = true;
  h.classList.add('open');
});
const endPeek = () => {
  if (!peekHold) return;
  peekHold = false;
  app.querySelectorAll('.mb-hand.can-peek.open').forEach((el) => el.classList.remove('open'));
};
window.addEventListener('pointerup', endPeek);
window.addEventListener('pointercancel', endPeek);
app.addEventListener('contextmenu', (ev) => {
  if ((ev.target as HTMLElement).closest('.mb-hand')) ev.preventDefault();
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
    for (let n = g.debug.board.length - 2; n <= g.debug.board.length; n++) steps.push(n);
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
