// SCRAP DEALERS クライアント
import './style.css';
import { BALANCE, SLOT_LABEL, SLOT_NAMES, SLOT_TYPE, type SlotName } from '../rules/constants';
import { type Card, cardLabel, cardSlotType, chassisDef } from '../rules/cards';
import { computeStats } from '../rules/build';
import { bestBuild, defaultOrder, defaultScrapIndex, effectiveDps, pickToSlots, type SlotPick } from '../rules/evaluate';
import { evaluateHand } from '../rules/hand';
import type { MatchState } from '../game/match';
import type { ServerMsg, View, Seat, Unit } from '../game/protocol';
import { type Connection, WsConnection, createRoom } from './net';
import { LocalHost } from './local';
import { Replay, atbRatio, reloadRatio, type ReplayFrame } from './replay';
import { robotSvg } from './robot';
import {
  HELP_HTML,
  cardHtml,
  miniCard,
  chassisHtml,
  esc,
  fmt,
  pct,
  statsHtml,
  timerHtml,
  unitHtml,
  warnFor,
} from './ui';

const SOLO_ONLY = import.meta.env.VITE_SOLO === 'true';

type Screen = 'title' | 'join' | 'game';

interface AppState {
  screen: Screen;
  conn: Connection | null;
  view: View | null;
  clockOffset: number;
  name: string;
  handCount: number;
  codeInput: string;
  busy: boolean;
  error: string;
  toast: string;
  status: 'connecting' | 'open' | 'closed';
  modal: null | 'units' | 'help' | 'menu' | 'estimate' | 'chassis';
  equipKey: string;
  pick: SlotPick;
  selected: number | null;
  swapKey: string;
  swapCard: number | null;
  scrapKey: string;
  scrapPick: number | null;
  order: string[] | null;
  replayKey: string;
  replay: Replay | null;
  replayDone: boolean;
}

const load = (k: string, d: string) => {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
};
const save = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* 保存できない環境 */
  }
};

const st: AppState = {
  screen: 'title',
  conn: null,
  view: null,
  clockOffset: 0,
  name: load('sd-name', ''),
  handCount: Number(load('sd-hands', String(BALANCE.match.handCount))) || BALANCE.match.handCount,
  codeInput: '',
  busy: false,
  error: '',
  toast: '',
  status: 'open',
  modal: null,
  equipKey: '',
  pick: {},
  selected: null,
  swapKey: '',
  swapCard: null,
  scrapKey: '',
  scrapPick: null,
  order: null,
  replayKey: '',
  replay: null,
  replayDone: false,
};

const root = document.getElementById('app')!;
const now = () => Date.now() + st.clockOffset;
const opp = (s: Seat): Seat => (s === 0 ? 1 : 0);

// ------------------------------------------------------------------ 接続
function attach(conn: Connection) {
  st.conn?.close();
  st.conn = conn;
  st.view = null;
  st.screen = 'game';
  st.replay = null;
  st.replayKey = '';
  conn.onStatus = (s) => {
    st.status = s;
    render();
  };
  conn.onMessage = (m: ServerMsg) => onServer(m);
  render();
}

function onServer(m: ServerMsg) {
  if (m.type === 'state') {
    st.clockOffset = m.view.serverNow - Date.now();
    st.view = m.view;
    syncLocal();
    render();
  } else if (m.type === 'error') {
    if (!st.view) {
      st.conn?.close();
      st.conn = null;
      st.screen = 'join';
      st.error = m.message;
      render();
    } else toast(m.message);
  } else if (m.type === 'joined') {
    if (!st.conn?.solo) history.replaceState(null, '', `#${m.code}`);
  }
}

function send(msg: Parameters<Connection['send']>[0]) {
  st.conn?.send(msg);
}

let toastTimer: number | undefined;
function toast(msg: string) {
  st.toast = msg;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    st.toast = '';
    render();
  }, 3200);
  render();
}

/** ビュー更新時に、画面ローカルの選択状態を文脈に合わせて初期化する */
function syncLocal() {
  const v = st.view!;
  const pr = v.prize;
  if (v.phase === 'prize' && pr && pr.winner === v.you && pr.mode === 'build') {
    const key = `${v.handNo}`;
    if (st.equipKey !== key) {
      st.equipKey = key;
      st.pick = { ...(pr.suggestion ?? {}) };
      st.selected = null;
    }
  }
  if (v.phase === 'prize' && pr && pr.winner === v.you && pr.mode === 'swap') {
    const key = `${v.handNo}`;
    if (st.swapKey !== key) {
      st.swapKey = key;
      st.swapCard = null;
    }
  }
  if (v.phase === 'prize' && pr && pr.scrapSeat === v.you) {
    const key = `${v.handNo}`;
    if (st.scrapKey !== key) {
      st.scrapKey = key;
      st.scrapPick = defaultScrapIndex(pr.board, v.myStock);
    }
  }
  if (v.phase === 'order') {
    const mine = v.players[v.you].units;
    if (!st.order || st.order.length !== mine.length || !st.order.every((id) => mine.some((u) => u.id === id))) {
      st.order = defaultOrder(mine.map((u) => ({ id: u.id, stats: computeStats(u.chassisId, u.slots) })));
    }
  } else if (v.phase !== 'end') st.order = null;
  if (v.phase === 'end' && v.battle) {
    const key = JSON.stringify(v.battle.orders) + v.battle.log.length + v.history.length;
    if (st.replayKey !== key) {
      st.replayKey = key;
      const names: Record<string, string> = {};
      for (const p of v.players) for (const u of p.units) names[u.id] = chassisDef(u.chassisId).name;
      st.replay = new Replay(v.battle.log, names);
      st.replayDone = v.battle.log.length <= 1;
      lastFrame = performance.now();
    }
  }
  // ソロ：リロードしても続きから遊べるようにする
  if (st.conn instanceof LocalHost) {
    const hot = (window as unknown as { claude?: { hot?: { snapshot: (f: () => unknown) => void } } }).claude?.hot;
    const host = st.conn;
    hot?.snapshot(() => ({ solo: host.match.s }));
  }
}

// ------------------------------------------------------------------ 描画
function render() {
  let html = '';
  if (st.screen === 'title') html = titleScreen();
  else if (st.screen === 'join') html = joinScreen();
  else html = gameScreen();
  root.innerHTML = `${html}${modalHtml()}${st.toast ? `<div class="toast" role="status">${esc(st.toast)}</div>` : ''}`;
  tickTimers();
  tickRings();
  if (st.view?.phase === 'end') drawBattle();
}

