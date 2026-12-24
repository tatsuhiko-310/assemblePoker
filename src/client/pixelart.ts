// ドット絵：低解像度のキャンバスに描き、拡大時はにじませない（NearestFilter）。
// 背景（酒場の壁・棚・カウンター）と人物（客・プレイヤー）を描く。

type Ctx = CanvasRenderingContext2D;

/** 決まった並びの乱数（描くたびに同じ絵になるように） */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function px(c: Ctx, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

/** 不透明な部分の外側に1ドットの縁取りを付ける */
function outline(c: Ctx, w: number, h: number, color: [number, number, number]) {
  const img = c.getImageData(0, 0, w, h);
  const d = img.data;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > 0;
  const mark: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (solid(x, y)) continue;
      if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) mark.push((y * w + x) * 4);
    }
  for (const i of mark) {
    d[i] = color[0];
    d[i + 1] = color[1];
    d[i + 2] = color[2];
    d[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

// ---------- 人物 ----------
export interface CharLook {
  skin: string;
  body: string;
  /** 胴の幅（ドット） */
  girth?: number;
  hair?: string | null;
  hairStyle?: 'short' | 'long' | 'bald' | 'fringe';
  hat?: 'none' | 'hood' | 'bard' | 'cap' | 'helmet' | 'witch' | 'bandana';
  hatColor?: string;
  beard?: string | null;
  cheeks?: boolean;
  item?: 'mug' | 'lute' | 'none' | 'cards';
  pants?: string;
  /** 座る台：stool＝カウンターの丸椅子、none＝卓（下半身は卓に隠れる） */
  seat?: 'stool' | 'none';
  eyes?: 'open' | 'narrow' | 'shadow';
  belt?: string;
}

export const CHAR_W = 40;
export const CHAR_H = 56;

/** 正面を向いて座った人物。frame=1 はまばたき＋手元が少し動く */
export function paintChar(c: Ctx, o: CharLook, frame = 0) {
  c.clearRect(0, 0, CHAR_W, CHAR_H);
  const cx = 20;
  const bw = o.girth ?? 14;
  const L = cx - bw / 2;
  const bodyDark = shade(o.body, 0.7);
  const skinDark = shade(o.skin, 0.8);
  const pants = o.pants ?? '#3a2e26';
  // 丸椅子と脚
  if (o.seat !== 'none') {
    px(c, cx - 9, 42, 18, 3, '#6b4325');
    px(c, cx - 9, 44, 18, 1, '#4a2d18');
    px(c, cx - 8, 45, 2, 11, '#4a2d18');
    px(c, cx + 6, 45, 2, 11, '#4a2d18');
    px(c, cx - 7, 51, 14, 1, '#4a2d18');
    // 脚（座って膝から下）
    px(c, cx - 6, 37, 5, 6, pants);
    px(c, cx + 1, 37, 5, 6, pants);
    px(c, cx - 6, 43, 4, 8, shade(pants, 0.85));
    px(c, cx + 2, 43, 4, 8, shade(pants, 0.85));
    px(c, cx - 7, 50, 5, 3, '#2a1d14');
    px(c, cx + 2, 50, 5, 3, '#2a1d14');
  }
  // 胴
  px(c, L, 22, bw, 16, o.body);
  px(c, L + bw - 3, 22, 3, 16, bodyDark);
  px(c, L, 22, bw, 1, shade(o.body, 1.2));
  if (o.belt) px(c, L, 33, bw, 2, o.belt);
  // 首
  px(c, cx - 2, 20, 4, 3, skinDark);
  // 腕
  const armY = 23;
  px(c, L - 3, armY, 3, 11, o.body);
  px(c, L + bw, armY, 3, 11, bodyDark);
  px(c, L - 3, armY + 11, 3, 3, o.skin);
  px(c, L + bw, armY + 11, 3, 3, o.skin);
  // 持ち物
  const lift = frame ? -2 : 0;
  if (o.item === 'mug') {
    px(c, L + bw + 1, 30 + lift, 5, 6, '#9a6232');
    px(c, L + bw + 1, 29 + lift, 5, 2, '#f3ead2');
    px(c, L + bw + 6, 31 + lift, 1, 3, '#9a6232');
    px(c, L + bw + 2, 31 + lift, 1, 4, '#c08550');
  } else if (o.item === 'lute') {
    px(c, cx - 8, 27, 9, 9, '#b0743a');
    px(c, cx - 7, 28, 7, 7, '#c98a46');
    px(c, cx - 5, 30, 3, 3, '#3a2010');
    for (let i = 0; i < 9; i++) px(c, cx + 1 + i, 27 - i, 2, 2, '#6b3e1c');
    px(c, cx + 9 + (frame ? 1 : 0), 16, 3, 3, '#4a2a10');
  } else if (o.item === 'cards') {
    px(c, cx - 4, 31, 4, 5, '#f3efe5');
    px(c, cx - 1, 30, 4, 5, '#e9e2d0');
  }
  // 頭
  const hy = 10;
  px(c, cx - 5, hy, 10, 11, o.skin);
  px(c, cx + 3, hy + 1, 2, 9, skinDark);
  // 目
  const eyeY = hy + 5;
  if (o.eyes === 'shadow') {
    px(c, cx - 5, hy, 10, 6, '#1a1218');
    if (!frame) {
      px(c, cx - 3, eyeY, 1, 1, '#e8d070');
      px(c, cx + 2, eyeY, 1, 1, '#e8d070');
    }
  } else if (frame || o.eyes === 'narrow') {
    px(c, cx - 3, eyeY, 2, 1, '#1a1010');
    px(c, cx + 1, eyeY, 2, 1, '#1a1010');
  } else {
    px(c, cx - 3, eyeY - 1, 2, 2, '#1a1010');
    px(c, cx + 1, eyeY - 1, 2, 2, '#1a1010');
  }
  // 鼻と口
  px(c, cx, eyeY + 2, 1, 1, skinDark);
  px(c, cx - 1, eyeY + 4, 3, 1, shade(o.skin, 0.6));
  if (o.cheeks) {
    px(c, cx - 5, eyeY + 1, 2, 2, '#d0503e');
    px(c, cx + 3, eyeY + 1, 2, 2, '#d0503e');
    px(c, cx - 1, eyeY + 1, 2, 2, '#c0402e');
  }
  // ひげ
  if (o.beard) {
    px(c, cx - 5, eyeY + 3, 10, 4, o.beard);
    px(c, cx - 4, eyeY + 7, 8, 4, o.beard);
    px(c, cx - 2, eyeY + 11, 4, 3, o.beard);
    px(c, cx - 1, eyeY + 4, 3, 1, shade(o.beard, 0.6));
  }
  // 髪
  if (o.hair && o.hairStyle !== 'bald') {
    px(c, cx - 6, hy - 1, 12, 3, o.hair);
    px(c, cx - 6, hy + 1, 2, o.hairStyle === 'long' ? 13 : 5, o.hair);
    px(c, cx + 4, hy + 1, 2, o.hairStyle === 'long' ? 13 : 5, o.hair);
    if (o.hairStyle === 'fringe') px(c, cx - 4, hy + 2, 6, 1, o.hair);
  } else if (o.hairStyle === 'bald' && o.hair) {
    px(c, cx - 6, hy + 3, 2, 4, o.hair);
    px(c, cx + 4, hy + 3, 2, 4, o.hair);
  }
  // 帽子
  const hc = o.hatColor ?? o.body;
  switch (o.hat) {
    case 'hood':
      px(c, cx - 7, hy - 3, 14, 4, hc);
      px(c, cx - 7, hy, 2, 12, hc);
      px(c, cx + 5, hy, 2, 12, shade(hc, 0.75));
      px(c, L - 3, 20, bw + 6, 4, hc);
      break;
    case 'bard':
      px(c, cx - 9, hy - 1, 18, 2, hc);
      px(c, cx - 5, hy - 5, 10, 4, hc);
      px(c, cx - 2, hy - 7, 6, 2, hc);
      px(c, cx + 5, hy - 10, 1, 8, '#f2f0e6');
      px(c, cx + 6, hy - 11, 1, 4, '#f2f0e6');
      break;
    case 'cap':
      px(c, cx - 6, hy - 2, 12, 4, hc);
      px(c, cx - 6, hy + 1, 13, 1, shade(hc, 0.7));
      break;
    case 'helmet':
      px(c, cx - 6, hy - 2, 12, 6, '#9aa2aa');
      px(c, cx - 6, hy - 2, 12, 1, '#c8ced4');
      px(c, cx - 1, hy + 2, 2, 5, '#9aa2aa');
      px(c, cx + 3, hy - 1, 2, 5, '#7a828a');
      break;
    case 'witch':
      px(c, cx - 9, hy - 1, 18, 2, hc);
      px(c, cx - 5, hy - 5, 10, 4, hc);
      px(c, cx - 3, hy - 9, 6, 4, hc);
      px(c, cx - 1, hy - 12, 3, 3, hc);
      px(c, cx - 5, hy - 2, 10, 1, '#b08a3a');
      break;
    case 'bandana':
      px(c, cx - 6, hy - 1, 12, 3, hc);
      px(c, cx + 5, hy + 1, 3, 2, hc);
      px(c, cx - 5, eyeY + 3, 10, 4, shade(hc, 0.8));
      break;
  }
  outline(c, CHAR_W, CHAR_H, [20, 12, 8]);
}

// ---------- 背景 ----------
export const BACK_W = 384;
export const BACK_H = 256;

/** 酒場の奥の壁：梁、棚と酒瓶、ランタン、樽、窓。flicker で灯りの明るさが少し変わる */
export function paintBackdrop(c: Ctx, flicker = 0) {
  const r = seeded(7);
  const W = BACK_W;
  const H = BACK_H;
  // 壁板
  for (let x = 0; x < W; x += 12) {
    const base = ['#2a1a10', '#24160d', '#2e1d12'][Math.floor(r() * 3)];
    px(c, x, 0, 12, H, base);
    px(c, x, 0, 1, H, '#150c07');
    for (let k = 0; k < 6; k++) px(c, x + 2 + Math.floor(r() * 8), Math.floor(r() * H), 1, 3 + Math.floor(r() * 6), '#1d110a');
  }
  // 天井の梁
  px(c, 0, 0, W, 22, '#120a06');
  for (let x = 6; x < W; x += 64) {
    px(c, x, 0, 14, 30, '#1e120a');
    px(c, x, 28, 14, 2, '#0e0704');
  }
  px(c, 0, 20, W, 6, '#24160c');
  px(c, 0, 26, W, 1, '#0e0704');
  // 窓（右上・月）
  px(c, 300, 48, 46, 40, '#0e0704');
  px(c, 303, 51, 40, 34, '#1a2740');
  px(c, 330, 56, 7, 7, '#e8e4c8');
  px(c, 331, 55, 5, 1, '#e8e4c8');
  for (let i = 0; i < 6; i++) px(c, 305 + Math.floor(r() * 36), 52 + Math.floor(r() * 30), 1, 1, '#c8d0e8');
  px(c, 322, 51, 2, 34, '#0e0704');
  px(c, 303, 67, 40, 2, '#0e0704');
  // 看板
  px(c, 40, 50, 60, 26, '#3a2414');
  px(c, 42, 52, 56, 22, '#5a3a20');
  c.fillStyle = '#e8c070';
  c.font = '16px serif';
  c.textBaseline = 'middle';
  c.fillText('酒場', 54, 64);
  px(c, 50, 44, 1, 6, '#888');
  px(c, 90, 44, 1, 6, '#888');
  // 棚と酒瓶
  const bottleColors = ['#2f7a3a', '#8a3a1a', '#b08a2a', '#4a3a7a', '#7a1a1a', '#2a5a6a'];
  for (let row = 0; row < 3; row++) {
    const y = 100 + row * 34;
    px(c, 110, y, 170, 4, '#4a2d18');
    px(c, 110, y + 4, 170, 1, '#120a06');
    let x = 114;
    while (x < 272) {
      const col = bottleColors[Math.floor(r() * bottleColors.length)];
      const bh = 12 + Math.floor(r() * 8);
      const bwid = 5 + Math.floor(r() * 3);
      px(c, x, y - bh, bwid, bh, col);
      px(c, x + Math.floor(bwid / 2) - 1, y - bh - 4, 2, 4, col);
      px(c, x + 1, y - bh + 2, 1, bh - 4, shade(col.replace(/^#/, '#'), 1.6));
      px(c, x, y - bh + 4, bwid, 3, '#e8dcb8');
      x += bwid + 2 + Math.floor(r() * 3);
    }
  }
  // 樽の山（左右）
  const barrel = (x: number, y: number, s: number) => {
    px(c, x, y, s, s * 1.2, '#6b4325');
    px(c, x + 2, y, s - 4, s * 1.2, '#7a4d2b');
    px(c, x, y + s * 0.25, s, 2, '#3a3330');
    px(c, x, y + s * 0.9, s, 2, '#3a3330');
    px(c, x + s * 0.4, y + s * 0.5, 3, 3, '#2a1a10');
  };
  barrel(8, 168, 26);
  barrel(36, 168, 26);
  barrel(22, 138, 26);
  barrel(344, 168, 26);
  barrel(318, 172, 22);
  // ランタン
  const glow = 0.85 + flicker * 0.15;
  for (const x of [96, 192, 288]) {
    for (let k = 3; k >= 1; k--) {
      c.globalAlpha = 0.06 * glow * (4 - k);
      px(c, x - 10 * k, 60 - 8 * k, 20 * k + 6, 20 * k + 6, '#ffb050');
    }
    c.globalAlpha = 1;
    px(c, x + 2, 28, 1, 30, '#2a2a2a');
    px(c, x - 1, 58, 8, 2, '#2a2a2a');
    px(c, x, 60, 6, 9, shade('#ffc060', glow));
    px(c, x + 1, 61, 4, 6, '#fff0b0');
    px(c, x - 1, 69, 8, 2, '#2a2a2a');
  }
  // 床との境目（腰板）
  px(c, 0, 196, W, 60, '#1a100a');
  px(c, 0, 196, W, 2, '#3a2414');
}

/** カウンター（前板と天板、上にジョッキ） */
export const COUNTER_W = 256;
export const COUNTER_H = 40;
export function paintCounter(c: Ctx) {
  const r = seeded(11);
  px(c, 0, 0, COUNTER_W, 6, '#6b4325');
  px(c, 0, 0, COUNTER_W, 1, '#8a5a32');
  px(c, 0, 6, COUNTER_W, 2, '#2a1a10');
  for (let x = 0; x < COUNTER_W; x += 32) {
    px(c, x, 8, 32, 32, '#4a2d18');
    px(c, x + 3, 11, 26, 26, '#553420');
    px(c, x + 3, 11, 26, 1, '#6b4325');
    px(c, x, 8, 1, 32, '#1e120a');
  }
  for (let i = 0; i < 40; i++) px(c, Math.floor(r() * COUNTER_W), 9 + Math.floor(r() * 30), 2, 1, '#3a2414');
}
