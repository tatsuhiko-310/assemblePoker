// ドット絵：低解像度のキャンバスに描き、拡大時はにじませない（NearestFilter）。
// 人物（客・プレイヤー）を描く。店内は 3D。

type Ctx = CanvasRenderingContext2D;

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
  /** legs＝脚まで描く（椅子は 3D）、none＝上半身だけ（下半身は卓に隠れる） */
  seat?: 'legs' | 'none';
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
  // 脚（座って膝から下）
  if (o.seat !== 'none') {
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