function titleScreen(): string {
  return `<main class="title">
    <div class="hero">
      <div class="bots">${robotSvg('titan', {
        lshoulder: { id: 22, mk: 10, suit: 'ballista' },
        rshoulder: { id: 21, mk: 9, suit: 'ballista' },
        larm: { id: 7, mk: 8, suit: 'assault' },
        core: { id: 25, mk: 13, suit: 'ballista' },
      })}${robotSvg(
        'falcon',
        {
          larm: { id: 28, mk: 3, suit: 'beam' },
          rarm: { id: 29, mk: 4, suit: 'beam' },
          lshoulder: { id: 40, mk: 2, suit: 'cannon' },
          core: { id: 50, mk: 12, suit: 'cannon' },
        },
        { flip: true },
      )}</div>
      <h1>SCRAP DEALERS</h1>
      <p class="lead">賭けているのはチップではない。最終決戦に出す機体そのものだ。</p>
      <p class="sub">ホールデムで素体と装備を競り落とし、最大3体のロボットを組み上げて勝ち抜き戦で決着をつける2人用ゲーム。</p>
    </div>
    <section class="panel form">
      <label for="name">プレイヤー名</label>
      <input id="name" maxlength="16" placeholder="例：スクラップ屋" value="${esc(st.name)}" autocomplete="nickname">
      <label for="hands">ハンド数</label>
      <div class="seg" role="radiogroup" id="hands">${BALANCE.match.handCountOptions
        .map((n) => `<button data-act="hands" data-n="${n}" class="${st.handCount === n ? 'on' : ''}" role="radio" aria-checked="${st.handCount === n}">${n}ハンド</button>`)
        .join('')}</div>
      <button class="big primary" data-act="solo">CPUと対戦する</button>
      ${
        SOLO_ONLY
          ? `<p class="note">このページはソロ版です。友達との2人対戦は Cloudflare にデプロイした版（合い言葉で入室）で遊べます。</p>`
          : `<div class="row2"><button class="big" data-act="create" ${st.busy ? 'disabled' : ''}>部屋を作る</button><button class="big" data-act="gojoin">合い言葉で参加</button></div>`
      }
      ${st.error ? `<p class="err">${esc(st.error)}</p>` : ''}
      <button class="link" data-act="help">遊び方とルール</button>
    </section></main>`;
}

function joinScreen(): string {
  return `<main class="title"><section class="panel form">
    <h2>合い言葉で参加</h2>
    <label for="name">プレイヤー名</label>
    <input id="name" maxlength="16" value="${esc(st.name)}" autocomplete="nickname">
    <label for="code">合い言葉（4文字）</label>
    <input id="code" class="code" maxlength="4" autocapitalize="characters" autocomplete="off" value="${esc(st.codeInput)}" placeholder="例：K7QX">
    <button class="big primary" data-act="join">入室する</button>
    ${st.error ? `<p class="err">${esc(st.error)}</p>` : ''}
    <button class="link" data-act="back">戻る</button></section></main>`;
}

function gameScreen(): string {
  const v = st.view;
  if (!v) return `<main class="center"><p class="wait">${st.status === 'closed' ? '再接続しています…' : '接続しています…'}</p></main>`;
  const conn = st.status !== 'open' ? `<div class="banner">接続が切れました。再接続しています…</div>` : '';
  switch (v.phase) {
    case 'lobby':
      return conn + lobbyScreen(v);
    case 'bet':
    case 'result':
      return conn + tableScreen(v);
    case 'prize': {
      const pr = v.prize!;
      if (pr.winner === v.you && !pr.done) return conn + (pr.mode === 'build' ? equipScreen(v) : swapScreen(v));
      if (pr.scrapSeat === v.you && !pr.scrapDone) return conn + scrapScreen(v);
      return conn + tableScreen(v);
    }
    case 'order':
      return conn + orderScreen(v);
    case 'end':
      return conn + battleScreen(v);
  }
}

function lobbyScreen(v: View): string {
  const me = v.players[v.you];
  const o = v.players[opp(v.you)];
  return `<main class="center"><section class="panel lobby">
    <h2>ロビー</h2>
    <p>合い言葉を相手に伝えてください</p>
    <div class="codebig" aria-label="合い言葉">${esc(v.code)}</div>
    <p class="sm">${v.handCount}ハンド制 · 持ち点 ${fmt(BALANCE.match.startingChips)}</p>
    <ul class="seats">
      <li><b>${esc(me.name)}</b>（あなた）<span class="${me.ready ? 'ok' : ''}">${me.ready ? '準備完了' : '未準備'}</span></li>
      <li>${o.present ? `<b>${esc(o.name)}</b>` : '<i>相手を待っています…</i>'}<span class="${o.ready ? 'ok' : ''}">${o.present ? (o.ready ? '準備完了' : '未準備') : ''}</span></li>
    </ul>
    <button class="big primary" data-act="ready" ${me.ready ? 'disabled' : ''}>${me.ready ? '相手の準備を待っています' : '準備完了'}</button>
    <button class="link" data-act="leave">タイトルに戻る</button>
  </section></main>`;
}

function lastActionText(v: View, seat: Seat): string {
  const h = v.hand;
  if (!h) return '';
  const acts = h.actions.filter((a) => a.seat === seat && a.street === h.street && a.action !== 'blind');
  const a = acts[acts.length - 1];
  if (!a) return '';
  const label = { check: 'チェック', bet: 'ベット', call: 'コール', raise: 'レイズ', fold: '降りた', shortcall: '残骸コール', blind: 'ブラインド' }[a.action];
  return `<span class="lastact">${label}${a.amount ? ` ${fmt(a.amount)}` : ''}</span>`;
}

function estimatePanel(v: View): string {
  const h = v.hand!;
  const me = v.players[v.you];
  if (me.units.length >= BALANCE.match.maxUnits)
    return `<div class="estimate"><h3>獲得時の想定</h3><p>3体そろっています。勝つと場の1枚で既存機体の1スロットを差し替えます（素体は破棄）。相手に素体を渡さないこと自体が報酬です。</p></div>`;
  const board = v.outcome?.board ?? h.board;
  const pool = [...board, ...v.myStock];
  const r = bestBuild(h.chassis.id, pool, { boardCount: board.length });
  const remaining = 5 - board.length;
  return `<div class="estimate"><h3>獲得時の想定（最良構成）<small>${remaining ? `場${board.length}/5枚＋ストックで試算` : '場5枚＋ストック'}</small></h3>
    ${statsHtml(r.stats, { dps: r.dps })}
    <div class="sm">${SLOT_NAMES.filter((s) => r.slots[s])
      .map((s) => `${SLOT_LABEL[s]} ${esc(cardLabel(r.slots[s]!))}`)
      .join(' · ') || '装備なし'}</div>
    ${warnFor(r.stats)}</div>`;
}

