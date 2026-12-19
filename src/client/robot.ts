// 機体と装備カードの SVG 描画
import type { ChassisId, WeaponKind } from '../rules/constants';
import type { Slots } from '../rules/build';
import { isCore, cardColor } from '../rules/cards';
import { chassisDef } from '../rules/cards';

const BODY: Record<ChassisId, { body: string; trim: string; shape: 'slim' | 'round' | 'block' | 'wide' }> = {
  falcon: { body: '#e9eef1', trim: '#2a9fd6', shape: 'slim' },
  raptor: { body: '#d7dcc2', trim: '#3d6fd8', shape: 'slim' },
  arc: { body: '#efe2cf', trim: '#e2462f', shape: 'round' },
  sentinel: { body: '#c3ccd4', trim: '#30363d', shape: 'round' },
  vulcan: { body: '#c8794c', trim: '#2b2b2b', shape: 'block' },
  behemoth: { body: '#6f7480', trim: '#ff5a3c', shape: 'wide' },
  titan: { body: '#4e5867', trim: '#ffd400', shape: 'wide' },
  junk: { body: '#8c7f6a', trim: '#b5652b', shape: 'block' },
};

const RED = '#e2462f';
const BLUE = '#2f6fe0';
const SHADOW = 'rgba(0,0,0,.22)';

function armGun(kind: WeaponKind | null, x: number, y: number, dir: 1 | -1): string {
  if (!kind) return `<rect x="${x - 4}" y="${y}" width="8" height="26" rx="4" fill="#3a3f46"/>`;
  if (kind === 'assault')
    return `<g><rect x="${x - 6}" y="${y}" width="12" height="24" rx="3" fill="#3a3f46"/>
      <rect x="${dir > 0 ? x - 2 : x - 20}" y="${y + 18}" width="22" height="9" rx="2" fill="${BLUE}"/>
      <rect x="${dir > 0 ? x + 18 : x - 26}" y="${y + 20}" width="8" height="4" fill="#1d2127"/></g>`;
  return `<g><rect x="${x - 5}" y="${y}" width="10" height="24" rx="3" fill="#3a3f46"/>
    <rect x="${dir > 0 ? x - 2 : x - 18}" y="${y + 19}" width="20" height="6" rx="3" fill="${RED}"/>
    <circle cx="${dir > 0 ? x + 20 : x - 20}" cy="${y + 22}" r="3.2" fill="#ffd2c4"/></g>`;
}

function shoulderGun(kind: WeaponKind | null, x: number, y: number, dir: 1 | -1): string {
  if (!kind) return `<rect x="${x - 7}" y="${y}" width="14" height="10" rx="4" fill="#3a3f46"/>`;
  if (kind === 'ballista')
    return `<g><rect x="${x - 11}" y="${y - 10}" width="22" height="18" rx="2" fill="${BLUE}"/>
      <rect x="${x - 11}" y="${y - 10}" width="22" height="5" fill="rgba(255,255,255,.35)"/>
      <circle cx="${x - 4}" cy="${y}" r="2.5" fill="#1d2127"/><circle cx="${x + 4}" cy="${y}" r="2.5" fill="#1d2127"/></g>`;
  return `<g><rect x="${x - 8}" y="${y - 6}" width="16" height="12" rx="3" fill="${RED}"/>
    <rect x="${dir > 0 ? x : x - 26}" y="${y - 3}" width="26" height="6" rx="2" fill="#5c2018"/>
    <rect x="${dir > 0 ? x + 22 : x - 28}" y="${y - 4}" width="6" height="8" rx="1" fill="${RED}"/></g>`;
}

