// ロボットの SVG。装備したパーツごとに外観が変わる（スート＝規格メーカーの色）
import type { Card, Suit } from '../rules/cards';
import type { Tendency } from '../rules/params';

export const SUIT_COLOR: Record<Suit, string> = { S: '#6b7a3a', H: '#e2466a', D: '#16a2c4', C: '#e07b1a' };
const DARK = '#2b3138';
const BODY = '#c9ced3';
const SHADE = 'rgba(0,0,0,.18)';

function arm(card: Card | undefined, x: number, dir: 1 | -1): string {
  const y = 54;
  if (!card) return `<rect x="${x - 5}" y="${y}" width="10" height="26" rx="5" fill="${DARK}"/><circle cx="${x}" cy="${y + 28}" r="5" fill="${BODY}"/>`;
  const c = SUIT_COLOR[card.suit];
  const gx = dir > 0 ? x - 2 : x - 24;
  if (card.kind === 'A')
    return `<g class="p-arm"><rect x="${x - 5}" y="${y}" width="10" height="24" rx="4" fill="${DARK}"/>
      <rect x="${gx}" y="${y + 18}" width="26" height="7" rx="3" fill="${c}"/><rect x="${dir > 0 ? x + 22 : x - 28}" y="${y + 19.5}" width="8" height="4" fill="${DARK}"/></g>`;
  return `<g class="p-arm"><rect x="${x - 7}" y="${y}" width="14" height="22" rx="4" fill="${DARK}"/>
    <rect x="${dir > 0 ? x - 6 : x - 26}" y="${y + 14}" width="32" height="15" rx="4" fill="${c}"/>
    <rect x="${dir > 0 ? x + 24 : x - 32}" y="${y + 17}" width="8" height="9" rx="2" fill="${DARK}"/>
    <rect x="${dir > 0 ? x - 6 : x - 26}" y="${y + 14}" width="32" height="4" rx="2" fill="rgba(255,255,255,.35)"/></g>`;
}

/** 機体の SVG。flip=true で左向き */
export function robotSvg(tendency: Tendency, cards: Card[], opts: { flip?: boolean; cls?: string; accent?: string } = {}): string {
  const w = tendency === 'heavy' ? 46 : tendency === 'light' ? 32 : 38;
  const by = (p: string) => cards.filter((c) => c.part === p);
  const armor = by('armor')[0];
  const engine = by('engine')[0];
  const cores = by('core');
  const accent = opts.accent ?? '#ffd400';
  const torsoTop = 46;
  const eng = engine
    ? `<g class="p-engine"><rect x="${60 - w / 2 - 6}" y="${torsoTop - 8}" width="${w + 12}" height="18" rx="5" fill="${SUIT_COLOR[engine.suit]}"/>
        ${engine.kind === 'A' ? `<path d="M${60 - w / 2 - 2} ${torsoTop + 10} l4 12 l4 -12z M${60 + w / 2 - 6} ${torsoTop + 10} l4 12 l4 -12z" fill="#ffb02e"/>` : `<rect x="${60 - w / 2 - 4}" y="${torsoTop - 12}" width="10" height="8" fill="${DARK}"/><rect x="${60 + w / 2 - 6}" y="${torsoTop - 12}" width="10" height="8" fill="${DARK}"/>`}</g>`
    : '';
  const arm2 = armor
    ? `<g class="p-armor"><rect x="${60 - w / 2 - (armor.kind === 'B' ? 4 : 1)}" y="${torsoTop + 2}" width="${w + (armor.kind === 'B' ? 8 : 2)}" height="${armor.kind === 'B' ? 30 : 22}" rx="6" fill="${SUIT_COLOR[armor.suit]}"/>
        <rect x="${60 - w / 2 + 2}" y="${torsoTop + 5}" width="${w - 4}" height="5" rx="2" fill="rgba(255,255,255,.35)"/></g>`
    : '';
  const coreHtml = cores.length
    ? `<g class="p-core"><circle cx="60" cy="${torsoTop + 16}" r="${cores.length === 2 ? 9 : 7}" fill="${DARK}"/>
        <circle cx="60" cy="${torsoTop + 16}" r="${cores.length === 2 ? 6.5 : 4.5}" fill="${SUIT_COLOR[cores[0].suit]}"/>
        ${cores.length === 2 ? `<circle cx="60" cy="${torsoTop + 16}" r="3" fill="${SUIT_COLOR[cores[1].suit]}" stroke="#fff" stroke-width="1"/>` : ''}</g>`
    : `<circle cx="60" cy="${torsoTop + 16}" r="5" fill="${DARK}"/>`;
  const body = `
    <ellipse cx="60" cy="115" rx="${w * 0.8}" ry="4" fill="${SHADE}"/>
    ${eng}
    <rect x="${60 - w / 2 + 3}" y="78" width="11" height="34" rx="3" fill="${DARK}"/>
    <rect x="${60 + w / 2 - 14}" y="78" width="11" height="34" rx="3" fill="${DARK}"/>
    <rect x="${60 - w / 2}" y="105" width="17" height="8" rx="2" fill="${BODY}"/><rect x="${60 + w / 2 - 17}" y="105" width="17" height="8" rx="2" fill="${BODY}"/>
    ${arm(by('rarm')[0], 60 - w / 2 - 6, -1)}
    <rect x="${60 - w / 2}" y="${torsoTop}" width="${w}" height="34" rx="${tendency === 'light' ? 12 : 5}" fill="${BODY}"/>
    <rect x="${60 - w / 2}" y="${torsoTop + 26}" width="${w}" height="8" fill="${SHADE}"/>
    ${arm2}${coreHtml}
    <rect x="49" y="27" width="22" height="19" rx="${tendency === 'light' ? 9 : 4}" fill="${BODY}"/>
    <rect x="52" y="33" width="16" height="6" rx="3" fill="${DARK}"/><rect x="60" y="34" width="7" height="4" rx="2" fill="${accent}"/>
    ${arm(by('larm')[0], 60 + w / 2 + 6, 1)}`;
  return `<svg class="robot ${opts.cls ?? ''}" viewBox="0 0 120 120" aria-hidden="true"><g transform="translate(60 0) scale(${opts.flip ? -1 : 1} 1) translate(-60 0)">${body}</g></svg>`;
}