/** 席（アバター＋ポジション＋チップ）。手番ならタイマーのリングを付ける */
function seatHtml(v: View, seat: Seat): string {
  const p = v.players[seat];
  const h = v.hand!;
  const me = seat === v.you;
  const last = p.units[p.units.length - 1];
  const avatar = last ? robotSvg(last.chassisId, last.slots, { flip: !me }) : robotSvg(me ? 'falcon' : 'sentinel', {}, { flip: !me });
  const pos = h.button === seat ? 'BTN/SB' : 'BB';
  const turn = v.phase === 'bet' && h.toAct === seat;
  const ring = turn && v.deadline != null ? ` data-deadline="${v.deadline}" data-total="${BALANCE.timeouts.bet * 1000}"` : '';
  return `<div class="seat ${me ? 'me' : 'them'} ${turn ? 'turn' : ''}">
    <div class="ava ring"${ring}><div class="face">${avatar}</div>${h.button === seat ? '<span class="dbtn">D</span>' : ''}</div>
    <div class="plate"><div class="pos">${esc(p.name)}<small>${pos}</small></div><div class="stack"><i class="chip"></i>${fmt(p.chips)}</div></div>
    <div class="meta">機体 ${p.units.length}/3 · ストック ${p.stockCount}${!p.connected && !st.conn?.solo ? ' · <span class="off">切断中</span>' : ''}</div>
    ${lastActionText(v, seat)}
  </div>`;
}

function betChip(v: View, seat: Seat): string {
  const h = v.hand!;
  const amt = v.phase === 'bet' ? h.roundContrib[seat] : 0;
  return `<div class="betchip ${seat === v.you ? 'me' : 'them'}">${amt ? `<i class="chip"></i><span>${fmt(amt)}</span>` : ''}</div>`;
}

function tableScreen(v: View): string {
  const h = v.hand!;
  const o = opp(v.you);
  const out = v.outcome;
  const board = out ? out.board : h.board;
  const myCards = [...h.myHole, ...board];
  const rank = myCards.length >= 2 ? evaluateHand(myCards) : null;
  const myMadeShow = out?.ranks ? new Set(out.ranks[v.you].madeIds) : new Set(rank?.madeCards.map((c) => c.id) ?? []);
  const oppHole = out?.holes?.[o];
  const oppMade = new Set(out?.ranks?.[o].madeIds ?? []);
  const boardHtml = Array.from({ length: 5 }, (_, i) => {
    const c = board[i];
    return c ? miniCard(c, { chassisId: h.chassis.id, cls: myMadeShow.has(c.id) ? 'made' : '' }) : '<div class="mcard slotx"></div>';
  }).join('');
  const oppCards = oppHole
    ? oppHole.map((c) => miniCard(c, { cls: oppMade.has(c.id) ? 'made' : '' })).join('')
    : '<div class="mcard backc"></div><div class="mcard backc"></div>';
  const myHole = h.myHole.map((c, i) => cardHtml(c, { cls: `fan f${i} ${myMadeShow.has(c.id) ? 'made' : ''}` })).join('');
  const d = chassisDef(h.chassis.id);
  const apt = ['✕', '△', '◯', '◎'];
  const me = v.players[v.you];
  let est = '';
  if (me.units.length >= BALANCE.match.maxUnits) est = '3体保有：勝つと1スロット差し替え';
  else {
    const r = bestBuild(h.chassis.id, [...board, ...v.myStock], { boardCount: board.length });
    est = `想定 DPS <b>${r.dps.toFixed(1)}</b> · ${r.stats.totalWeight}<em class="cat">${r.stats.category}</em> · 間隔 ${r.stats.interval.toFixed(2)}s · 回避 ${pct(r.stats.avoid)}`;
  }
  const burned = h.contrib[0] + h.contrib[1];
  return `<main class="tbl">
    <header class="hud"><button class="menu" data-act="menu" aria-label="メニュー"><i></i><i></i><i></i></button>
      <div class="hinfo"><div>ハンド <b>${h.handNo}</b> / ${v.handCount}</div><span>SB ${fmt(h.sb)} / BB ${fmt(h.bb)}</span></div>
      <button class="mini" data-act="units">機体を見る</button></header>
    <section class="room">
      <div class="oval">
        <div class="ocards top">${oppCards}</div>
        ${seatHtml(v, o)}
        ${betChip(v, o)}
        <div class="tcenter">
          <button class="prizech ${h.chassis.id === 'junk' ? 'junk' : ''}" data-act="chassis">${robotSvg(h.chassis.id, {})}<span><b>${esc(d.name)}</b><small>重量${d.frameWeight} · HP${d.hp} · エネ<em class="r">${apt[d.engy]}</em> 物理<em class="b">${apt[d.phys]}</em></small></span></button>
          <div class="pot"><i class="chip"></i><b>${fmt(burned)}</b><small>投入計（勝敗に関係なく消える）</small></div>
          <div class="boardrow">${boardHtml}</div>
          <button class="estpill" data-act="estimate">${est}</button>
          <div class="rules">上限 ${fmt(h.cap)}/ハンド · レイズ1回/ラウンド · SCRAP DEALERS</div>
        </div>
        ${betChip(v, v.you)}
        ${seatHtml(v, v.you)}
        <div class="myhole">${myHole}</div>
      </div>
      <div class="capline"><span>このハンドの投入 あなた ${fmt(h.contrib[v.you])} · 相手 ${fmt(h.contrib[o])} / 上限 ${fmt(h.cap)}</span></div>
      <div class="handlabel">${out ? '' : rank ? `現在の役：<b>${esc(rank.label)}</b>` : ''}</div>
    </section>
    <section class="dock">${out ? outcomeBar(v) : actionBar(v)}</section>
  </main>`;
}