/** 機体の SVG。flip=true で左向き */
export function robotSvg(chassisId: ChassisId, slots: Slots, opts: { flip?: boolean; cls?: string; title?: string } = {}): string {
  const def = chassisDef(chassisId);
  const look = BODY[chassisId];
  const scale = 0.78 + (def.frameWeight / 290) * 0.3;
  const kindOf = (s: keyof Slots) => {
    const c = slots[s];
    return c && !isCore(c) ? c.suit : null;
  };
  const core = slots.core;
  const coreColor = core ? (cardColor(core) === 'red' ? RED : BLUE) : '#2b3036';
  const w = look.shape === 'wide' ? 46 : look.shape === 'block' ? 40 : look.shape === 'round' ? 38 : 32;
  const torsoTop = 46;
  const torso =
    look.shape === 'round'
      ? `<rect x="${60 - w / 2}" y="${torsoTop}" width="${w}" height="34" rx="14" fill="${look.body}"/>`
      : look.shape === 'slim'
        ? `<path d="M${60 - w / 2} ${torsoTop} h${w} l-5 34 h-${w - 10} z" fill="${look.body}"/>`
        : `<rect x="${60 - w / 2}" y="${torsoTop}" width="${w}" height="34" rx="4" fill="${look.body}"/>`;
  const sx = w / 2 + 6;
  const body = `
    <ellipse cx="60" cy="114" rx="${w * 0.75}" ry="4" fill="${SHADOW}"/>
    <rect x="${60 - w / 2 + 3}" y="78" width="11" height="34" rx="3" fill="#3a3f46"/>
    <rect x="${60 + w / 2 - 14}" y="78" width="11" height="34" rx="3" fill="#3a3f46"/>
    <rect x="${60 - w / 2}" y="104" width="17" height="8" rx="2" fill="${look.trim}"/>
    <rect x="${60 + w / 2 - 17}" y="104" width="17" height="8" rx="2" fill="${look.trim}"/>
    ${armGun(kindOf('rarm'), 60 - sx, 52, -1)}
    ${torso}
    <path d="M${60 - w / 2 + 4} ${torsoTop + 4} h${w - 8} v6 h-${w - 8} z" fill="rgba(255,255,255,.45)"/>
    <rect x="${60 - w / 2}" y="${torsoTop + 26}" width="${w}" height="8" fill="rgba(0,0,0,.18)"/>
    <circle cx="60" cy="${torsoTop + 16}" r="7" fill="#1d2127"/><circle cx="60" cy="${torsoTop + 16}" r="4.5" fill="${coreColor}"/>
    <rect x="49" y="28" width="22" height="18" rx="${look.shape === 'round' ? 9 : 4}" fill="${look.body}"/>
    <rect x="52" y="34" width="16" height="6" rx="3" fill="#1d2127"/><rect x="60" y="35" width="7" height="4" rx="2" fill="${look.trim}"/>
    ${shoulderGun(kindOf('rshoulder'), 60 - sx + 2, torsoTop - 2, -1)}
    ${shoulderGun(kindOf('lshoulder'), 60 + sx - 2, torsoTop - 2, 1)}
    ${armGun(kindOf('larm'), 60 + sx, 52, 1)}`;
  return `<svg class="robot ${opts.cls ?? ''}" viewBox="0 0 120 120" role="img" aria-label="${opts.title ?? def.name}">
    <g transform="translate(60 120) scale(${opts.flip ? -scale : scale} ${scale}) translate(-60 -120)">${body}</g></svg>`;
}

/** 装備カードのシルエット */
export function weaponIcon(kind: WeaponKind | 'core'): string {
  switch (kind) {
    case 'assault':
      return `<svg viewBox="0 0 48 20" class="sil"><rect x="2" y="6" width="30" height="8" rx="2"/><rect x="30" y="8" width="16" height="4"/><rect x="10" y="12" width="6" height="7" rx="1"/></svg>`;
    case 'ballista':
      return `<svg viewBox="0 0 48 20" class="sil"><rect x="4" y="2" width="26" height="16" rx="2"/><circle cx="12" cy="10" r="3" fill="var(--card)"/><circle cx="22" cy="10" r="3" fill="var(--card)"/><rect x="30" y="7" width="14" height="6"/></svg>`;
    case 'beam':
      return `<svg viewBox="0 0 48 20" class="sil"><rect x="2" y="7" width="22" height="6" rx="3"/><rect x="22" y="8.5" width="18" height="3"/><circle cx="42" cy="10" r="4"/></svg>`;
    case 'cannon':
      return `<svg viewBox="0 0 48 20" class="sil"><rect x="2" y="4" width="14" height="12" rx="3"/><rect x="14" y="7" width="30" height="6" rx="1"/><rect x="40" y="5" width="6" height="10"/></svg>`;
    default:
      return `<svg viewBox="0 0 48 20" class="sil"><circle cx="24" cy="10" r="8"/><circle cx="24" cy="10" r="4" fill="var(--card)"/></svg>`;
  }
}
