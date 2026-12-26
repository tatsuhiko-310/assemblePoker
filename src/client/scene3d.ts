// 3D の酒場。着席した目線で卓を見下ろし、視線を上げると奥のカウンターに客が座っている。
// 店内の配置は見取り図どおり：自分たちの丸卓の正面奥（東）に南北に延びるカウンターと丸椅子4つ、
// その奥に酒棚とランタン、左手（北）にもう一つの丸卓とレンガ壁、右手（南）に手すりと階段、背後に樽。
// 人物だけがドット絵の板ポリで、ほかはすべて 3D。
// 数字や操作は HUD（HTML）に任せ、ここは見た目と演出だけを受け持つ。
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { RoomView } from '../game/protocol';
import type { TableView } from '../game/view';
import { CHAR_H, CHAR_W, paintChar, type CharLook } from './pixelart';
import { CARD_LAYER, PixelPass } from './pixelpass';
import { ATTR_MARK, charmAttr, dAttr, dVal, isCharm, killedBy } from '../rules/cards';

/** 属性の色（獣・不死・竜・魔） */
export const ATTR_COLOR = ['#8fd17a', '#cdb8f0', '#ff8a6a', '#7fc0ff'];

const TABLE_Y = 0.76;
// 大きな丸テーブル
const RX = 1.8;
const RZ = 1.8;
const CARD_W = 0.13;
const CARD_H = 0.18;
/** 卓を見るときと、カウンターを見るときのカメラの注視点 */
// 卓は自分の席の後ろ上から見下ろす（奥にダンジョン、手前の縁に全員の席）
// 自分の席に座った目の高さ。横へなぞると首を振って周りを見回せる
const LOOK_TABLE = new THREE.Vector3(0, 0.56, 0.2);
const LOOK_COUNTER = new THREE.Vector3(-0.7, 1.35, -4.2);
const CAM_POS = new THREE.Vector3(0, 1.62, 2.3);
const PATRON_X = [-2.3, -1.25, -0.2, 0.85];
const PATRON_Z = -4.05;
/** カウンター：z は客側の前板、x は北端〜南端 */
const COUNTER_Z = -4.55;
const COUNTER_X0 = -4.6;
const COUNTER_X1 = 1.75;
const STOOL_SEAT = 0.6;

// ---------- 小道具：テクスチャ ----------
const PIXEL_FLAT = true;
type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
const painted: { canvas: HTMLCanvasElement; small: HTMLCanvasElement; paint: Painter; tex: THREE.CanvasTexture }[] = [];

/** 描いた絵を粗いドットに落とす：縮小して色数を減らし、半透明をなくす */
function pixelate(src: HTMLCanvasElement, dst: HTMLCanvasElement) {
  const ctx = dst.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, dst.width, dst.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(src, 0, 0, dst.width, dst.height);
  const img = ctx.getImageData(0, 0, dst.width, dst.height);
  const d = img.data;
  const q = 255 / 15;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = Math.round(d[i] / q) * q;
    d[i + 1] = Math.round(d[i + 1] / q) * q;
    d[i + 2] = Math.round(d[i + 2] / q) * q;
    d[i + 3] = d[i + 3] < 110 ? 0 : 255;
  }
  ctx.putImageData(img, 0, 0);
}

/** カードの絵：ドットに落とさず、なめらかなまま（数字を読めるように） */
function cardTex(w: number, h: number, paint: Painter): THREE.CanvasTexture {
  return canvasTex(w, h, paint, undefined, true);
}

function canvasTex(w: number, h: number, paint: Painter, repeat?: [number, number], crisp = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d')!, w, h);
  if (crisp) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    painted.push({ canvas, small: canvas, paint, tex });
    return tex;
  }
  // ドット絵風に：大きい絵ほど粗く（1ドット＝元の4〜6ピクセル）
  const px = w >= 1024 ? 6 : 4;
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(w / px));
  small.height = Math.max(1, Math.round(h / px));
  pixelate(canvas, small);
  const tex = new THREE.CanvasTexture(small);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(...repeat);
  }
  painted.push({ canvas, small, paint, tex });
  return tex;
}

/** フォントが読み込まれたら、数字を描いたテクスチャを描き直す */
function repaintAll() {
  for (const p of painted) {
    const ctx = p.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, p.canvas.width, p.canvas.height);
    p.paint(ctx, p.canvas.width, p.canvas.height);
    if (p.small !== p.canvas) pixelate(p.canvas, p.small);
    p.tex.needsUpdate = true;
  }
}