function outcomeBar(v: View): string {
  const out = v.outcome!;
  const o = opp(v.you);
  let head: string;
  let detail = '';
  if (out.reason === 'void') {
    head = '完全に同じ役 — ハンド無効';
    detail = '素体は山に戻り、場の装備は流れます。投入したチップは返りません。';
  } else if (out.winner === v.you) {
    head = out.reason === 'fold' ? '相手が降りました — あなたが獲得' : 'あなたの勝ち';
    if (out.ranks) detail = `あなた ${esc(out.ranks[v.you].label)} ／ 相手 ${esc(out.ranks[o].label)}`;
    if (out.shortCall) detail += '<br>残骸コールでの勝利：素体＋場の装備1枚のみ持ち帰れます。';
  } else {
    head = out.reason === 'fold' ? 'あなたは降りました' : '相手の勝ち';
    if (out.ranks) detail = `あなた ${esc(out.ranks[v.you].label)} ／ 相手 ${esc(out.ranks[o].label)}<br>場から1枚をスクラップとして拾えます。`;
  }
  const pr = v.prize;
  if (v.phase === 'prize' && pr) {
    const waits: string[] = [];
    if (!pr.done) waits.push(pr.winner === v.you ? '' : pr.mode === 'build' ? '相手が組み立て中…' : '相手が差し替え中…');
    if (!pr.scrapDone && pr.scrapSeat !== v.you) waits.push('相手がスクラップを選んでいます…');
    return `<section class="outcome ${out.winner === v.you ? 'win' : out.winner == null ? '' : 'lose'}"><h2>${head}</h2><p>${detail}</p><p class="wait">${waits.filter(Boolean).join(' ')}</p>${timerHtml(v.deadline, 60)}</section>`;
  }
  const ready = v.resultReady[v.you];
  return `<section class="outcome ${out.winner === v.you ? 'win' : out.winner == null ? '' : 'lose'}"><h2>${head}</h2><p>${detail}</p>
    <button class="big primary" data-act="next" ${ready ? 'disabled' : ''}>${ready ? '相手を待っています' : '次へ'}</button>${timerHtml(v.deadline, BALANCE.timeouts.handResult)}</section>`;
}

function actionBar(v: View): string {
  const h = v.hand!;
  const l = h.legal;
  if (!l) {
    const who = h.toAct == null ? '' : `${esc(v.players[h.toAct].name)} の番です`;
    return `<section class="actions waiting"><p class="wait">${who}</p>${timerHtml(v.deadline, BALANCE.timeouts.bet)}</section>`;
  }
  const btns: string[] = [];
  if (l.check) btns.push(`<button class="act" data-act="bet" data-a="check">チェック</button>`);
  if (l.call != null)
    btns.push(
      `<button class="act ${l.shortCall ? 'warnb' : ''}" data-act="bet" data-a="call">${l.shortCall ? `残骸コール ${fmt(l.call)}` : `コール ${fmt(l.call)}`}</button>`,
    );
  const sizes = (l.bet.length ? l.bet : l.raise).map((to) => {
    const kind = l.bet.length ? 'bet' : 'raise';
    const add = to - h.roundContrib[v.you];
    const mult = kind === 'bet' ? to / h.bb : (to - h.currentBet) / h.bb;
    const tag = Number.isInteger(mult) && (BALANCE.match.betMultipliers as readonly number[]).includes(mult) ? `BB×${mult}` : '上限まで';
    return `<button class="act amt" data-act="bet" data-a="${kind}" data-n="${to}">${kind === 'bet' ? 'ベット' : 'レイズ'} ${fmt(add)}<small>${tag}</small></button>`;
  });
  btns.push(`<button class="act fold" data-act="bet" data-a="fold">降りる</button>`);
  const left = h.cap - h.contrib[v.you];
  return `<section class="actions"><div class="arow">${btns.join('')}</div>${sizes.length ? `<div class="arow sizes">${sizes.join('')}</div>` : ''}
    <p class="sm">このハンドの上限まで残り ${fmt(left)}${l.shortCall ? ' · 持ち金が足りないため、コールは全額投入の残骸コールになります' : ''}</p>
    ${timerHtml(v.deadline, BALANCE.timeouts.bet)}</section>`;
}

function actionLog(v: View): string {
  const h = v.hand!;
  const street = ['プリフロップ', 'フロップ', 'ターン', 'リバー'];
  const items = h.actions
    .slice(-8)
    .reverse()
    .map((a) => {
      const label = { check: 'チェック', bet: 'ベット', call: 'コール', raise: 'レイズ', fold: '降りる', shortcall: '残骸コール', blind: 'ブラインド' }[a.action];
      return `<li><span>${street[a.street]}</span> ${a.seat === v.you ? 'あなた' : esc(v.players[a.seat].name)}：${label}${a.amount ? ` ${fmt(a.amount)}` : ''}</li>`;
    })
    .join('');
  return `<details class="alog"><summary>アクション履歴</summary><ul>${items}</ul></details>`;
}

