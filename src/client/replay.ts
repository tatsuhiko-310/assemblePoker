// 戦闘の再生（ATB）。ログは決定済みなので、時刻 t における状態を組み立てて描画するだけ
import type { BattleResult, LogEntry } from '../rules/battle';
import type { Build } from '../rules/build';
import type { Chassis } from '../rules/cards';
import { robotSvg } from './robot';
import { bonusBadges, chassisTag, esc, num, statsLine } from './ui';

export interface ReplayFighter {
  id: number;
  name: string;
  build: Build;
  me: boolean;
  ch: Chassis;
}

/** 浮かぶ数字などの小さな演出 */
export function floatText(host: HTMLElement, text: string, cls: string) {
  const el = document.createElement('div');
  el.className = `float ${cls}`;
  el.textContent = text;
  host.appendChild(el);
  setTimeout(() => el.remove(), 1100);
}

/** CSS アニメーションを（連続でも）最初から鳴らす */
export function pulse(el: Element | null, cls: string, ms = 600) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}

export function fighterCard(f: ReplayFighter, flip: boolean): string {
  return `<div class="ftr ${f.me ? 'me' : ''}" data-id="${f.id}">
    <div class="fname">${esc(f.name)}</div>
    <div class="fch">${chassisTag(f.ch)}</div>
    <div class="fbody">${robotSvg(f.ch.tendency, f.build.cards, { flip, accent: f.me ? '#ffd400' : '#ff6b5a' })}</div>
    <div class="bar hp"><i style="width:100%"></i><span class="hpv">${num(f.build.stats.hp)}</span></div>
    <div class="bar atb"><i style="width:0%"></i></div>
    <div class="fstats">${statsLine(f.build.stats)}</div>
    <div class="fbadges">${bonusBadges(f.build)}</div></div>`;
}

export class Replay {
  private log: LogEntry[];
  private t = 0;
  private idx = 0;
  private raf = 0;
  private last = 0;
  speed = 1;
  private hp = new Map<number, number>();
  private alive = new Set<number>();
  private intervals = new Map<number, number>();
  private lastAct = new Map<number, number>();
  private maxHp = new Map<number, number>();
  readonly end: number;
  done = false;

  constructor(
    private host: HTMLElement,
    private battle: BattleResult,
    private fighters: ReplayFighter[],
    private onLine: (text: string) => void,
    private onDone: () => void,
  ) {
    this.log = battle.log;
    const start = this.log[0];
    if (start.kind === 'start')
      for (const f of start.fighters) {
        this.hp.set(f.id, f.hp);
        this.maxHp.set(f.id, f.hp);
        this.alive.add(f.id);
        this.intervals.set(f.id, f.interval);
        this.lastAct.set(f.id, 0);
      }
    this.end = this.log[this.log.length - 1].t;
    this.idx = 1;
  }

  private nameOf(id: number) {
    return this.fighters.find((f) => f.id === id)?.name ?? '?';
  }

  private el(id: number) {
    return this.host.querySelector<HTMLElement>(`.ftr[data-id="${id}"]`);
  }

  start() {
    this.last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.advance(this.t + dt * this.speed);
      if (!this.done) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }

  skip() {
    this.advance(this.end + 1, true);
  }

  private advance(to: number, quiet = false) {
    while (this.idx < this.log.length && this.log[this.idx].t <= to) {
      this.apply(this.log[this.idx], quiet);
      this.idx++;
    }
    this.t = Math.min(to, this.end);
    this.paint();
    if (this.idx >= this.log.length && !this.done) {
      this.done = true;
      cancelAnimationFrame(this.raf);
      setTimeout(() => this.onDone(), quiet ? 0 : 700);
    }
  }

  private apply(e: LogEntry, quiet: boolean) {
    if (e.kind === 'act') {
      this.hp.set(e.target, e.hp);
      this.lastAct.set(e.actor, e.t);
      if (!quiet) {
        const a = this.el(e.actor);
        const d = this.el(e.target);
        pulse(a, 'lunge', 380);
        pulse(a?.querySelector('.atb') ?? null, 'full', 300);
        if (d) {
          pulse(d, 'hit', 380);
          floatText(d.querySelector('.fbody')!, `−${num(e.damage)}`, 'dmg');
          if (e.reduced > 0) setTimeout(() => floatText(d.querySelector('.fbody')!, `軽減 ${num(e.reduced)}`, 'red'), 120);
        }
      }
      this.onLine(`${this.nameOf(e.actor)} → ${this.nameOf(e.target)}：火力 ${num(e.raw)} − 軽減 ${num(e.reduced)} ＝ ${num(e.damage)}（残り ${num(e.hp)}）`);
    } else if (e.kind === 'ko') {
      this.alive.delete(e.id);
      const d = this.el(e.id);
      d?.classList.add('ko');
      if (!quiet && d) floatText(d.querySelector('.fbody')!, 'KO', 'ko');
      this.onLine(`${this.nameOf(e.id)} の機体が大破`);
    } else if (e.kind === 'timeout') {
      this.onLine(`時間切れ：残り体力の割合で判定`);
    } else if (e.kind === 'end') {
      this.el(e.winner)?.classList.add('win');
      this.onLine(`勝者：${this.nameOf(e.winner)}`);
    }
  }

  private paint() {
    for (const [id, hp] of this.hp) {
      const el = this.el(id);
      if (!el) continue;
      const max = this.maxHp.get(id)!;
      (el.querySelector('.hp i') as HTMLElement).style.width = `${Math.max(0, (hp / max) * 100)}%`;
      (el.querySelector('.hpv') as HTMLElement).textContent = num(Math.max(0, Math.round(hp * 10) / 10));
      const g = this.alive.has(id) && !this.done ? ((this.t - this.lastAct.get(id)!) / this.intervals.get(id)!) * 100 : 0;
      (el.querySelector('.atb i') as HTMLElement).style.width = `${Math.min(100, Math.max(0, g))}%`;
    }
  }
}