/** ざらつき。ドット絵風では平らな色面にしたいので描かない（引数は残す） */
function noise(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number, n = 9000) {
  if (PIXEL_FLAT) return;
  for (let i = 0; i < n; i++) {
    const v = Math.random();
    ctx.fillStyle = v > 0.5 ? `rgba(255,255,255,${alpha * Math.random()})` : `rgba(0,0,0,${alpha * Math.random()})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const NUM_FONT = (px: number) => `700 ${px}px Cinzel, "Shippori Mincho B1", serif`;

type FaceKind = 'dungeon' | 'boss' | 'adv' | 'equip';
const faceCache = new Map<string, THREE.CanvasTexture>();
function faceTex(kind: FaceKind, v: number): THREE.CanvasTexture {
  const key = `${kind}:${v}`;
  let t = faceCache.get(key);
  if (t) return t;
  if (kind === 'equip') {
    t = equipFaceTex(v);
    faceCache.set(key, t);
    return t;
  }
  const pal = {
    dungeon: { a: '#34495c', b: '#1c2833', edge: '#6f93b3', ink: '#bfe3fb', glow: 'rgba(159,208,240,0.55)' },
    boss: { a: '#5a2f2a', b: '#2a1715', edge: '#d0806f', ink: '#ffd0c2', glow: 'rgba(240,120,100,0.6)' },
    adv: { a: '#f7ecd2', b: '#dcc59a', edge: '#a88a52', ink: '#2b1e12', glow: 'rgba(0,0,0,0)' },
  }[kind];
  t = cardTex(256, 356, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, pal.a);
    g.addColorStop(1, pal.b);
    roundRect(ctx, 0, 0, w, h, 22);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = pal.edge;
    ctx.lineWidth = 6;
    roundRect(ctx, 12, 12, w - 24, h - 24, 14);
    ctx.stroke();
    noise(ctx, w, h, 0.06, 2500);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = pal.glow;
    ctx.shadowBlur = 24;
    ctx.fillStyle = pal.ink;
    // ダンジョンのカードは「属性×10＋数字」。数字と属性の印を描く
    const monster = kind !== 'adv';
    const num = monster ? dVal(v) : v;
    ctx.font = NUM_FONT(num >= 10 ? 130 : 170);
    ctx.fillText(String(num), w / 2, h / 2 + (monster ? -14 : 8));
    ctx.shadowBlur = 0;
    if (monster) {
      const col = ATTR_COLOR[dAttr(v)];
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.arc(w / 2, h - 92, 50, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.font = '800 62px "Shippori Mincho B1", serif';
      ctx.fillText(ATTR_MARK[dAttr(v)], w / 2, h - 90);
      ctx.fillStyle = pal.ink;
    }
    // 隅の数字は大きめに（めくって覗いたときに読めるように）
    ctx.font = NUM_FONT(num >= 10 ? 66 : 84);
    ctx.fillText(String(num), 56, 72);
    if (!monster) {
      ctx.save();
      ctx.translate(w - 56, h - 72);
      ctx.rotate(Math.PI);
      ctx.fillText(String(num), 0, 0);
      ctx.restore();
    }
  });
  faceCache.set(key, t);
  return t;
}

/** 装備の表：武器は「+3」、護符は属性の印 */
function equipFaceTex(e: number): THREE.CanvasTexture {
  const charm = isCharm(e);
  return cardTex(256, 356, (ctx, w, h) => {
    roundRect(ctx, 0, 0, w, h, 22);
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, charm ? '#2c2438' : '#3a3022');
    g.addColorStop(1, charm ? '#17121f' : '#1f1a12');
    ctx.fillStyle = g;
    ctx.fill();
    const col = charm ? ATTR_COLOR[charmAttr(e)] : '#f0cf7a';
    ctx.strokeStyle = col;
    ctx.lineWidth = 7;
    roundRect(ctx, 12, 12, w - 24, h - 24, 14);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = col;
    if (charm) {
      ctx.beginPath();
      ctx.arc(w / 2, h / 2 - 20, 80, 0, Math.PI * 2);
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.font = '800 110px "Shippori Mincho B1", serif';
      ctx.fillText(ATTR_MARK[charmAttr(e)], w / 2, h / 2 - 16);
    } else {
      // 剣の形
      ctx.save();
      ctx.translate(w / 2, h / 2 - 70);
      ctx.fillRect(-7, -60, 14, 92);
      ctx.fillRect(-30, 30, 60, 10);
      ctx.fillRect(-6, 40, 12, 28);
      ctx.restore();
      ctx.font = NUM_FONT(120);
      ctx.fillText(`+${e}`, w / 2, h / 2 + 50);
    }
    ctx.font = '700 38px "Zen Kaku Gothic New", sans-serif';
    ctx.fillText(charm ? '護符' : '武器', w / 2, h - 52);
  });
}

/** 装備の裏 */
function equipBackTex(): THREE.CanvasTexture {
  return cardTex(256, 356, (ctx, w, h) => {
    roundRect(ctx, 0, 0, w, h, 22);
    ctx.fillStyle = '#e8dcc0';
    ctx.fill();
    roundRect(ctx, 14, 14, w - 28, h - 28, 12);
    ctx.fillStyle = '#2b3a26';
    ctx.fill();
    ctx.strokeStyle = '#c9a85a';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, 70, 100, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#e8c977';
    ctx.font = '800 96px "Shippori Mincho B1", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('装', w / 2, h / 2 + 4);
  });
}

function backTex(boss: boolean): THREE.CanvasTexture {
  const base = boss ? '#3b1715' : '#1b2440';
  const line = boss ? 'rgba(235,150,130,0.75)' : 'rgba(225,232,245,0.8)';
  return cardTex(256, 356, (ctx, w, h) => {
    roundRect(ctx, 0, 0, w, h, 22);
    ctx.fillStyle = '#f1ede4';
    ctx.fill();
    roundRect(ctx, 14, 14, w - 28, h - 28, 12);
    ctx.fillStyle = base;
    ctx.fill();
    ctx.save();
    ctx.clip();
    // ドットに落としても潰れないよう、格子は地の色に近い色で太く粗く（遠目にちらつかない）
    ctx.strokeStyle = boss ? '#5a2620' : '#2b3a66';
    ctx.lineWidth = 7;
    for (let i = -h; i < w + h; i += 52) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i + h, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
    }
    // 中央の紋章
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, 62, 92, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = line;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, 44, 70, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (boss) {
      ctx.fillStyle = line;
      ctx.font = '800 64px "Shippori Mincho B1", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('伏', w / 2, h / 2 + 4);
    } else {
      ctx.beginPath();
      ctx.moveTo(w / 2, h / 2 - 48);
      ctx.lineTo(w / 2 + 28, h / 2);
      ctx.lineTo(w / 2, h / 2 + 48);
      ctx.lineTo(w / 2 - 28, h / 2);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  });
}

// ---------- 小道具：金貨（1枚＝1ゴールド） ----------
const COIN_R = 0.021;
const COIN_H = 0.0042;
/** 1山の枚数 */
const COIN_STACK = 20;
let coinMatsCache: THREE.MeshStandardMaterial[] | null = null;
function coinMaterials(): THREE.MeshStandardMaterial[] {
  if (coinMatsCache) return coinMatsCache;
  // 縁：ぎざぎざの刻み
  const side = canvasTex(256, 16, (ctx, w, h) => {
    ctx.fillStyle = '#c8962e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 64; i++) {
      ctx.fillStyle = i % 2 ? '#f2cf6a' : '#8a5e16';
      ctx.fillRect(i * 4, 0, 2, h);
    }
  });
  // 面：縁取りと王冠の刻印（明暗で浮き彫りに見せる）
  const face = canvasTex(256, 256, (ctx, w) => {
    const c = w / 2;
    const g = ctx.createRadialGradient(c * 0.7, c * 0.6, 10, c, c, c);
    g.addColorStop(0, '#ffe58a');
    g.addColorStop(0.6, '#e0ad3c');
    g.addColorStop(1, '#a8761e');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(c, c, c, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#8a5e16';
    ctx.beginPath();
    ctx.arc(c, c, c - 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffe9a0';
    ctx.beginPath();
    ctx.arc(c, c, c - 22, 0, Math.PI * 2);
    ctx.stroke();
    // 縁の点々
    ctx.fillStyle = '#8a5e16';
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(c + Math.cos(a) * (c - 34), c + Math.sin(a) * (c - 34), 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // 王冠
    const crown = (dx: number, dy: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(c - 52 + dx, c + 30 + dy);
      ctx.lineTo(c - 58 + dx, c - 28 + dy);
      ctx.lineTo(c - 28 + dx, c + dy);
      ctx.lineTo(c + dx, c - 42 + dy);
      ctx.lineTo(c + 28 + dx, c + dy);
      ctx.lineTo(c + 58 + dx, c - 28 + dy);
      ctx.lineTo(c + 52 + dx, c + 30 + dy);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(c - 54 + dx, c + 38 + dy, 108, 14);
    };
    crown(3, 3, '#7a5012');
    crown(0, 0, '#f6d270');
    noise(ctx, w, w, 0.05, 3000);
  });
  const opts = { metalness: 0.85, roughness: 0.32, color: 0xffffff, emissive: 0x3a2200, emissiveIntensity: 0.35 };
  const sideM = new THREE.MeshStandardMaterial({ ...opts, map: side });
  const faceM = new THREE.MeshStandardMaterial({ ...opts, map: face });
  coinMatsCache = [sideM, faceM, faceM];
  return coinMatsCache;
}
const coinGeo = new THREE.CylinderGeometry(COIN_R, COIN_R, COIN_H, 24);

/** 山を置く位置：中心から六角形の渦巻きに並べる */
const STACK_SPACING = COIN_R * 2.15;
const STACK_OFFSETS: [number, number][] = (() => {
  const out: [number, number][] = [[0, 0]];
  const dirs = [[1, 0], [0.5, 0.866], [-0.5, 0.866], [-1, 0], [-0.5, -0.866], [0.5, -0.866]];
  for (let ring = 1; out.length < 80; ring++) {
    let x = dirs[4][0] * ring;
    let z = dirs[4][1] * ring;
    for (let d = 0; d < 6; d++)
      for (let k = 0; k < ring; k++) {
        out.push([x * STACK_SPACING, z * STACK_SPACING]);
        x += dirs[d][0];
        z += dirs[d][1];
      }
  }
  return out;
})();

const tmpObj = new THREE.Object3D();
/** 金貨を amount 枚置く。scatter はポット用で、低い山を崩して散らす */
function buildChips(group: THREE.Group, amount: number, scatter = false) {
  for (const c of group.children) (c as THREE.InstancedMesh).dispose?.();
  group.clear();
  const n = Math.max(0, Math.floor(amount));
  if (n === 0) return;
  const per = scatter ? 6 : COIN_STACK;
  const mesh = new THREE.InstancedMesh(coinGeo, coinMaterials(), n);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  let seed = n * 7919 + (scatter ? 13 : 0);
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) {
    const si = Math.floor(i / per);
    const k = i % per;
    let [ox, oz] = STACK_OFFSETS[si % STACK_OFFSETS.length];
    const layer = Math.floor(si / STACK_OFFSETS.length);
    if (scatter) {
      ox *= 1.25;
      oz *= 1.25;
    }
    const top = k === per - 1 || i === n - 1;
    tmpObj.position.set(ox + (rnd() - 0.5) * 0.004, COIN_H / 2 + (k + layer * per) * COIN_H, oz + (rnd() - 0.5) * 0.004);
    // 崩れた山の一番上は少し傾ける
    tmpObj.rotation.set(scatter && top ? (rnd() - 0.5) * 0.5 : 0, rnd() * Math.PI * 2, scatter && top ? (rnd() - 0.5) * 0.5 : 0);
    tmpObj.updateMatrix();
    mesh.setMatrixAt(i, tmpObj.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.userData.total = n;
  group.add(mesh);
}

// ---------- 小道具：カード ----------
/** しなるカードの分割数と、卓に付いたままの奥側の割合 */
const BEND_SEGS = 24;
const BEND_FLAT = 0.14;
/** 場の i 枚目（全 n 枚、最後の2枚がボス）の置き場所。道が伸びるほど間隔を詰める */
/** ダンジョンのカードの大きさ（卓の奥に大きく並べる） */
const BOARD_SCALE = 2.5;
function boardPos(i: number, n: number): THREE.Vector3 {
  const pathN = n - 2;
  const S = BOARD_SCALE;
  const step = 0.155 * S;
  const gap = 0.1 * S;
  const width = pathN * step + gap + 2 * step;
  const x0 = -width / 2 + step / 2;
  const x = i < pathN ? x0 + i * step : x0 + pathN * step + gap + (i - pathN) * step;
  return new THREE.Vector3(x, TABLE_Y + 0.002, -0.45);
}

const cardGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
const backMat = { normal: null as THREE.Material | null, boss: null as THREE.Material | null, equip: null as THREE.Material | null };

class Card3D {
  /** 置き場所（移動はこちら） */
  group = new THREE.Group();
  /** 手前の縁を持ち上げて覗くための蝶番（奥の縁が軸） */
  hinge = new THREE.Group();
  /** 裏返しと持ち上げ（演出はこちら） */
  pivot = new THREE.Group();
  front: THREE.Mesh;
  back: THREE.Mesh;
  faceUp = false;
  /** 裏返す軸。自分の手札は前後（x）に返す：手前の縁を持ち上げて覗いたとき表が正立するように */
  flipAxis: 'x' | 'z' = 'z';
  constructor(boss: boolean | 'equip') {
    backMat.normal ??= new THREE.MeshStandardMaterial({ map: backTex(false), roughness: 0.6 });
    backMat.boss ??= new THREE.MeshStandardMaterial({ map: backTex(true), roughness: 0.6 });
    backMat.equip ??= new THREE.MeshStandardMaterial({ map: equipBackTex(), roughness: 0.6 });
    this.front = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ roughness: 0.55, transparent: true }));
    this.front.rotation.x = -Math.PI / 2;
    this.back = new THREE.Mesh(cardGeo, (boss === 'equip' ? backMat.equip : boss ? backMat.boss : backMat.normal)!.clone());
    this.back.rotation.x = Math.PI / 2;
    (this.back.material as THREE.MeshStandardMaterial).transparent = true;
    this.front.position.y = 0.0006;
    this.back.position.y = -0.0006;
    this.front.castShadow = this.back.castShadow = true;
    this.front.receiveShadow = true;
    // カードは仕上げ（ドット化・ディザ・輪郭線）の外で、画面の解像度で上から描く
    for (const m of [this.front, this.back]) {
      m.layers.set(CARD_LAYER);
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -4;
      mat.polygonOffsetUnits = -4;
    }
    this.pivot.add(this.front, this.back);
    this.hinge.position.z = -CARD_H / 2;
    this.pivot.position.z = CARD_H / 2;
    this.hinge.add(this.pivot);
    this.group.add(this.hinge);
    this.pivot.rotation.z = Math.PI; // 裏向き
  }
  setFace(kind: FaceKind, v: number) {
    const m = this.front.material as THREE.MeshStandardMaterial;
    m.map = faceTex(kind, v);
    m.needsUpdate = true;
  }
  useFrontFlip() {
    this.flipAxis = 'x';
    this.pivot.rotation.set(Math.PI, 0, 0);
    // しなるように、長さ方向に細かく分けた板にする
    this.front.geometry = new THREE.PlaneGeometry(CARD_W, CARD_H, 1, BEND_SEGS);
    this.back.geometry = new THREE.PlaneGeometry(CARD_W, CARD_H, 1, BEND_SEGS);
    this.bendable = true;
  }
  bendable = false;
  private bent = 0;
  /**
   * 覗くときのしなり。奥側 BEND_FLAT は卓に付けたまま、手前側を一定の曲率で反らせ、手前の縁で角度 theta になる。
   * 自分の手札（前後に返して伏せた状態）専用：板の座標から「置き場所（group）座標」へ写した形で計算する。
   */
  bend(theta: number) {
    if (!this.bendable || Math.abs(theta - this.bent) < 1e-4) return;
    this.bent = theta;
    const H = CARD_H;
    const vb = -H / 2 + BEND_FLAT * H;
    const R = theta > 1e-4 ? (H / 2 - vb) / theta : Infinity;
    const T = 0.0006;
    // v（group の z、奥=-H/2・手前=+H/2）に対する中心線の位置と、上向きの法線
    const at = (v: number): [number, number, number, number] => {
      if (v <= vb || !Number.isFinite(R)) return [0, v, 1, 0];
      const a = (v - vb) / R;
      return [R * (1 - Math.cos(a)), vb + R * Math.sin(a), Math.cos(a), -Math.sin(a)];
    };
    for (const [mesh, front] of [[this.front, true], [this.back, false]] as const) {
      const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
      const base = (mesh.geometry.userData.base ??= Float32Array.from(pos.array as Float32Array)) as Float32Array;
      for (let i = 0; i < pos.count; i++) {
        const py0 = base[i * 3 + 1];
        const v = front ? py0 : -py0;
        const [Y, Z, ny, nz] = at(v);
        if (front) {
          // 表（下向き）：group = (x, -pz - T, py)
          pos.setY(i, Z - T * nz);
          pos.setZ(i, -(Y - T * ny) - T);
        } else {
          // 裏（上向き）：group = (x, pz + T, -py)
          pos.setY(i, -(Z + T * nz));
          pos.setZ(i, Y + T * ny - T);
        }
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingSphere();
    }
  }
  /** 覗いている間、表を少し明るく（卓の灯りの陰になるので） */
  setGlow(k: number) {
    const m = this.front.material as THREE.MeshStandardMaterial;
    if (k > 0 && m.emissiveMap !== m.map) {
      m.emissiveMap = m.map;
      m.needsUpdate = true;
    }
    m.emissive.setScalar(k);
  }
  setOpacity(o: number) {
    (this.front.material as THREE.MeshStandardMaterial).opacity = o;
    (this.back.material as THREE.MeshStandardMaterial).opacity = o;
  }
  tint(color: number) {
    (this.front.material as THREE.MeshStandardMaterial).color.setHex(color);
  }
}

function std(color: number, rough = 0.8) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough });
}

// ---------- 家具（3D） ----------
/** 木のジョッキ（たが付き） */
function makeMug(x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const wood = std(0x9a6634, 0.75);
  const iron = new THREE.MeshStandardMaterial({ color: 0x3a3430, metalness: 0.5, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.12, 10), wood);
  body.position.y = 0.06;
  g.add(body);
  for (const hy of [0.02, 0.1]) {
    const hoop = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.012, 10, 1, true), iron);
    hoop.position.y = hy;
    g.add(hoop);
  }
  const foam = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.014, 10), std(0xf3ead2, 0.9));
  foam.position.y = 0.12;
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.08, 0.018), wood);
  handle.position.set(0.058, 0.06, 0);
  const hT = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.014, 0.018), wood);
  hT.position.set(0.05, 0.095, 0);
  const hB = hT.clone();
  hB.position.y = 0.025;
  g.add(foam, handle, hT, hB);
  g.position.set(x, y, z);
  g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  return g;
}

function makeBottle(x: number, y: number, z: number, color: number, scale = 1): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.88 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.18, 10), mat);
  body.position.y = 0.09;
  const shoulder = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.05, 10), mat);
  shoulder.position.y = 0.205;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.07, 6), mat);
  neck.position.y = 0.26;
  const label = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.06, 10, 1, true), std(0xe8dcb8, 0.9));
  label.position.y = 0.09;
  g.add(body, shoulder, neck, label);
  g.position.set(x, y, z);
  g.scale.setScalar(scale);
  return g;
}

/** 木の丸椅子（厚い座面に3本脚） */
function makeStool(seatY: number): THREE.Group {
  const g = new THREE.Group();
  const wood = std(0x7a4e2a, 0.75);
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 14), wood);
  seat.position.y = seatY - 0.01;
  seat.castShadow = true;
  g.add(seat);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.3;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, seatY, 0.045), std(0x5a361c, 0.8));
    leg.position.set(Math.cos(a) * 0.12, seatY / 2 - 0.03, Math.sin(a) * 0.12);
    leg.rotation.set(Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12);
    g.add(leg);
  }
  return g;
}

/** 蝋燭（燭台つき）。炎の材質を返すので揺らがせる */
function makeCandle(h = 0.14, holder = true): { group: THREE.Group; flame: THREE.MeshStandardMaterial } {
  const g = new THREE.Group();
  if (holder) {
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.015, 10), new THREE.MeshStandardMaterial({ color: 0x5a4a38, metalness: 0.5, roughness: 0.5 }));
    dish.position.y = 0.008;
    g.add(dish);
  }
  const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.032, h, 10), new THREE.MeshStandardMaterial({ color: 0xf4e8cc, emissive: 0x4a3010, roughness: 0.6 }));
  wax.position.y = h / 2 + 0.015;
  const flame = new THREE.MeshStandardMaterial({ color: 0xffe0a0, emissive: 0xffa030, emissiveIntensity: 2 });
  const f = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.05, 6), flame);
  f.position.y = h + 0.045;
  g.add(wax, f);
  return { group: g, flame };
}

/** 長い木の卓（架台式） */
function makeTrestleTable(len: number, wid: number): THREE.Group {
  const g = new THREE.Group();
  const wood = std(0x8a5a30, 0.7);
  const top = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, wid), wood);
  top.position.y = 0.76;
  top.castShadow = top.receiveShadow = true;
  g.add(top);
  for (const x of [-len / 2 + 0.25, len / 2 - 0.25]) {
    for (const sgn of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.82, 0.07), std(0x5a361c, 0.8));
      leg.position.set(x, 0.38, sgn * 0.16);
      leg.rotation.x = sgn * 0.35;
      g.add(leg);
    }
  }
  const stretcher = new THREE.Mesh(new THREE.BoxGeometry(len - 0.5, 0.07, 0.07), std(0x5a361c, 0.8));
  stretcher.position.y = 0.25;
  g.add(stretcher);
  return g;
}

function makeBench(len: number): THREE.Group {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.3), std(0x7a4e2a, 0.75));
  seat.position.y = 0.45;
  seat.castShadow = true;
  g.add(seat);
  for (const x of [-len / 2 + 0.15, len / 2 - 0.15]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.24), std(0x5a361c, 0.8));
    leg.position.set(x, 0.225, 0);
    g.add(leg);
  }
  return g;
}

function makeChair(): THREE.Group {
  const g = new THREE.Group();
  const wood = std(0x4a2c16, 0.75);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.42), wood);
  seat.position.y = 0.46;
  const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.04), wood);
  backrest.position.set(0, 0.7, -0.19);
  g.add(seat, backrest);
  for (const [x, z] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.46, 0.04), wood);
    leg.position.set(x, 0.23, z);
    g.add(leg);
  }
  g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  return g;
}

function makeBarrel(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.LatheGeometry(
      Array.from({ length: 9 }, (_, i) => new THREE.Vector2(0.27 + Math.sin((i / 8) * Math.PI) * 0.06, (i / 8) * 0.85)),
      20,
    ),
    new THREE.MeshStandardMaterial({
      map: canvasTex(256, 128, (c, w, h) => {
        for (let i = 0; i < 16; i++) {
          c.fillStyle = ['#94602f', '#87562a', '#a06a36'][i % 3];
          c.fillRect((i * w) / 16, 0, w / 16, h);
          c.fillStyle = '#2a1a0e';
          c.fillRect((i * w) / 16, 0, 2, h);
        }
        noise(c, w, h, 0.06, 3000);
      }),
      roughness: 0.8,
    }),
  );
  body.castShadow = true;
  g.add(body);
  for (const y of [0.12, 0.73]) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.012, 6, 24), new THREE.MeshStandardMaterial({ color: 0x3a3632, metalness: 0.6, roughness: 0.5 }));
    hoop.rotation.x = Math.PI / 2;
    hoop.position.y = y;
    g.add(hoop);
  }
  const lid = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), std(0x4a2c16, 0.8));
  lid.rotation.x = -Math.PI / 2;
  lid.position.y = 0.851;
  g.add(lid);
  return g;
}

// ---------- 板ポリのドット絵 ----------
function pixelTex(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  paint(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  return tex;
}

/** 人物の板。frames[0] が普段、frames[1] がまばたき */
class CharSprite {
  mesh: THREE.Mesh;
  frames: THREE.CanvasTexture[];
  private mat: THREE.MeshLambertMaterial;
  constructor(look: CharLook, height: number, tint = 0xffffff) {
    this.frames = [0, 1].map((f) => pixelTex(CHAR_W, CHAR_H, (c) => paintChar(c, look, f)));
    // 店の灯りで陰影が付くように（暗がりでも顔が沈みすぎないよう少し自発光）
    this.mat = new THREE.MeshLambertMaterial({ map: this.frames[0], emissiveMap: this.frames[0], emissive: 0xffffff, emissiveIntensity: 0.22, transparent: true, alphaTest: 0.5, color: tint, side: THREE.DoubleSide });
    const w = (height * CHAR_W) / CHAR_H;
    const geo = new THREE.PlaneGeometry(w, height);
    geo.translate(0, height / 2, 0); // 足元を原点に
    this.mesh = new THREE.Mesh(geo, this.mat);
  }
  setFrame(f: number) {
    if (this.mat.map !== this.frames[f]) {
      this.mat.map = this.frames[f];
      this.mat.emissiveMap = this.frames[f];
      this.mat.needsUpdate = true;
    }
  }
}

/** 客の見た目（名前で決める。名前は中身を示さない） */
const PATRON_LOOKS: Record<string, CharLook> = {
  赤ら顔の男: { skin: '#e0a080', body: '#7a4a26', girth: 18, hair: '#3a2516', hairStyle: 'bald', cheeks: true, item: 'mug', belt: '#3a2414', beard: null, seat: 'legs' },
  隅の女: { skin: '#e8c8a8', body: '#3e2c50', girth: 12, hat: 'hood', hatColor: '#2e2140', eyes: 'shadow', item: 'mug', pants: '#2a2030', seat: 'legs' },
  痩せた吟遊詩人: { skin: '#ecd0ae', body: '#3e6a3a', girth: 11, hat: 'bard', hatColor: '#9a2d2a', hair: '#a8743a', hairStyle: 'long', item: 'lute', pants: '#5a3a2a', seat: 'legs' },
  樽のそばの老人: { skin: '#d8b496', body: '#6a645e', girth: 14, hair: '#ece8e0', hairStyle: 'bald', beard: '#f0ece4', eyes: 'narrow', item: 'mug', pants: '#4a4440', seat: 'legs' },
};
/** プレイヤーの見た目（CPU は名前で、人間は席順で） */
const PLAYER_LOOKS: Record<string, CharLook> = {
  ならず者ガルド: { skin: '#c8946c', body: '#5a3a2a', girth: 17, hat: 'bandana', hatColor: '#8a2a2a', hair: '#2a1a10', hairStyle: 'short', seat: 'none', belt: '#2a1a10' },
  盗賊ミラ: { skin: '#ecc8a8', body: '#2f4a3a', girth: 12, hat: 'hood', hatColor: '#24382c', hair: '#5a2a1a', hairStyle: 'long', seat: 'none', item: 'cards' },
  老戦士ボルグ: { skin: '#c89a7a', body: '#7a7f86', girth: 18, hat: 'helmet', beard: '#9a8a7a', seat: 'none', belt: '#4a3020' },
  見習い僧ノエ: { skin: '#f0d0b0', body: '#c8b088', girth: 13, hair: '#6a4a2a', hairStyle: 'fringe', seat: 'none', belt: '#7a3a2a' },
  酔いどれ騎士: { skin: '#e0a888', body: '#8a2a2a', girth: 16, hair: '#c8a050', hairStyle: 'short', cheeks: true, seat: 'none', belt: '#c8a050' },
  黒衣の魔女: { skin: '#e8d0c0', body: '#24202e', girth: 12, hat: 'witch', hatColor: '#1a1622', hair: '#6a2a6a', hairStyle: 'long', seat: 'none' },
};
const HUMAN_LOOKS: CharLook[] = [
  { skin: '#e8c0a0', body: '#2f4f7a', girth: 14, hair: '#2a1a10', hairStyle: 'short', seat: 'none', belt: '#3a2414' },
  { skin: '#d8a888', body: '#6a4a2a', girth: 15, hat: 'cap', hatColor: '#3a5a3a', seat: 'none' },
  { skin: '#f0d0b8', body: '#7a3a5a', girth: 12, hair: '#c87a3a', hairStyle: 'long', seat: 'none' },
  { skin: '#c8906a', body: '#3a3a3a', girth: 16, hair: '#111111', hairStyle: 'short', beard: '#111111', seat: 'none' },
];

// ---------- 演出 ----------
interface Tween {
  t0: number;
  dur: number;
  step: (k: number) => void;
  done?: () => void;
}
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

export interface SceneHooks {
  onPatron?: (k: number) => void;
  onLook?: (counter: boolean) => void;
}

export class TavernScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(55, 1, 0.05, 40);
  private root: HTMLElement;
  private overlay: HTMLElement | null = null;
  private tweens: Tween[] = [];
  private raf = 0;
  private ro: ResizeObserver;
  private clock = new THREE.Clock();
  private spot!: THREE.SpotLight;
  private flames: THREE.Mesh[] = [];
  private lanterns: { light: THREE.PointLight; glass: THREE.MeshStandardMaterial; base: number; phase: number }[] = [];
  private patronSprites: CharSprite[] = [];
  private playerSprites: (CharSprite | null)[] = [];
  private blinkAt: number[] = [];
  private turnRing: THREE.Mesh;
  private dealerBtn: THREE.Mesh;
  private patrons: THREE.Mesh[] = [];
  private seatChips: THREE.Group[] = [];
  private seatBets: THREE.Group[] = [];
  private seatCards: Card3D[][] = [];
  /** 席ごとの装備のカード */
  private seatEquip: Card3D[][] = [];
  /** 装備の山（買うとここから滑ってくる） */
  private equipPile = new THREE.Group();
  private board: Card3D[] = [];
  private pot = new THREE.Group();
  private handNo = -1;
  private seatCount = 0;
  private you = 0;
  private last: { shown: number; pot: number; chips: number[]; bets: number[]; folded: boolean[]; open: boolean[]; phase: string; fell: (number | null)[] } | null = null;
  /** 視線：0=卓、1=カウンター */
  look = 0;
  lookTarget = 0;
  private yaw = 0;
  private drag: { x: number; y: number; look: number; yaw: number; moved: boolean } | null = null;
  /** 自分の手札を覗いている（押している）か、と覗き具合 0〜1 */
  private peeking = false;
  private peekAmt = 0;
  /** ショーダウンで自分の手札を表に返したか */
  private myOpen = false;
  private hooks: SceneHooks;
  private raycaster = new THREE.Raycaster();
  private anchors = new Map<string, THREE.Vector3>();
  private disposed = false;
  private pixel: PixelPass;

  constructor(root: HTMLElement, hooks: SceneHooks = {}) {
    this.root = root;
    this.hooks = hooks;
    // ドット絵風：アンチエイリアスなしの低い解像度で描き、拡大はぼかさない
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.pixel = new PixelPass(this.renderer);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    // 金貨の照り返し用の環境（金貨だけに使う）
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    for (const m of coinMaterials()) {
      m.envMap = env;
      m.envMapIntensity = 0.55;
    }
    root.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'stage-canvas';
    this.scene.background = new THREE.Color(0x2a1a0e);
    // 煙った空気：遠くほど赤茶に霞む
    this.scene.fog = new THREE.Fog(0x3a2412, 4.5, 15);
    this.buildRoom();
    this.buildTable();
    this.buildCounter();
    this.turnRing = new THREE.Mesh(
      new THREE.RingGeometry(0.13, 0.155, 40),
      new THREE.MeshBasicMaterial({ color: 0xe3a94b, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
    );
    this.turnRing.rotation.x = -Math.PI / 2;
    this.turnRing.visible = false;
    this.scene.add(this.turnRing);
    this.dealerBtn = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.01, 24),
      [
        std(0xf3efe5, 0.4),
        new THREE.MeshStandardMaterial({
          map: canvasTex(128, 128, (ctx, w) => {
            ctx.fillStyle = '#f3efe5';
            ctx.fillRect(0, 0, w, w);
            ctx.fillStyle = '#2b1e12';
            ctx.font = NUM_FONT(70);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('B', w / 2, w / 2 + 4);
          }),
          roughness: 0.4,
        }),
        std(0xf3efe5, 0.4),
      ],
    );
    this.dealerBtn.castShadow = true;
    this.scene.add(this.dealerBtn);
    this.pot.position.set(0.0, TABLE_Y, -0.08);
    this.scene.add(this.pot);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(root);
    this.resize();
    this.bindInput();
    document.fonts?.load(NUM_FONT(100)).then(() => !this.disposed && repaintAll());
    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  setOverlay(el: HTMLElement) {
    this.overlay = el;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.pixel.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---------- 部屋と家具 ----------
  private buildRoom() {
    const s = this.scene;
    // 店全体を暖色で明るく：天井側は灯りの色、床側は木の照り返し
    s.add(new THREE.HemisphereLight(0xffc888, 0x4a2c14, 0.75));
    s.add(new THREE.AmbientLight(0x6a4424, 0.5));
    // 卓の真上の吊りランプ：卓に琥珀色の光だまりを作る
    const spot = new THREE.SpotLight(0xffbe78, 34, 7, 0.55, 0.85, 1.3);
    spot.position.set(0.15, 3.1, 0.25);
    spot.target.position.set(0, TABLE_Y, -0.1);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0004;
    s.add(spot, spot.target);
    this.spot = spot;

    // 床：南北に走る板張り（見取り図の縦の板目）
    const floorTex = canvasTex(512, 512, (c, w, h) => {
      const n = 8;
      for (let i = 0; i < n; i++) {
        c.fillStyle = ['#7a4e2a', '#86572f', '#714826', '#80532d'][i % 4];
        c.fillRect((i * w) / n, 0, w / n, h);
        c.fillStyle = '#3a2210';
        c.fillRect((i * w) / n, 0, 4, h);
        c.fillRect((i * w) / n, ((i * 197) % h), w / n, 3);
        for (let k = 0; k < 14; k++) {
          c.fillStyle = 'rgba(30,16,8,0.35)';
          c.fillRect((i * w) / n + 8 + ((k * 37) % (w / n - 14)), (k * 89 + i * 51) % h, 2, 30 + ((k * 13) % 40));
        }
      }
      noise(c, w, h, 0.06, 20000);
    }, [3, 3]);
    // 板は x 方向（南北）に走らせたいので回す
    floorTex.rotation = Math.PI / 2;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(-0.8, 0, -1.5);
    floor.receiveShadow = true;
    s.add(floor);

    // 漆喰と木組みの壁（下は腰板）：柱と横木を描き込む
    const timber = canvasTex(256, 256, (c, w, h) => {
      c.fillStyle = '#d2b48a';
      c.fillRect(0, 0, w, h);
      // 漆喰のむら
      for (let i = 0; i < 40; i++) {
        c.fillStyle = i % 2 ? 'rgba(170,130,80,0.18)' : 'rgba(240,215,170,0.18)';
        c.beginPath();
        c.ellipse((i * 71) % w, (i * 53) % h, 20 + (i % 5) * 8, 10 + (i % 3) * 6, 0, 0, Math.PI * 2);
        c.fill();
      }
      const wood = (x: number, y: number, ww: number, hh: number) => {
        c.fillStyle = '#5a361a';
        c.fillRect(x, y, ww, hh);
        c.fillStyle = '#704424';
        c.fillRect(x + 3, y + 3, ww - 6, Math.max(2, hh - 6));
        c.fillStyle = '#2e1a0c';
        c.fillRect(x, y, ww, 3);
        c.fillRect(x, y, 3, hh);
      };
      // 腰板（下の 1/4）
      for (let x = 0; x < w; x += 32) wood(x, h * 0.74, 32, h * 0.26);
      // 柱・横木・筋かい
      wood(0, 0, 26, h);
      wood(0, h * 0.7, w, 18);
      wood(0, h * 0.06, w, 16);
      c.save();
      c.beginPath();
      c.rect(26, h * 0.06 + 16, w - 26, h * 0.64 - 16);
      c.clip();
      c.translate(26, h * 0.7);
      c.rotate(-Math.atan2(h * 0.64, w - 26));
      wood(0, -8, Math.hypot(w, h), 16);
      c.restore();
    }, [6, 1]);
    const brickMat = new THREE.MeshStandardMaterial({ map: timber, roughness: 0.95 });
    const plankMat = brickMat;
    const wall = (w: number, h: number, mat: THREE.Material, x: number, z: number, ry: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.position.set(x, h / 2, z);
      m.rotation.y = ry;
      m.receiveShadow = true;
      s.add(m);
      return m;
    };
    // 四方とも漆喰と木組みの壁
    wall(11, 3.6, brickMat, -1.2, -7.2, 0);
    wall(10.4, 3.6, brickMat, -5.6, -2.0, Math.PI / 2);
    wall(11, 3.6, plankMat, -1.2, 3.2, Math.PI);
    wall(10.4, 3.6, plankMat, 4.2, -2.0, -Math.PI / 2);
    this.buildFireplace();
    // 天井と梁
    const ceilTex = canvasTex(256, 256, (c, w, h) => {
      for (let i = 0; i < 8; i++) {
        c.fillStyle = ['#6a4222', '#5e3a1e', '#704626'][i % 3];
        c.fillRect((i * w) / 8, 0, w / 8, h);
        c.fillStyle = '#2a170a';
        c.fillRect((i * w) / 8, 0, 3, h);
      }
    }, [4, 4]);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(11, 10.6), new THREE.MeshStandardMaterial({ map: ceilTex, roughness: 0.9 }));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(-0.7, 3.6, -2.0);
    s.add(ceil);
    for (let x = -5; x <= 3.6; x += 1.4) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 10.4), std(0x4a2c14, 0.8));
      beam.position.set(x, 3.45, -2.0);
      s.add(beam);
    }
    // 壁の燭台（蝋燭の灯り）
    for (const [x, y, z, ry] of [[-5.5, 2.0, -5.2, Math.PI / 2], [4.1, 2.0, -3.6, -Math.PI / 2], [-3.6, 2.4, -7.1, 0], [1.5, 2.4, -7.1, 0], [1.5, 2.0, 3.1, Math.PI]] as const) {
      const g = new THREE.Group();
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 0.03), std(0x4a2c14, 0.8));
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.16), new THREE.MeshStandardMaterial({ color: 0x2a2622, metalness: 0.5, roughness: 0.5 }));
      arm.position.set(0, -0.06, 0.08);
      const c = makeCandle(0.12);
      c.group.position.set(0, -0.06, 0.16);
      g.add(plate, arm, c.group);
      g.position.set(x, y, z);
      g.rotation.y = ry;
      s.add(g);
      const l = new THREE.PointLight(0xffa040, 2.6, 4.5, 1.5);
      l.position.copy(g.localToWorld(new THREE.Vector3(0, 0.1, 0.25)));
      s.add(l);
      this.lanterns.push({ light: l, glass: c.flame, base: 2.6, phase: x * 1.7 + z });
    }
    // 北の壁の看板
    const signFace = new THREE.MeshStandardMaterial({
      map: canvasTex(512, 160, (c, w, h) => {
        // 木の看板に焼き文字
        for (let i = 0; i < 4; i++) {
          c.fillStyle = ['#8a5a30', '#7e522c', '#946234', '#835630'][i];
          c.fillRect(0, (i * h) / 4, w, h / 4);
          c.fillStyle = '#4a2c14';
          c.fillRect(0, (i * h) / 4, w, 3);
        }
        c.strokeStyle = '#3a2210';
        c.lineWidth = 10;
        c.strokeRect(5, 5, w - 10, h - 10);
        c.fillStyle = '#2a160a';
        c.font = 'bold 84px "Shippori Mincho B1", serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('ダンジョン酒場', w / 2, h / 2 + 4);
      }),
      roughness: 0.8,
    });
    const signWood = std(0x3a2414);
    // 北の壁（x=-5.6）に掛け、+x の面に文字
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 1.6), [signFace, signWood, signWood, signWood, signWood, signWood]);
    sign.position.set(-5.55, 2.5, -1.0);
    s.add(sign);

    // 北側：長い木の卓と長椅子（空いている）。蝋燭とジョッキ
    const other = new THREE.Group();
    const tt = makeTrestleTable(1.9, 0.8);
    other.add(tt, makeMug(0.45, 0.8, 0.12), makeMug(-0.55, 0.8, -0.18));
    const cnd = makeCandle(0.16);
    cnd.group.position.set(-0.05, 0.8, 0.05);
    other.add(cnd.group);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.02, 12), std(0x9a7a50, 0.6));
    plate.position.set(0.15, 0.81, -0.2);
    other.add(plate);
    for (const z of [-0.65, 0.65]) {
      const bn = makeBench(1.8);
      bn.position.z = z;
      other.add(bn);
    }
    other.position.set(-3.6, 0, -0.9);
    other.rotation.y = Math.PI / 2;
    s.add(other);
    const otherLight = new THREE.PointLight(0xffa040, 2.2, 3, 1.5);
    otherLight.position.set(-3.6, 1.1, -0.9);
    s.add(otherLight);
    this.lanterns.push({ light: otherLight, glass: cnd.flame, base: 2.2, phase: 4.2 });
    // 車輪の燭台（北の卓の上に吊る）
    s.add(this.makeChandelier(-3.6, 2.75, -0.9));

    // 背後〜南：樽
    for (const [x, z, r] of [[3.2, 1.9, 0], [3.75, 1.4, 0.6], [3.4, 2.5, 1.2], [-4.9, 2.4, 0.3]] as const) {
      const b = makeBarrel();
      b.position.set(x, 0, z);
      b.rotation.y = r;
      s.add(b);
    }
    // 南：手すりと下り階段
    const railMat = std(0x6a4222, 0.7);
    const rx = 2.7;
    const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 4.8), railMat);
    railTop.position.set(rx, 0.95, -4.2);
    s.add(railTop);
    for (let z = -1.8; z >= -6.6; z -= 0.35) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.95, 0.05), railMat);
      post.position.set(rx, 0.475, z);
      s.add(post);
    }
    const hole = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 4.8), new THREE.MeshBasicMaterial({ color: 0x050302 }));
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(rx + 0.75, 0.003, -4.2);
    s.add(hole);
    for (let i = 0; i < 9; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.05, 0.4), std(0x7a4e2a, 0.85));
      step.position.set(rx + 0.75, -0.18 * i - 0.02, -2.1 - i * 0.4);
      s.add(step);
    }
  }

  /** 石造りの暖炉（北の壁）。炎は揺らぐ */
  private buildFireplace() {
    const s = this.scene;
    const stone = canvasTex(256, 256, (c, w, h) => {
      c.fillStyle = '#3a322a';
      c.fillRect(0, 0, w, h);
      const rows = 8;
      for (let r = 0; r < rows; r++) {
        const bh = h / rows;
        let x = (r % 2) * -24;
        let k = r * 7;
        while (x < w) {
          const bw = 40 + ((k * 13) % 24);
          c.fillStyle = ['#8a7a66', '#7a6c5a', '#958470', '#6e6252', '#84745f'][k % 5];
          c.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6);
          c.fillStyle = 'rgba(255,240,210,0.15)';
          c.fillRect(x + 3, r * bh + 3, bw - 6, 3);
          x += bw;
          k++;
        }
      }
    }, [2, 2]);
    const stoneMat = new THREE.MeshStandardMaterial({ map: stone, roughness: 0.95 });
    const g = new THREE.Group();
    // 炉の両脇・上の煙突
    const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.35), stoneMat);
    jambL.position.set(0.25, 0.6, -0.6);
    const jambR = jambL.clone();
    jambR.position.z = 0.6;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.22, 1.6), std(0x5a361c, 0.8));
    lintel.position.set(0.28, 1.31, 0);
    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.2, 1.25), stoneMat);
    chimney.position.set(0.22, 2.5, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.2, 0.9), std(0x140c08, 1));
    back.position.set(0.02, 0.6, 0);
    const hearth = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 1.8), stoneMat);
    hearth.position.set(0.4, 0.04, 0);
    g.add(jambL, jambR, lintel, chimney, back, hearth);
    // 薪と炎
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 6), std(0x4a2c14, 0.9));
      log.rotation.x = Math.PI / 2;
      log.rotation.y = (i - 1) * 0.4;
      log.position.set(0.3, 0.13 + (i === 1 ? 0.07 : 0), (i - 1) * 0.08);
      g.add(log);
    }
    const fireMat = new THREE.MeshStandardMaterial({ color: 0xffc060, emissive: 0xff7a10, emissiveIntensity: 3, transparent: true, opacity: 0.92 });
    const coreMat = new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffd060, emissiveIntensity: 3 });
    for (let i = 0; i < 5; i++) {
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.07 + (i % 2) * 0.03, 0.34 + (i % 3) * 0.1, 6), i === 2 ? coreMat : fireMat);
      f.position.set(0.3, 0.3, (i - 2) * 0.1);
      f.userData.baseH = f.position.y;
      g.add(f);
      this.flames.push(f);
    }
    g.position.set(-5.55, 0, -3.4);
    s.add(g);
    const fire = new THREE.PointLight(0xff8a30, 9, 7, 1.4);
    fire.position.set(-5.0, 0.6, -3.4);
    s.add(fire);
    this.lanterns.push({ light: fire, glass: fireMat, base: 9, phase: 1.3 });
  }

  /** 車輪型の燭台（鎖で吊る） */
  private makeChandelier(x: number, y: number, z: number): THREE.Group {
    const g = new THREE.Group();
    const wood = std(0x5a361c, 0.8);
    const iron = new THREE.MeshStandardMaterial({ color: 0x2a2622, metalness: 0.5, roughness: 0.5 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.05, 6, 20), wood);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    for (let k = 0; k < 4; k++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.04, 0.04), wood);
      spoke.rotation.y = (k * Math.PI) / 4;
      g.add(spoke);
    }
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const c = makeCandle(0.12, false);
      c.group.position.set(Math.cos(a) * 0.5, 0.03, Math.sin(a) * 0.5);
      g.add(c.group);
      this.lanterns.push({ light: null as unknown as THREE.PointLight, glass: c.flame, base: 0, phase: k * 1.9 + x });
    }
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.0, 4), iron);
      chain.position.set(Math.cos(a) * 0.22, 0.45, Math.sin(a) * 0.22);
      chain.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
      g.add(chain);
    }
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.0, 4), iron);
    top.position.y = 1.35;
    g.add(top);
    g.position.set(x, y, z);
    const l = new THREE.PointLight(0xffb060, 4, 5, 1.4);
    l.position.set(x, y - 0.1, z);
    this.scene.add(l);
    this.lanterns.push({ light: l, glass: new THREE.MeshStandardMaterial(), base: 4, phase: x * 2.2 });
    return g;
  }

  private buildTable() {
    const s = this.scene;
    const felt = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 0.07, 64),
      new THREE.MeshStandardMaterial({
        // 木の天板：板を並べ、年輪と継ぎ目、使い込んだ艶むら
        map: canvasTex(1024, 1024, (ctx, w, h) => {
          const n = 9;
          for (let i = 0; i < n; i++) {
            const x0 = (i * w) / n;
            ctx.fillStyle = ['#7a4a26', '#6e4222', '#83522b', '#73461f', '#7d4c27'][i % 5];
            ctx.fillRect(x0, 0, w / n, h);
            for (let k = 0; k < 26; k++) {
              ctx.strokeStyle = `rgba(${45 + (k % 3) * 12},22,8,${0.12 + (k % 4) * 0.05})`;
              ctx.lineWidth = 1 + (k % 3);
              ctx.beginPath();
              const xx = x0 + 6 + ((k * 41 + i * 17) % (w / n - 12));
              ctx.moveTo(xx, 0);
              ctx.bezierCurveTo(xx + 8, h * 0.3, xx - 8, h * 0.6, xx + 4, h);
              ctx.stroke();
            }
            ctx.fillStyle = '#2a1508';
            ctx.fillRect(x0, 0, 4, h);
            // 節
            ctx.fillStyle = 'rgba(40,18,6,0.3)';
            ctx.beginPath();
            ctx.ellipse(x0 + w / n / 2, ((i * 331) % h), 5, 10, 0, 0, Math.PI * 2);
            ctx.fill();
          }
          const g = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, w / 2);
          g.addColorStop(0, 'rgba(255,220,170,0.10)');
          g.addColorStop(1, 'rgba(0,0,0,0.35)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
          noise(ctx, w, h, 0.06, 40000);
        }),
        roughness: 0.55,
        color: 0xc8a888,
      }),
    );
    felt.scale.set(RX, 1, RZ);
    felt.position.y = TABLE_Y - 0.035;
    felt.receiveShadow = true;
    felt.castShadow = true;
    s.add(felt);
    const apron = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.96, 0.14, 64, 1, true), std(0x3a2212, 0.6));
    apron.scale.set(RX - 0.03, 1, RZ - 0.03);
    apron.position.y = TABLE_Y - 0.1;
    s.add(apron);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.38, TABLE_Y - 0.15, 20), std(0x24160d, 0.6));
    leg.position.y = (TABLE_Y - 0.15) / 2;
    s.add(leg);
  }

  private buildCounter() {
    const s = this.scene;
    const len = COUNTER_X1 - COUNTER_X0;
    const cx = (COUNTER_X0 + COUNTER_X1) / 2;
    const woodTex = canvasTex(512, 128, (c, w, h) => {
      c.fillStyle = '#9a6634';
      c.fillRect(0, 0, w, h);
      for (let i = 0; i < 4; i++) {
        c.fillStyle = '#4a2c14';
        c.fillRect(0, (i * h) / 4, w, 3);
      }
      for (let i = 0; i < 60; i++) {
        c.strokeStyle = `rgba(${40 + (i % 3) * 10},20,8,0.25)`;
        c.lineWidth = 1 + (i % 3);
        c.beginPath();
        const y = (i * 37) % h;
        c.moveTo(0, y);
        c.bezierCurveTo(w * 0.3, y + 6, w * 0.6, y - 6, w, y + 3);
        c.stroke();
      }
      noise(c, w, h, 0.06, 8000);
    }, [3, 1]);
    const panelTex = canvasTex(256, 128, (c, w, h) => {
      // 縦の板張り
      for (let x = 0; x < w; x += 32) {
        c.fillStyle = ['#7e5028', '#734824', '#86562c', '#6e4522'][(x / 32) % 4];
        c.fillRect(x, 0, 32, h);
        c.fillStyle = '#3a2210';
        c.fillRect(x, 0, 3, h);
      }
      c.fillStyle = '#4a2c14';
      c.fillRect(0, 0, w, 8);
      c.fillRect(0, h - 10, w, 10);
      noise(c, w, h, 0.07, 5000);
    }, [len / 1.3, 1]);
    // 前板と天板
    const front = new THREE.Mesh(new THREE.BoxGeometry(len, 1.02, 0.08), new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.8 }));
    front.position.set(cx, 0.51, COUNTER_Z);
    front.receiveShadow = true;
    s.add(front);
    const topM = new THREE.Mesh(new THREE.BoxGeometry(len + 0.1, 0.07, 0.75), new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.45 }));
    topM.position.set(cx, 1.06, COUNTER_Z - 0.3);
    topM.castShadow = topM.receiveShadow = true;
    s.add(topM);
    // 南端は L 字に折れて閉じる
    const end = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.02, 0.75), new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.8 }));
    end.position.set(COUNTER_X1, 0.51, COUNTER_Z - 0.35);
    s.add(end);
    // カウンターの上：ジョッキ、瓶、帳簿
    for (const [x, kind] of [[-3.9, 'mug'], [-3.1, 'bottle'], [-2.35, 'mug'], [-1.3, 'mug'], [-0.6, 'bottle'], [-0.2, 'mug'], [0.85, 'mug'], [1.3, 'book']] as const) {
      if (kind === 'mug') s.add(makeMug(x + 0.12, 1.095, COUNTER_Z - 0.18));
      else if (kind === 'bottle') {
        // 蝋燭
        const c = makeCandle(0.15);
        c.group.position.set(x, 1.095, COUNTER_Z - 0.4);
        s.add(c.group);
        this.lanterns.push({ light: null as unknown as THREE.PointLight, glass: c.flame, base: 0, phase: x * 4.1 });
      } else {
        const book = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.22), std(0x5a3a1a));
        book.position.set(x, 1.12, COUNTER_Z - 0.4);
        book.rotation.y = 0.3;
        s.add(book);
      }
    }
    // 奥の壁：樽の台（2段積み・呑み口つき）と、壺やジョッキの木棚
    const shelfZ = -6.7;
    const shelfMat = std(0x7a4e2a, 0.75);
    const rack = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.15, 0.7), std(0x6a4222, 0.8));
    rack.position.set(-2.1, 0.575, shelfZ);
    s.add(rack);
    const tapMat = new THREE.MeshStandardMaterial({ color: 0x6a5a40, metalness: 0.6, roughness: 0.4 });
    for (const [bx, by] of [[-2.65, 1.48], [-1.55, 1.48], [-2.1, 2.1]] as const) {
      const b = makeBarrel();
      // 横に寝かせて、底をこちらに向ける
      b.rotation.x = Math.PI / 2;
      b.position.set(bx, by, shelfZ - 0.42);
      b.scale.setScalar(1.05);
      s.add(b);
      const tap = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.12, 6), tapMat);
      tap.rotation.x = Math.PI / 2;
      tap.position.set(bx, by - 0.12, shelfZ + 0.52);
      s.add(tap);
    }
    // 右の木棚：瓶は少しだけ、壺・ジョッキ・皿
    const colors = [0x3a5a2a, 0x5a2a4a, 0x2a3a6a, 0x6a2a1a];
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const sx0 = -0.4;
    const sx1 = COUNTER_X1 - 0.3;
    const sw = sx1 - sx0;
    const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.6, 0.4), shelfMat);
    sideL.position.set(sx0, 1.3, shelfZ);
    const sideR = sideL.clone();
    sideR.position.x = sx1;
    const backBoard = new THREE.Mesh(new THREE.BoxGeometry(sw, 2.6, 0.04), std(0x5a361c, 0.85));
    backBoard.position.set((sx0 + sx1) / 2, 1.3, shelfZ - 0.18);
    s.add(sideL, sideR, backBoard);
    for (let row = 0; row < 4; row++) {
      const y = 0.5 + row * 0.6;
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.05, 0.38), shelfMat);
      shelf.position.set((sx0 + sx1) / 2, y, shelfZ);
      shelf.receiveShadow = true;
      s.add(shelf);
      for (let x = sx0 + 0.15; x < sx1 - 0.12; x += 0.16 + rnd() * 0.1) {
        const r = rnd();
        if (r < 0.15) continue;
        if (row === 3 && r < 0.6) s.add(makeBottle(x, y + 0.025, shelfZ, colors[Math.floor(rnd() * colors.length)], 0.85));
        else if (r < 0.55) s.add(makeMug(x, y + 0.025, shelfZ));
        else if (r < 0.8) {
          // 素焼きの壺
          const jug = new THREE.Mesh(
            new THREE.LatheGeometry([0, 0.05, 0.075, 0.07, 0.035, 0.04].map((rr, i) => new THREE.Vector2(rr + 0.001, i * 0.04)), 10),
            std([0xa0603a, 0x8a5a34, 0xb07848][Math.floor(rnd() * 3)], 0.85),
          );
          jug.position.set(x, y + 0.025, shelfZ);
          s.add(jug);
        } else {
          const plates = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 12), std(0xc0a070, 0.6));
          plates.position.set(x, y + 0.05, shelfZ);
          s.add(plates);
        }
      }
    }
    // 樽台の上：籠
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.18, 10), std(0x9a7a40, 0.9));
    basket.position.set(-0.85, 1.24, shelfZ);
    s.add(basket);
    // ランタン（揺らぐ灯り）：カウンター上に吊るす
    for (const x of [-3.4, -1.3, 0.8]) {
      const g = new THREE.Group();
      const glassMat = new THREE.MeshStandardMaterial({ color: 0xffc070, emissive: 0xffa040, emissiveIntensity: 2.2, roughness: 0.3 });
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16, 8), glassMat);
      const capT = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.08, 8), std(0x1e1a16, 0.5));
      capT.position.y = 0.12;
      const capB = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.025, 8), std(0x1e1a16, 0.5));
      capB.position.y = -0.09;
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.2, 4), std(0x2a2622, 0.5));
      chain.position.y = 0.75;
      g.add(glass, capT, capB, chain);
      g.position.set(x, 2.2, COUNTER_Z - 0.3);
      const light = new THREE.PointLight(0xff9a48, 6, 8, 1.4);
      light.position.set(x, 2.05, COUNTER_Z + 0.2);
      s.add(g, light);
      this.lanterns.push({ light, glass: glassMat, base: 6, phase: x * 3.1 });
    }
    // 棚の奥の壁掛けランタン（奥行きが出るように暗めに）
    for (const x of [-4.2]) {
      const glassMat = new THREE.MeshStandardMaterial({ color: 0xffc070, emissive: 0xffa040, emissiveIntensity: 1.8 });
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.12), glassMat);
      glass.position.set(x, 2.95, -7.1);
      s.add(glass);
      this.lanterns.push({ light: null as unknown as THREE.PointLight, glass: glassMat, base: 0, phase: x * 2.3 });
    }
    // カウンターと客を照らす明かり（影なし）
    const barLight = new THREE.SpotLight(0xffb070, 11, 10, 0.75, 0.7, 1.2);
    barLight.position.set(-0.7, 3.3, -2.4);
    barLight.target.position.set(-0.9, 0.9, -4.6);
    s.add(barLight, barLight.target);
    // 丸椅子と客
    const names = Object.keys(PATRON_LOOKS);
    PATRON_X.forEach((x, k) => {
      const st = makeStool(STOOL_SEAT);
      st.position.set(x, 0, PATRON_Z);
      s.add(st);
      const ph = 1.42;
      const sp = new CharSprite(PATRON_LOOKS[names[k]], ph, 0xffffff);
      // 座面の高さにお尻が来るように（板の 42/56 の位置が座面）
      sp.mesh.position.set(x, STOOL_SEAT - ph * (1 - 42 / CHAR_H) + 0.02, PATRON_Z + 0.06);
      sp.mesh.userData.patron = k;
      sp.mesh.userData.baseY = sp.mesh.position.y;
      s.add(sp.mesh);
      this.patronSprites.push(sp);
      this.patrons.push(sp.mesh);
      this.blinkAt.push(performance.now() + 1000 + Math.random() * 3000);
      this.anchors.set(`patron-${k}`, new THREE.Vector3(x, sp.mesh.position.y + (k % 2 ? 1.95 : 1.5), PATRON_Z));
    });
  }

  // ---------- 座席の配置 ----------
  /** 相手の席の角度（左から右へ）。全員が卓の手前側に並び、自分は真ん中（270°）。奥はダンジョン */
  private seatAngles(n: number): number[] {
    return ({ 1: [215], 2: [212, 328], 3: [200, 236, 334], 4: [196, 230, 310, 344] } as Record<number, number[]>)[n] ?? [];
  }

  /** 席 i の、卓の縁からの割合 k の位置 */
  seatPoint(i: number, k: number): THREE.Vector3 {
    if (i === this.you) return new THREE.Vector3(0, TABLE_Y, RZ * k);
    const rel = (i - this.you + this.seatCount) % this.seatCount; // 1..n−1
    const a = (this.seatAngles(this.seatCount - 1)[rel - 1] * Math.PI) / 180;
    return new THREE.Vector3(Math.cos(a) * RX * k, TABLE_Y, -Math.sin(a) * RZ * k);
  }

  private rebuildSeats(n: number, you: number, names: string[]) {
    for (const g of [...this.seatChips, ...this.seatBets]) this.scene.remove(g);
    for (const sp of this.playerSprites) if (sp) this.scene.remove(sp.mesh);
    for (const cs of [...this.seatCards, ...this.seatEquip]) for (const c of cs) this.scene.remove(c.group);
    this.seatEquip = [];
    this.playerSprites = [];
    this.seatChips = [];
    this.seatBets = [];
    this.seatCards = [];
    this.seatCount = n;
    this.you = you;
    for (let i = 0; i < n; i++) {
      const chips = new THREE.Group();
      const bets = new THREE.Group();
      const isMe = i === you;
      // 自分の前はプレイボード：左にコイン、右の奥に装備、右の手前に手札
      const cp = isMe ? new THREE.Vector3(-0.5, TABLE_Y, this.myZ().coins) : this.seatPoint(i, 0.92);
      if (isMe) this.anchors.set('mycoins', new THREE.Vector3(-0.5, TABLE_Y, this.myZ().coins + 0.14));
      chips.position.copy(cp);
      // 使ったコインは、装備のカードの列の横に置く
      const bp = isMe ? new THREE.Vector3(-0.3, TABLE_Y, 0.46) : this.seatPoint(i, 0.66).add(this.seatSide(i, 0.17));
      bets.position.copy(bp);
      this.scene.add(chips, bets);
      this.seatChips.push(chips);
      this.seatBets.push(bets);
      // ほかのプレイヤーは名札を出さず、姿と卓の上の物だけで判断する
      if (!isMe) {
        const look = PLAYER_LOOKS[names[i]] ?? HUMAN_LOOKS[i % HUMAN_LOOKS.length];
        const sp = new CharSprite(look, 1.4, 0xe0d4c8);
        const p = this.seatPoint(i, 1.18);
        // 下半身は卓の縁に隠れる高さに座らせる
        sp.mesh.position.set(p.x, 0.05, p.z);
        this.scene.add(sp.mesh);
        this.playerSprites.push(sp);
      } else this.playerSprites.push(null);
      this.seatCards.push([]);
      this.seatEquip.push([]);
    }
  }

  /** 自分の前の並び（奥から装備・手札）。縦長の画面では手前の縁へ寄せる */
  private myZ(): { equip: number; hand: number; coins: number } {
    const d = this.camera.aspect < 1 ? 0.22 : 0;
    return { equip: 0.74 + d, hand: 1.06 + d, coins: 0.86 + d };
  }

  /** 席 i から見て右向きの、長さ len の卓上のずれ */
  private seatSide(i: number, len: number): THREE.Vector3 {
    const base = this.seatPoint(i, 1);
    return new THREE.Vector3(-base.z, 0, base.x).normalize().multiplyScalar(len);
  }

  /** 装備のカード k 枚目（全 n 枚）の置き場所。表で並べるときは間を空ける */
  private equipPos(i: number, k: number, n: number, open: boolean): { pos: THREE.Vector3; rot: number } {
    if (i === this.you) {
      // 自分：手札の右に、少しずつ重ねて並べる
      // 自分：手札の奥に、横一列に並べる
      const step = 0.14;
      return { pos: new THREE.Vector3(-0.1 + k * step, TABLE_Y + 0.003, this.myZ().equip), rot: 0 };
    }
    const step = open ? 0.12 : 0.06;
    const base = this.seatPoint(i, 0.66).add(this.seatSide(i, (k - (n - 1) / 2) * step));
    base.y = TABLE_Y + 0.003 + k * 0.0012;
    return { pos: base, rot: Math.atan2(base.x, base.z) };
  }

  // ---------- 状態の反映 ----------
  /** 装備の山を卓の右奥に積む（初回だけ） */
  private ensureEquipPile() {
    if (this.equipPile.children.length) return;
    for (let k = 0; k < 6; k++) {
      const c = new Card3D('equip');
      c.group.scale.setScalar(0.7);
      c.group.position.set(0, k * 0.0016, 0);
      c.group.rotation.y = (k % 2 ? 1 : -1) * 0.03;
      this.equipPile.add(c.group);
    }
    this.equipPile.position.set(1.3, TABLE_Y + 0.002, 0.0);
    this.equipPile.rotation.y = -0.5;
    this.scene.add(this.equipPile);
  }

  /** 装備のカードを買った枚数に合わせ、見えるものは表に返す */
  private syncEquip(g: TableView, now: number) {
    const showdown = g.phase === 'show' || ((g.phase === 'end' || g.phase === 'over') && !!g.result);
    const from = this.equipPile.position.clone().setY(TABLE_Y + 0.05);
    g.players.forEach((p, i) => {
      const cards = this.seatEquip[i];
      if (!cards) return;
      const n = p.out ? 0 : p.equipCount;
      while (cards.length < n) {
        const c = new Card3D('equip');
        c.group.scale.setScalar(i === this.you ? 1.05 : 0.65);
        this.scene.add(c.group);
        cards.push(c);
        const k = cards.length - 1;
        const { pos, rot } = this.equipPos(i, k, n, false);
        c.group.rotation.y = rot;
        this.slide(c.group, from, pos, now + 80, 420);
        c.group.userData.layout = `false:${n}`;
      }
      while (cards.length > n) this.scene.remove(cards.pop()!.group);
      const open = showdown && p.challenged;
      cards.forEach((c, k) => {
        const e = p.equip?.[k];
        if (e != null && !c.faceUp) {
          c.setFace('equip', e);
          this.flip(c, true, now + (i === this.you ? 520 : 300 + k * 110), 380);
        }
        // 枚数が増えたら詰め直し、踏破で公開したら間を空けて並べ直す
        const want = this.equipPos(i, k, n, open);
        const layout = `${open}:${n}`;
        if (c.group.userData.layout !== layout) {
          c.group.userData.layout = layout;
          const a = c.group.position.clone();
          this.tween(now, 300, (t) => c.group.position.lerpVectors(a, want.pos, ease(t)));
        }
        c.group.visible = !p.out;
      });
    });
  }

  update(r: RoomView, opts: { peek?: number[][] | null; replayShown?: number | null } = {}) {
    const g = r.game;
    if (!g) return;
    const you = g.you ?? 0;
    if (g.players.length !== this.seatCount || you !== this.you) {
      this.rebuildSeats(g.players.length, you, g.players.map((p) => p.name));
      this.handNo = -1;
    }
    const now = performance.now();
    if (g.handNo !== this.handNo) this.newHand(g, now);
    this.handNo = g.handNo;
    const last = this.last;

    // 場のカード（道4枚＋ボス2枚）
    const shown = opts.replayShown ?? g.shown;
    const vals = opts.replayShown != null && g.debug ? g.debug.board : g.board;
    let grew = 0;
    while (this.board.length < vals.length) {
      // 伸びた道はボスの手前に差し込む
      const c = new Card3D(false);
      this.board.splice(this.board.length - 2, 0, c);
      this.scene.add(c.group);
      grew++;
    }
    // 並びが決まってから、山から滑らせて置く
    for (let k = 0; k < grew; k++) {
      const i = this.board.length - 2 - grew + k;
      this.slide(this.board[i].group, new THREE.Vector3(0, TABLE_Y + 0.3, -0.75), boardPos(i, this.board.length), now + 650 + k * 160, 420);
    }
    // 演出の再生が終わって並びが短くなったら、余った道を片付ける
    if (this.board.length > vals.length) {
      const extra = this.board.splice(vals.length - 2, this.board.length - vals.length);
      for (const c of extra) this.scene.remove(c.group);
      this.layoutBoard(now, 0);
    }
    if (grew) {
      this.layoutBoard(now + 550, grew);
      this.shakeAll();
    }
    const bossAt = this.board.length - 2;
    this.board.forEach((c, i) => {
      const v = i < shown ? vals[i] : null;
      if (v != null && !c.faceUp) {
        c.setFace(i >= bossAt ? 'boss' : 'dungeon', v);
        const lastShown = opts.replayShown != null ? opts.replayShown - 1 : (last?.shown ?? 0);
        const big = i >= bossAt;
        this.flip(c, true, now + (i - lastShown) * 140 * (i < 4 ? 1 : 0), big ? 700 : 450, big);
      } else if (v == null && c.faceUp) this.flip(c, false, now, 250);
    });

    // 自分の護符で無効になる魔物は暗くする
    const meV = g.players[you];
    const killed =
      g.result && (g.phase === 'end' || g.phase === 'over')
        ? (g.result.killed[you] ?? [])
        : meV.equip && !meV.folded && !meV.out
          ? killedBy(meV.equip, vals.map((v, i) => (i < shown ? v : null)))
          : [];
    this.board.forEach((c, i) => c.tint(killed.includes(i) ? 0x6a6a6a : 0xffffff));

    // 手札
    g.players.forEach((p, i) => {
      const cards = this.seatCards[i];
      const visible = p.hand ?? (i !== you ? opts.peek?.[i] : null) ?? null;
      if (i === you) {
        // 自分の手札は伏せたまま。押している間だけ覗き、ショーダウンで表に返す
        const showdown = g.phase === 'show' || ((g.phase === 'end' || g.phase === 'over') && !!g.result);
        const open = showdown && p.challenged && !p.folded && !p.out;
        cards.forEach((c, k) => {
          if (visible) c.setFace('adv', visible[k]);
          if (open && !c.faceUp) {
            // ショーダウンでは重なりを解いて2枚を並べ直してから表に返す
            const from = c.group.position.clone();
            const to = new THREE.Vector3(-0.05 + k * 0.23, TABLE_Y + 0.004, this.myZ().hand);
            const r0 = c.group.rotation.y;
            this.tween(now, 280, (t) => {
              const e = ease(t);
              c.group.position.lerpVectors(from, to, e);
              c.group.position.y += Math.sin(t * Math.PI) * 0.02;
              c.group.rotation.y = r0 * (1 - e);
            });
            this.flip(c, true, now + 260 + k * 120, 450);
          }
          c.group.visible = !p.out;
        });
        this.myOpen = open;
        if (p.folded && last && !last.folded[i]) this.muck(cards, now);
        return;
      }
      cards.forEach((c, k) => {
        if (visible && !c.faceUp) {
          c.setFace('adv', visible[k]);
          this.flip(c, true, now + k * 120, 450);
        } else if (!visible && c.faceUp && i !== you) this.flip(c, false, now, 250);
        c.group.visible = !p.out;
      });
      // 降りたらカードを中央へ寄せて消す
      if (p.folded && last && !last.folded[i]) this.muck(cards, now);
      // 全滅したら赤く
      const fell = p.fellAt != null;
      cards.forEach((c) => c.tint(fell ? 0xff8f80 : 0xffffff));
      if (fell && last && last.fell[i] == null) this.shake(cards, now);
    });

    // 装備
    this.ensureEquipPile();
    this.syncEquip(g, now);
    g.players.forEach((p, i) => {
      if (p.folded && last && !last.folded[i]) this.muck(this.seatEquip[i] ?? [], now);
      const fell = p.fellAt != null;
      (this.seatEquip[i] ?? []).forEach((c) => c.tint(fell ? 0xff8f80 : 0xffffff));
    });

    // チップ
    const chipsNow = g.players.map((p) => p.chips);
    // 装備や入場料に使ったコインは、卓に置かずに消えるだけ
    const betsNow = g.players.map(() => 0);
    g.players.forEach((_, i) => {
      if (!last || last.chips[i] !== chipsNow[i] || this.seatChips[i].children.length === 0) buildChips(this.seatChips[i], chipsNow[i]);
      if (!last || last.bets[i] !== betsNow[i]) {
        if (betsNow[i] > 0 && (!last || betsNow[i] > last.bets[i])) this.pop(this.seatBets[i], now);
        buildChips(this.seatBets[i], betsNow[i]);
      }
    });
    // 中央には報酬を置く。踏破した人へ滑らせ、誰も踏破できなければ消える
    const potShown = g.phase === 'end' || g.phase === 'over' ? 0 : g.reward;
    if (g.phase === 'end' && last && last.phase !== 'end' && g.result) {
      const winners = g.result.winners;
      if (winners.length === 0) this.vanishPot(now);
      else this.slidePot(this.seatChips[winners[0]].position, now);
    } else if (!last || last.pot !== potShown) {
      buildChips(this.pot, potShown, true);
      this.pot.scale.setScalar(1);
      this.pot.position.set(0.0, TABLE_Y, -0.08);
    }

    // 手番とボタン
    // 手番はない（全員が同時に動く）ので、手番の輪とボタンは出さない
    this.dealerBtn.visible = false;
    this.turnRing.visible = false;

    this.last = {
      shown,
      pot: potShown,
      chips: chipsNow,
      bets: betsNow,
      folded: g.players.map((p) => p.folded),
      open: g.players.map((p) => !!p.hand),
      phase: g.phase,
      fell: g.players.map((p) => p.fellAt),
    };
  }

  private newHand(g: TableView, now: number) {
    for (const c of this.board) this.scene.remove(c.group);
    for (const cs of this.seatCards) for (const c of cs) this.scene.remove(c.group);
    for (const cs of this.seatEquip) {
      for (const c of cs) this.scene.remove(c.group);
      cs.length = 0;
    }
    this.board = [];
    const dealFrom = new THREE.Vector3(0, TABLE_Y + 0.3, -0.85);
    const n = g.board.length;
    for (let i = 0; i < n; i++) {
      const c = new Card3D(i >= n - 2);
      c.group.scale.setScalar(BOARD_SCALE);
      const to = boardPos(i, n);
      this.board.push(c);
      this.scene.add(c.group);
      this.slide(c.group, dealFrom, to, now + 300 + i * 70, 380);
    }
    g.players.forEach((p, i) => {
      const cards: Card3D[] = [];
      if (!p.out) {
        for (let k = 0; k < 2; k++) {
          const c = new Card3D(false);
          let to: THREE.Vector3;
          if (i === this.you) {
            // 装備の列の手前に、2枚を横に並べる
            to = new THREE.Vector3(-0.05 + k * 0.23, TABLE_Y + 0.004, this.myZ().hand);
            c.group.rotation.y = 0;
            c.group.scale.setScalar(1.7);
            c.useFrontFlip();
            this.anchors.set('myhand', new THREE.Vector3(0.065, TABLE_Y + 0.01, this.myZ().hand));
          } else {
            const base = this.seatPoint(i, 0.78);
            const side = new THREE.Vector3(-base.z, 0, base.x).normalize().multiplyScalar(0.1 * (k ? 1 : -1));
            to = base.clone().add(side).setY(TABLE_Y + 0.003);
            c.group.rotation.y = Math.atan2(base.x, base.z);
            c.group.scale.setScalar(1.35);
          }
          this.scene.add(c.group);
          this.slide(c.group, dealFrom, to, now + k * 260 + i * 60, 360);
          cards.push(c);
        }
      }
      this.seatCards[i] = cards;
    });
    this.last = null;
    this.myOpen = false;
    this.peekAmt = 0;
  }

  /** 場の並びを詰め直す（伸びた直後の分 fresh 枚はスライドに任せる） */
  private layoutBoard(t0: number, fresh: number) {
    const n = this.board.length;
    this.board.forEach((c, i) => {
      if (i >= n - 2 - fresh && i < n - 2) return;
      const from = c.group.position.clone();
      const to = boardPos(i, n);
      this.tween(t0, 400, (k) => c.group.position.lerpVectors(from, to, ease(k)));
    });
  }

  // ---------- 演出の部品 ----------
  private tween(delay: number, dur: number, step: (k: number) => void, done?: () => void) {
    this.tweens.push({ t0: delay, dur, step, done });
  }

  private slide(o: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, t0: number, dur: number) {
    o.position.copy(from);
    o.visible = false;
    this.tween(t0, dur, (k) => {
      o.visible = true;
      const e = ease(k);
      o.position.lerpVectors(from, to, e);
      o.position.y += Math.sin(k * Math.PI) * 0.06;
    });
  }

  private flip(c: Card3D, up: boolean, t0: number, dur: number, slam = false) {
    c.faceUp = up;
    const ax = c.flipAxis;
    const from = c.pivot.rotation[ax];
    const to = up ? 0 : Math.PI;
    this.tween(t0, dur, (k) => {
      const e = ease(k);
      c.pivot.rotation[ax] = from + (to - from) * e;
      c.pivot.position.y = Math.sin(k * Math.PI) * (slam ? 0.14 : 0.05);
    }, () => {
      c.pivot.position.y = 0;
      c.pivot.rotation[ax] = to;
      if (slam) this.pulseLight();
    });
  }

  private muck(cards: Card3D[], now: number) {
    for (const c of cards) {
      const from = c.group.position.clone();
      const to = from.clone().multiplyScalar(0.55).setY(TABLE_Y + 0.002);
      this.tween(now, 500, (k) => {
        c.group.position.lerpVectors(from, to, ease(k));
        c.setOpacity(1 - k * 0.75);
      });
    }
  }

  private shake(cards: Card3D[], now: number) {
    for (const c of cards) {
      const x0 = c.group.position.x;
      this.tween(now, 600, (k) => (c.group.position.x = x0 + Math.sin(k * 30) * 0.012 * (1 - k)), () => (c.group.position.x = x0));
    }
  }

  private pop(o: THREE.Object3D, now: number) {
    this.tween(now, 260, (k) => o.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.25));
  }

  private slidePot(to: THREE.Vector3, now: number) {
    const from = this.pot.position.clone();
    this.tween(now + 200, 800, (k) => {
      this.pot.position.lerpVectors(from, to, ease(k));
      this.pot.position.y = TABLE_Y + Math.sin(k * Math.PI) * 0.05;
    }, () => {
      buildChips(this.pot, 0);
      this.pot.position.copy(from);
    });
  }

  vanishPot(now = performance.now()) {
    const y0 = this.pot.position.y;
    this.tween(now + 200, 1400, (k) => {
      this.pot.position.y = y0 - k * 0.05;
      this.pot.scale.setScalar(1 - k * 0.6);
      // 金貨が少しずつ消えていく
      for (const c of this.pot.children) {
        const im = c as THREE.InstancedMesh;
        if (im.isInstancedMesh) im.count = Math.floor(im.userData.total * (1 - k));
      }
    }, () => {
      buildChips(this.pot, 0);
      this.pot.position.y = y0;
      this.pot.scale.setScalar(1);
    });
  }

  /** デバッグ：全員のカードを揺らす */
  shakeAll() {
    const now = performance.now();
    for (const cs of this.seatCards) this.shake(cs, now);
  }

  private pulseLight() {
    this.tween(performance.now(), 500, (k) => (this.spot.intensity = 30 + Math.sin(k * Math.PI) * 18));
  }

  // ---------- 視線の操作 ----------
  setLook(counter: boolean) {
    this.lookTarget = counter ? 1 : 0;
    // ボタンで切り替えたら正面を向き直す
    this.yaw = 0;
  }

  private bindInput() {
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      // 自分の手札を押したら覗く（離すまで）
      if (this.hitMyHand(e)) {
        this.peeking = true;
        return;
      }
      this.drag = { x: e.clientX, y: e.clientY, look: this.lookTarget, yaw: this.yaw, moved: false };
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) d.moved = true;
      // 下へドラッグすると視線が上がる（画面を引き下ろす感覚）
      this.lookTarget = Math.min(1, Math.max(0, d.look + dy / (el.clientHeight * 0.45)));
      this.yaw = Math.max(-1.6, Math.min(1.6, d.yaw - (dx / el.clientWidth) * 1.6));
    });
    const up = (e: PointerEvent) => {
      this.peeking = false;
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (!d.moved) this.pick(e);
      this.lookTarget = this.lookTarget > 0.5 ? 1 : 0;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.lookTarget = e.deltaY < 0 ? 1 : 0;
      },
      { passive: false },
    );
  }

  /** HUD のボタンなどから覗く／やめる */
  /** ドットの粗さ（1ドットが画面の何ピクセルか。1＝ドット化しない） */
  setPixelScale(n: number) {
    this.pixel.scale = n;
    this.resize();
  }

  setPeek(on: boolean) {
    this.peeking = on;
  }

  private hitMyHand(e: PointerEvent): boolean {
    if (this.look > 0.4) return false;
    const cards = this.seatCards[this.you];
    if (!cards?.length || this.myOpen) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    this.raycaster.layers.enable(CARD_LAYER);
    return this.raycaster.intersectObjects(cards.filter((c) => c.group.visible).map((c) => c.group), true).length > 0;
  }

  private pick(e: PointerEvent) {
    if (this.look < 0.6) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    const hit = this.raycaster.intersectObjects(this.patrons, true)[0];
    const k = hit?.object.userData.patron;
    if (typeof k === 'number') this.hooks.onPatron?.(k);
  }

  // ---------- 毎フレーム ----------
  private resize() {
    const w = this.root.clientWidth || 1;
    const h = this.root.clientHeight || 1;
    this.pixel.setSize(w, h, Math.min(window.devicePixelRatio || 1, 2));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private lastFrame = 0;
  private frame() {
    const now = performance.now();
    const t = this.clock.getElapsedTime();
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0.016;
    this.lastFrame = now;
    // 演出
    this.tweens = this.tweens.filter((tw) => {
      if (now < tw.t0) return true;
      const k = Math.min(1, (now - tw.t0) / tw.dur);
      tw.step(k);
      if (k >= 1) {
        tw.done?.();
        return false;
      }
      return true;
    });
    // 視線
    const prevLook = this.look;
    this.look += (this.lookTarget - this.look) * (this.drag ? 0.35 : 0.08);
    if (Math.abs(this.look - this.lookTarget) < 0.001) this.look = this.lookTarget;
    if ((prevLook > 0.5) !== (this.look > 0.5)) this.hooks.onLook?.(this.look > 0.5);
    const aspect = this.camera.aspect;
    // 縦長の画面では少し引いて、卓の幅が収まるようにする
    const back = aspect < 1.2 ? (1.2 - aspect) : 0;
    const e = ease(this.look);
    const tableLook = LOOK_TABLE.clone().add(new THREE.Vector3(0, -back * 0.1, back * 0.1));
    const counterLook = LOOK_COUNTER.clone().add(new THREE.Vector3(0, -back * 0.8, 0));
    const target = new THREE.Vector3().lerpVectors(tableLook, counterLook, e);
    const pos = CAM_POS.clone().add(new THREE.Vector3(0, back * 0.4 * (1 - e), back * 0.55 * (1 - e * 0.6)));
    this.camera.position.copy(pos);
    // 卓は横幅で合わせる（下にプレイボードがあって横長になりやすい）
    const fovTable = Math.min(70, Math.max(30, (2 * Math.atan(Math.tan((74 * Math.PI) / 360) / aspect) * 180) / Math.PI));
    // カウンターは横幅で合わせる（縦長の画面でも4人とも入るように）
    const vFromH = (hDeg: number) => (2 * Math.atan(Math.tan((hDeg * Math.PI) / 360) / aspect) * 180) / Math.PI;
    const fovCounter = Math.min(100, Math.max(52, vFromH(56)));
    this.camera.fov = fovTable + (fovCounter - fovTable) * e;
    this.camera.updateProjectionMatrix();
    const dir = target.sub(pos);
    dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.camera.lookAt(pos.clone().add(dir));
    // 自分の手札を覗く：手前の縁を持ち上げて表をこちらに向ける
    const peekWant = this.peeking && !this.myOpen && this.look < 0.4 ? 1 : 0;
    this.peekAmt += (peekWant - this.peekAmt) * Math.min(1, dt * 14);
    if (this.peekAmt < 0.001) this.peekAmt = 0;
    const mine = this.seatCards[this.you] ?? [];
    mine.forEach((c, k) => {
      const e = ease(Math.min(1, this.peekAmt));
      // 奥側を卓に付けたまま、手前をしならせて反らす（少しだけ全体も浮かせる）
      // 反りが90度を超えると縁が奥へ戻るので、上の1枚は反りを浅くして重なりの手前に来るように
      c.hinge.rotation.x = -e * (0.08 + k * 0.04);
      c.bend(e * (1.8 - k * 0.22));
      // 覗くと少しだけ扇に開く
      c.hinge.rotation.y = e * (k ? 0.1 : -0.1);
      if (!c.faceUp) c.setGlow(e * 0.55);
      else c.setGlow(0);
    });
    if (this.overlay) this.overlay.dataset.peek = this.peekAmt > 0.5 ? '1' : '';
    // ランタンの揺らぎと、人物のまばたき・身じろぎ
    for (const l of this.lanterns) {
      const f = 0.85 + Math.sin(t * 7 + l.phase) * 0.08 + Math.sin(t * 13.3 + l.phase * 2) * 0.07;
      if (l.light) l.light.intensity = l.base * f;
      l.glass.emissiveIntensity = 2 * f;
    }
    this.flames.forEach((f, i) => {
      const k = 0.8 + Math.abs(Math.sin(t * (6 + i) + i * 1.7)) * 0.35 + Math.sin(t * 17 + i) * 0.06;
      f.scale.set(1, k, 1);
      f.position.y = (f.userData.baseH as number) * (0.85 + k * 0.15);
    });
    this.patronSprites.forEach((sp, i) => {
      const blinking = now > this.blinkAt[i];
      if (blinking && now > this.blinkAt[i] + 160) this.blinkAt[i] = now + 1500 + Math.random() * 3500;
      sp.setFrame(blinking ? 1 : 0);
      sp.mesh.position.y = sp.mesh.userData.baseY + Math.round(Math.sin(t * 1.6 + i * 1.3) * 1.2) * 0.012;
      sp.mesh.rotation.y = Math.atan2(this.camera.position.x - sp.mesh.position.x, this.camera.position.z - sp.mesh.position.z);
    });
    // プレイヤーの板はカメラの方を向ける
    for (const sp of this.playerSprites) {
      if (!sp) continue;
      sp.mesh.rotation.y = Math.atan2(this.camera.position.x - sp.mesh.position.x, this.camera.position.z - sp.mesh.position.z);
    }
    if (this.turnRing.visible) (this.turnRing.material as THREE.MeshBasicMaterial).opacity = 0.45 + Math.sin(t * 4) * 0.35;
    this.pixel.render(this.scene, this.camera);
    this.placeOverlay();
  }

  /** HUD の名札を 3D の位置に合わせる */
  private placeOverlay() {
    const ov = this.overlay;
    if (!ov) return;
    ov.dataset.look = this.look > 0.5 ? 'counter' : 'table';
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    const v = new THREE.Vector3();
    ov.querySelectorAll<HTMLElement>('[data-anchor]').forEach((el) => {
      const a = el.dataset.anchor!;
      let p = this.anchors.get(a);
      if (a === 'board') p = new THREE.Vector3(0, TABLE_Y, -0.16);
      if (!p) {
        el.style.visibility = 'hidden';
        return;
      }
      v.copy(p).project(this.camera);
      const off = v.z > 1 || v.x < -1.3 || v.x > 1.3 || v.y < -1.3 || v.y > 1.3;
      el.style.visibility = off ? 'hidden' : '';
      const below = el.dataset.align === 'below';
      // 画面の端からはみ出さないように寄せる
      const half = el.offsetWidth / 2 + 6;
      const x = Math.min(w - half, Math.max(half, ((v.x + 1) / 2) * w));
      const dy = below ? '0' : el.dataset.align === 'center' ? '-50%' : '-100%';
      el.style.transform = `translate(${x}px, ${((1 - v.y) / 2) * h}px) translate(-50%, ${dy})`;
    });
  }
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}