// ------------------------------------------------------------------ 装備割り当て
function equipScreen(v: View): string {
  const pr = v.prize!;
  const pool = pr.pool!;
  const boardCount = pr.boardCount!;
  const ch = chassisDef(pr.chassis.id);
  const slots = pickToSlots(st.pick, pool);
  const stats = computeStats(pr.chassis.id, slots);
  const used = new Set(Object.values(st.pick));
  const fromBoard = [...used].filter((i) => i! < boardCount).length;
  const sel = st.selected;
  const selType = sel != null ? cardSlotType(pool[sel]) : null;
  const slotBox = (s: SlotName) => {
    const i = st.pick[s];
    const c = i != null ? pool[i] : null;
    const target = selType === SLOT_TYPE[s] ? 'target' : '';
    return `<button class="slot ${s} ${target} ${c ? 'filled' : ''}" data-act="slot" data-slot="${s}" aria-label="${SLOT_LABEL[s]}">
      <span class="slabel">${SLOT_LABEL[s]}</span>${c ? cardHtml(c, { chassisId: pr.chassis.id, aptEngy: stats.aptEngy, aptPhys: stats.aptPhys, small: true }) : '<span class="plus">＋</span>'}</button>`;
  };
  const poolCard = (c: Card, i: number) =>
    used.has(i)
      ? ''
      : cardHtml(c, {
          chassisId: pr.chassis.id,
          aptEngy: stats.aptEngy,
          aptPhys: stats.aptPhys,
          act: 'pool',
          data: { i },
          cls: `${sel === i ? 'sel' : ''} ${pr.shortCall && i < boardCount && fromBoard >= 1 ? 'dim' : ''}`,
          small: true,
        });
  const boardCards = pool.slice(0, boardCount).map(poolCard).join('');
  const stockCards = pool.slice(boardCount).map((c, k) => poolCard(c, k + boardCount)).join('');
  const dps = effectiveDps(stats);
  const sugg = bestBuild(pr.chassis.id, pool, { boardCount, maxFromBoard: pr.maxFromBoard });
  const isSugg = JSON.stringify(st.pick) === JSON.stringify(pr.suggestion ?? {});
  return `<main class="equip">
    <header class="top"><span>ハンド ${v.handNo} / ${v.handCount} の賞品</span><button class="mini" data-act="units">機体を見る</button></header>
    <h2>${esc(ch.name)} を組み上げる</h2>
    <p class="sub">エネ${['✕', '△', '◯', '◎'][stats.aptEngy]} / 物理${['✕', '△', '◯', '◎'][stats.aptPhys]} / フレーム${ch.frameWeight}。最良構成を自動で入れてあります。変えたいスロットだけ触れば OK。</p>
    ${pr.shortCall ? '<p class="warn">残骸コールの勝利：場の装備は1枚だけ持ち帰れます（ストックからは自由）。</p>' : ''}
    <section class="rig">
      <div class="rigrobot">${robotSvg(pr.chassis.id, slots)}</div>
      <div class="slots">${slotBox('lshoulder')}${slotBox('core')}${slotBox('rshoulder')}${slotBox('larm')}<div class="slotgap"></div>${slotBox('rarm')}</div>
    </section>
    <section class="live">${statsHtml(stats, { dps, showBar: true })}${
      !isSugg ? `<p class="sm">自動提案の実効DPS ${sugg.dps.toFixed(1)}（今の構成 ${dps >= sugg.dps - 1e-9 ? '同等以上' : `−${(sugg.dps - dps).toFixed(1)}`}）</p>` : ''
    }${warnFor(stats)}</section>
    <section class="poolsec">
      <h3>今回の賞品（場）<small>${sel != null ? '光っているスロットを押すと装備' : 'カードを押すと装備、スロットを押すと外す'}</small></h3>
      <div class="cards wrap">${boardCards || '<p class="sm">すべて装備済み</p>'}</div>
      <h3>ストック</h3>
      <div class="cards wrap">${stockCards || '<p class="sm">なし</p>'}</div>
      <p class="sm">積まなかった場の装備は${pr.shortCall ? '流れます（残骸コール）' : 'ストックに入ります'}。</p>
    </section>
    <section class="actions"><div class="arow">
      <button class="act" data-act="suggest">自動提案に戻す</button>
      <button class="act" data-act="clear">全部外す</button>
      <button class="act primary" data-act="confirm">この構成で確定</button></div>
      ${timerHtml(v.deadline, BALANCE.timeouts.equip)}</section>
  </main>`;
}

function equipClickPool(i: number) {
  const pr = st.view!.prize!;
  const pool = pr.pool!;
  const c = pool[i];
  const type = cardSlotType(c);
  if (pr.shortCall && i < pr.boardCount!) {
    const fromBoard = Object.values(st.pick).filter((x) => x! < pr.boardCount!).length;
    if (fromBoard >= 1) {
      toast('残骸コールの勝利では、場の装備は1枚までです');
      return;
    }
  }
  const empty = SLOT_NAMES.find((s) => SLOT_TYPE[s] === type && st.pick[s] == null);
  if (empty && st.selected == null) {
    st.pick = { ...st.pick, [empty]: i };
  } else st.selected = st.selected === i ? null : i;
  render();
}

function equipClickSlot(s: SlotName) {
  const pr = st.view!.prize!;
  if (st.selected != null) {
    const c = pr.pool![st.selected];
    if (cardSlotType(c) !== SLOT_TYPE[s]) {
      toast(`${SLOT_LABEL[s]}には装備できない部位です`);
      return;
    }
    st.pick = { ...st.pick, [s]: st.selected };
    st.selected = null;
  } else if (st.pick[s] != null) {
    const p = { ...st.pick };
    delete p[s];
    st.pick = p;
  }
  render();
}

// ------------------------------------------------------------------ 差し替え（3体時）
function swapScreen(v: View): string {
  const pr = v.prize!;
  const me = v.players[v.you];
  const sel = st.swapCard;
  const selType = sel != null ? cardSlotType(pr.board[sel]) : null;
  const units = me.units
    .map((u) => {
      const base = effectiveDps(computeStats(u.chassisId, u.slots));
      const slots = SLOT_NAMES.map((s) => {
        const c = u.slots[s];
        const can = selType === SLOT_TYPE[s];
        let delta = '';
        if (can && sel != null) {
          const d = effectiveDps(computeStats(u.chassisId, { ...u.slots, [s]: pr.board[sel] })) - base;
          delta = `<em class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : ''}${d.toFixed(1)}</em>`;
        }
        return `<button class="swslot ${can ? 'target' : ''}" ${can ? '' : 'disabled'} data-act="swapslot" data-unit="${esc(u.id)}" data-slot="${s}">
          <span>${SLOT_LABEL[s]}</span>${c ? esc(cardLabel(c)) : '—'}${delta}</button>`;
      }).join('');
      return `<div class="unit swap">${unitHtml(u)}<div class="swslots">${slots}</div></div>`;
    })
    .join('');
  return `<main class="equip">
    <header class="top"><span>ハンド ${v.handNo} / ${v.handCount} の賞品</span></header>
    <h2>1スロット差し替え</h2>
    <p class="sub">3体そろっているので素体は破棄されます。場の5枚から1枚を選び、既存機体の1スロットに差し替えられます（外した装備はストックへ）。</p>
    <div class="cards wrap">${pr.board.map((c, i) => cardHtml(c, { act: 'swapcard', data: { i }, cls: sel === i ? 'sel' : '', small: true })).join('')}</div>
    <p class="sm">${sel == null ? 'まず場のカードを選んでください' : '差し替えるスロットを選んでください（数字は実効DPSの変化）'}</p>
    <section class="units">${units}</section>
    <section class="actions"><div class="arow"><button class="act" data-act="swapskip">差し替えない</button></div>${timerHtml(v.deadline, BALANCE.timeouts.swap)}</section>
  </main>`;
}

// ------------------------------------------------------------------ スクラップ
function scrapScreen(v: View): string {
  const pr = v.prize!;
  const me = v.players[v.you];
  return `<main class="equip">
    <header class="top"><span>ハンド ${v.handNo} / ${v.handCount}</span><button class="mini" data-act="units">機体を見る</button></header>
    <h2>スクラップを1枚拾う</h2>
    <p class="sub">ショーダウンで負けました。場の5枚から1枚を選んでストックに入れられます。${me.units.length ? '' : 'スクラップは機体を持っていないと装着先がありませんが、後で組む機体に回せます。'}</p>
    <div class="cards wrap">${pr.board.map((c, i) => cardHtml(c, { act: 'scrappick', data: { i }, cls: st.scrapPick === i ? 'sel' : '' })).join('')}</div>
    <p class="sm">あなたのストック：${v.myStock.map((c) => esc(cardLabel(c))).join('、') || 'なし'}</p>
    <section class="actions"><div class="arow"><button class="act primary" data-act="scrap" ${st.scrapPick == null ? 'disabled' : ''}>このカードを拾う</button></div>${timerHtml(v.scrapDeadline, BALANCE.timeouts.scrap)}</section>
  </main>`;
}

// ------------------------------------------------------------------ 出撃順
function orderScreen(v: View): string {
  const me = v.players[v.you];
  const o = v.players[opp(v.you)];
  const order = st.order ?? me.units.map((u) => u.id);
  const submitted = v.orderSubmitted[v.you];
  const mine = order
    .map((id, i) => {
      const u = me.units.find((x) => x.id === id)!;
      return `<li>${unitHtml(u, { label: `${i + 1}番手` })}<div class="updown">
        <button class="mini" data-act="up" data-i="${i}" ${i === 0 || submitted ? 'disabled' : ''} aria-label="上へ">▲</button>
        <button class="mini" data-act="down" data-i="${i}" ${i === order.length - 1 || submitted ? 'disabled' : ''} aria-label="下へ">▼</button></div></li>`;
    })
    .join('');
  const theirs = o.units.map((u) => `<li>${unitHtml(u, { flip: true })}</li>`).join('');
  return `<main class="order">
    <h2>出撃順を決めてください</h2>
    ${v.rescued[v.you] ? '<p class="warn">機体が0体だったため、ジャンクフレーム1体（装備なし）が支給されました。</p>' : ''}
    ${v.rescued[opp(v.you)] ? '<p class="sm">相手には救済のジャンクフレームが支給されました。</p>' : ''}
    <div class="cols"><section><h3>あなたの編成</h3><ol class="olist">${mine}</ol></section>
    <section><h3>相手の編成（順不明）</h3><ul class="olist them">${theirs}</ul></section></div>
    <section class="actions"><div class="arow"><button class="act primary" data-act="order" ${submitted ? 'disabled' : ''}>${submitted ? '提出済み' : 'この順で提出'}</button></div>
    <p class="sm">相手：${v.orderSubmitted[opp(v.you)] ? '提出済み' : '考え中'} · 勝ち残った機体は次の相手の前に最大HPの40%を回復します</p>
    ${timerHtml(v.deadline, BALANCE.timeouts.order)}</section>
  </main>`;
}

// ------------------------------------------------------------------ 勝ち抜き戦
function unitsOf(v: View, seat: Seat): Unit[] {
  const ids = v.battle?.orders[seat] ?? [];
  return ids.map((id) => v.players[seat].units.find((u) => u.id === id)!).filter(Boolean);
}

function battleScreen(v: View): string {
  const b = v.battle!;
  const forfeited = b.log.length <= 1;
  const mySide = v.you === 0 ? 'A' : 'B';
  if (forfeited) return endPanel(v, true);
  return `<main class="battle">
    <header class="top"><span class="pips" id="pips"></span><span id="clock">0.0s</span>
      <button class="mini" data-act="speed">倍速 ×<span id="spd">${st.replay?.speed ?? 1}</span></button><button class="mini" data-act="skip">スキップ</button></header>
    <section class="arena" id="arena" data-side="${mySide}"></section>
    <section class="fighters" id="fighters"></section>
    <section class="blog"><h3>行動ログ</h3><ol id="blog"></ol></section>
    <div id="endpanel">${st.replayDone ? endPanel(v, false) : ''}</div>
  </main>`;
}

function endPanel(v: View, forfeit: boolean): string {
  const b = v.battle!;
  const res = b.winner === 'draw' ? '引き分け' : b.winner === v.you ? 'あなたの勝利' : 'あなたの敗北';
  const wins = [0, 1].map((s) => v.history.filter((h) => h.winner === s).length);
  const rows = v.history
    .map(
      (h) =>
        `<tr><td>${h.handNo}</td><td>${esc(chassisDef(h.chassisId).name)}</td><td>${
          h.winner == null ? '無効' : h.winner === v.you ? 'あなた' : esc(v.players[h.winner].name)
        }</td><td>${h.reason === 'fold' ? '降り' : h.reason === 'void' ? '同点' : esc(h.label ?? '')}</td></tr>`,
    )
    .join('');
  const re = v.rematch;
  return `<section class="endp ${b.winner === v.you ? 'win' : b.winner === 'draw' ? '' : 'lose'}">
    <h2>${res}</h2>
    ${forfeit ? '<p>相手の切断により決着しました。</p>' : ''}
    <p>ハンド獲得 あなた ${wins[v.you]} ／ 相手 ${wins[opp(v.you)]}</p>
    <div class="scroll"><table><thead><tr><th>#</th><th>素体</th><th>獲得</th><th>決め手</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="arow">${
      forfeit ? '' : `<button class="act primary" data-act="rematch" ${re[v.you] ? 'disabled' : ''}>${re[v.you] ? (re[opp(v.you)] ? '' : '相手を待っています') : 'もう一度'}</button>`
    }<button class="act" data-act="replay">戦闘を見直す</button><button class="act" data-act="leave">タイトルへ</button></div>
  </section>`;
}

let lastFrame = 0;
let rafId = 0;

function drawBattle() {
  cancelAnimationFrame(rafId);
  const loop = (ts: number) => {
    const v = st.view;
    if (!v || v.phase !== 'end' || !st.replay) return;
    const dt = Math.min(0.1, (ts - lastFrame) / 1000);
    lastFrame = ts;
    const f = st.replay.advance(dt);
    paintFrame(v, f);
    if (f.done && !st.replayDone) {
      st.replayDone = true;
      const ep = document.getElementById('endpanel');
      if (ep) ep.innerHTML = endPanel(v, false);
    }
    if (!f.done) rafId = requestAnimationFrame(loop);
  };
  lastFrame = performance.now();
  if (st.replay) {
    paintFrame(st.view!, st.replay.current());
    rafId = requestAnimationFrame(loop);
  }
}

function paintFrame(v: View, f: ReplayFrame) {
  const arena = document.getElementById('arena');
  const fighters = document.getElementById('fighters');
  const blog = document.getElementById('blog');
  if (!arena || !fighters || !blog) return;
  const mySide = v.you === 0 ? 'A' : 'B';
  const theirSide = mySide === 'A' ? 'B' : 'A';
  const seatOf = (side: 'A' | 'B'): Seat => (side === 'A' ? 0 : 1);
  document.getElementById('clock')!.textContent = `${f.t.toFixed(1)}s`;
  const pips = (side: 'A' | 'B') => {
    const n = unitsOf(v, seatOf(side)).length;
    return Array.from({ length: n }, (_, i) => `<i class="${i < f.downs[side] ? 'down' : ''}"></i>`).join('');
  };
  document.getElementById('pips')!.innerHTML = `あなた ${pips(mySide)} 相手 ${pips(theirSide)}`;
  const fighter = (side: 'A' | 'B') => {
    const fs = f.fighters[side];
    if (!fs) return '';
    const u = v.players[seatOf(side)].units.find((x) => x.id === fs.snap.unit);
    const hpR = fs.hp / fs.snap.maxHp;
    const atb = atbRatio(fs, f.t);
    const sh = fs.snap.shoulders
      .map((s) => {
        const r = reloadRatio(fs, s.slot, s.reload, f.t);
        const left = fs.readyAt[s.slot] != null ? Math.max(0, fs.readyAt[s.slot] - f.t) : 0;
        return `<div class="gauge rel ${s.kind}"><span>${s.kind === 'ballista' ? 'バリ' : 'カノ'}</span><div><i style="width:${(r * 100).toFixed(0)}%"></i></div><em>${
          left > 0.01 ? `装填${left.toFixed(1)}s` : '装填完了'
        }</em></div>`;
      })
      .join('');
    return `<div class="fighter ${side === mySide ? 'me' : 'them'}">
      <div class="fname">${side === mySide ? 'あなた' : '相手'}：${esc(fs.snap.name)}${u ? ` <em class="cat">${computeStats(u.chassisId, u.slots).category}</em>` : ''}</div>
      <div class="gauge hp"><span>HP</span><div><i style="width:${(hpR * 100).toFixed(1)}%"></i></div><em>${Math.ceil(fs.hp)}/${fs.snap.maxHp}</em></div>
      <div class="gauge atb"><span>ATB</span><div><i style="width:${(atb * 100).toFixed(0)}%"></i></div><em>${(atb * 100).toFixed(0)}%</em></div>${sh}</div>`;
  };
  fighters.innerHTML = fighter(mySide) + fighter(theirSide);
  const bot = (side: 'A' | 'B') => {
    const fs = f.fighters[side];
    if (!fs) return '<div class="slotbot"></div>';
    const u = v.players[seatOf(side)].units.find((x) => x.id === fs.snap.unit);
    const hit = f.t - fs.flash < 0.18 ? 'hit' : '';
    const fire = f.t - fs.firing < 0.15 ? 'fire' : '';
    const ko = fs.hp <= 0 ? 'ko' : '';
    return `<div class="slotbot ${hit} ${fire} ${ko}">${u ? robotSvg(u.chassisId, u.slots, { flip: side !== mySide }) : ''}</div>`;
  };
  arena.innerHTML = `${bot(mySide)}<div class="vs">VS</div>${bot(theirSide)}`;
  const lines = f.lines.slice(-30).reverse();
  blog.innerHTML = lines
    .map((l) => `<li class="${l.tone} ${l.side === mySide ? 'me' : l.side ? 'them' : ''}"><span>${l.t.toFixed(1)}s</span>${esc(l.text)}</li>`)
    .join('');
}

// ------------------------------------------------------------------ モーダル
function modalHtml(): string {
  if (!st.modal) return '';
  let body = '';
  if (st.modal === 'help') body = HELP_HTML;
  else if (st.modal === 'menu')
    body = `<h2>メニュー</h2><button class="act" data-act="units">機体を見る</button><button class="act" data-act="help">遊び方とルール</button>${
      st.view?.hand ? '<details class="alog" open><summary>アクション履歴</summary>' + actionLog(st.view).replace(/^<details[^>]*><summary>[^<]*<\/summary>/, '') : ''
    }<button class="act" data-act="leave">タイトルに戻る</button>`;
  else if (st.modal === 'estimate' && st.view?.hand) body = `<div class="darkbox">${estimatePanel(st.view)}</div>`;
  else if (st.modal === 'chassis' && st.view?.hand) body = `<h2>賞品の素体</h2><div class="darkbox">${chassisHtml(st.view.hand.chassis.id)}</div>`;
  else if (st.view) {
    const v = st.view;
    const mine = v.players[v.you].units.map((u) => unitHtml(u)).join('') || '<p class="sm">まだ機体がありません</p>';
    const theirs = v.players[opp(v.you)].units.map((u) => unitHtml(u, { flip: true })).join('') || '<p class="sm">まだ機体がありません</p>';
    body = `<h2>機体</h2><h3>あなた（ストック ${v.myStock.length}枚）</h3><div class="units">${mine}</div>
      ${v.myStock.length ? `<div class="cards wrap">${v.myStock.map((c) => cardHtml(c, { small: true })).join('')}</div>` : ''}
      <h3>相手（ストック ${v.players[opp(v.you)].stockCount}枚・中身は非公開）</h3><div class="units">${theirs}</div>`;
  }
  return `<div class="modal" data-act="closemodal"><div class="sheet" role="dialog" aria-modal="true">${body}<button class="act" data-act="closemodal">閉じる</button></div></div>`;
}

// ------------------------------------------------------------------ タイマー
function tickTimers() {
  for (const el of document.querySelectorAll<HTMLElement>('.timer[data-deadline]')) {
    const d = Number(el.dataset.deadline);
    const total = Number(el.dataset.total);
    const left = Math.max(0, d - now());
    el.querySelector('.tt')!.textContent = `残り ${Math.ceil(left / 1000)}秒`;
    (el.querySelector('.tbar i') as HTMLElement).style.width = `${Math.min(100, (left / total) * 100)}%`;
    el.classList.toggle('low', left < 8000);
  }
}
function tickRings() {
  for (const el of document.querySelectorAll<HTMLElement>('.ring[data-deadline]')) {
    const left = Math.max(0, Number(el.dataset.deadline) - now());
    el.style.setProperty('--p', `${Math.min(100, (left / Number(el.dataset.total)) * 100)}`);
    el.classList.toggle('low', left < 8000);
  }
}
setInterval(() => {
  tickTimers();
  tickRings();
}, 250);

// ------------------------------------------------------------------ 入力
function readInputs() {
  const n = document.getElementById('name') as HTMLInputElement | null;
  if (n) {
    st.name = n.value.trim();
    save('sd-name', st.name);
  }
  const c = document.getElementById('code') as HTMLInputElement | null;
  if (c) st.codeInput = c.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

root.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'code') {
    const pos = t.value.length;
    t.value = t.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
    t.setSelectionRange(pos, pos);
  }
  readInputs();
});

root.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.target as HTMLElement).id === 'code') onAction('join', {});
  if (e.key === 'Escape' && st.modal) {
    st.modal = null;
    render();
  }
});

root.addEventListener('click', (e) => {
  const el = (e.target as Element).closest<HTMLElement>('[data-act]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  if (el.dataset.act === 'closemodal' && el.classList.contains('modal') && e.target !== el) return;
  onAction(el.dataset.act!, el.dataset);
});

async function onAction(act: string, d: DOMStringMap) {
  readInputs();
  const v = st.view;
  switch (act) {
    case 'hands':
      st.handCount = Number(d.n);
      save('sd-hands', String(st.handCount));
      render();
      break;
    case 'solo':
      st.error = '';
      attach(new LocalHost(st.name || 'あなた', st.handCount));
      break;
    case 'create':
      st.error = '';
      st.busy = true;
      render();
      try {
        const code = await createRoom(st.handCount);
        attach(new WsConnection(code, st.name || 'PLAYER'));
      } catch (err) {
        st.error = (err as Error).message || '部屋を作れませんでした';
        st.screen = 'title';
      }
      st.busy = false;
      render();
      break;
    case 'gojoin':
      st.error = '';
      st.screen = 'join';
      render();
      document.getElementById('code')?.focus();
      break;
    case 'join': {
      const code = st.codeInput;
      if (code.length !== BALANCE.room.codeLength || ![...code].every((ch) => BALANCE.room.codeChars.includes(ch))) {
        st.error = `合い言葉は ${BALANCE.room.codeChars} から4文字です`;
        render();
        return;
      }
      st.error = '';
      attach(new WsConnection(code, st.name || 'PLAYER'));
      break;
    }
    case 'back':
      st.screen = 'title';
      st.error = '';
      render();
      break;
    case 'leave':
      st.conn?.close();
      st.conn = null;
      st.view = null;
      st.screen = 'title';
      history.replaceState(null, '', location.pathname);
      render();
      break;
    case 'help':
      st.modal = 'help';
      render();
      break;
    case 'menu':
    case 'estimate':
    case 'chassis':
      st.modal = act;
      render();
      break;
    case 'units':
      st.modal = 'units';
      render();
      break;
    case 'closemodal':
      st.modal = null;
      render();
      break;
    case 'ready':
    case 'next':
      send({ type: 'ready' });
      break;
    case 'bet':
      send({ type: 'bet', action: d.a as 'check', amount: d.n ? Number(d.n) : undefined });
      break;
    case 'pool':
      equipClickPool(Number(d.i));
      break;
    case 'slot':
      equipClickSlot(d.slot as SlotName);
      break;
    case 'suggest':
      st.pick = { ...(v?.prize?.suggestion ?? {}) };
      st.selected = null;
      render();
      break;
    case 'clear':
      st.pick = {};
      st.selected = null;
      render();
      break;
    case 'confirm':
      send({ type: 'assign', slots: st.pick });
      break;
    case 'swapcard':
      st.swapCard = st.swapCard === Number(d.i) ? null : Number(d.i);
      render();
      break;
    case 'swapslot':
      if (st.swapCard == null) return;
      send({ type: 'swap', unitId: d.unit!, slot: d.slot as SlotName, cardIndex: st.swapCard });
      break;
    case 'swapskip':
      send({ type: 'swap', skip: true });
      break;
    case 'scrappick':
      st.scrapPick = Number(d.i);
      render();
      break;
    case 'scrap':
      if (st.scrapPick != null) send({ type: 'scrap', cardIndex: st.scrapPick });
      break;
    case 'up':
    case 'down': {
      const i = Number(d.i);
      const j = act === 'up' ? i - 1 : i + 1;
      const o = [...(st.order ?? [])];
      [o[i], o[j]] = [o[j], o[i]];
      st.order = o;
      render();
      break;
    }
    case 'order':
      if (st.order) send({ type: 'order', unitIds: st.order });
      break;
    case 'speed':
      if (st.replay) {
        st.replay.speed = st.replay.speed >= 4 ? 1 : st.replay.speed * 2;
        const el = document.getElementById('spd');
        if (el) el.textContent = String(st.replay.speed);
      }
      break;
    case 'skip':
      if (st.replay && v) {
        paintFrame(v, st.replay.skip());
        st.replayDone = true;
        const ep = document.getElementById('endpanel');
        if (ep) ep.innerHTML = endPanel(v, false);
      }
      break;
    case 'replay':
      st.replayKey = '';
      syncLocal();
      render();
      break;
    case 'rematch':
      send({ type: 'rematch' });
      break;
  }
}

// ------------------------------------------------------------------ 起動
function boot(data: { solo?: MatchState } | undefined) {
  if (data?.solo && data.solo.phase !== 'lobby') {
    attach(new LocalHost(st.name || 'あなた', st.handCount, data.solo));
    return;
  }
  const hash = location.hash.slice(1).toUpperCase();
  if (!SOLO_ONLY && hash.length === BALANCE.room.codeLength) {
    st.codeInput = hash;
    // 同じ部屋に入っていたブラウザなら、そのまま再接続する（§12-6）
    if (load(`sd-token-${hash}`, '')) {
      attach(new WsConnection(hash, st.name || 'PLAYER'));
      return;
    }
    st.screen = 'join';
  }
  render();
}

const hot = (window as unknown as { claude?: { hot?: { ready?: (f: (d: unknown) => void) => void; data?: unknown } } }).claude?.hot;
if (hot?.ready) hot.ready((d) => boot(d as { solo?: MatchState }));
else boot(hot?.data as { solo?: MatchState } | undefined);
