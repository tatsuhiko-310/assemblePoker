// 3D の卓。着席した目線で卓を見下ろし、視線を上げると奥のカウンターに酒場の客が座っている。
// 数字や操作は HUD（HTML）に任せ、ここは見た目と演出だけを受け持つ。
import * as THREE from 'three';
import type { RoomView } from '../game/protocol';
import type { TableView } from '../game/view';
import { BACK_H, BACK_W, CHAR_H, CHAR_W, COUNTER_H, COUNTER_W, paintBackdrop, paintChar, paintCounter, type CharLook } from './pixelart';

const TABLE_Y = 0.76;
const RX = 1.55;
const RZ = 0.95;
const CARD_W = 0.13;
const CARD_H = 0.18;
const CHIP_R = 0.03;
const CHIP_H = 0.0075;
/** 卓を見るときと、カウンターを見るときのカメラの注視点 */
const LOOK_TABLE = new THREE.Vector3(0, 0.66, -0.1);
const LOOK_COUNTER = new THREE.Vector3(0, 1.32, -3.7);
const CAM_POS = new THREE.Vector3(0, 1.36, 1.52);
const PATRON_X = [-1.6, -0.54, 0.54, 1.6];
const PATRON_Z = -3.72;

// ---------- 小道具：テクスチャ ----------
type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
const painted: { canvas: HTMLCanvasElement; paint: Painter; tex: THREE.CanvasTexture }[] = [];

function canvasTex(w: number, h: number, paint: Painter, repeat?: [number, number]): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d')!, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(...repeat);
  }
  painted.push({ canvas, paint, tex });
  return tex;
}

/** フォントが読み込まれたら、数字を描いたテクスチャを描き直す */
function repaintAll() {
  for (const p of painted) {
    const ctx = p.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, p.canvas.width, p.canvas.height);
    p.paint(ctx, p.canvas.width, p.canvas.height);
    p.tex.needsUpdate = true;
  }
}

function noise(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number, n = 9000) {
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

type FaceKind = 'dungeon' | 'boss' | 'adv';
const faceCache = new Map<string, THREE.CanvasTexture>();
function faceTex(kind: FaceKind, v: number): THREE.CanvasTexture {
  const key = `${kind}:${v}`;
  let t = faceCache.get(key);
  if (t) return t;
  const pal = {
    dungeon: { a: '#34495c', b: '#1c2833', edge: '#6f93b3', ink: '#bfe3fb', glow: 'rgba(159,208,240,0.55)' },
    boss: { a: '#5a2f2a', b: '#2a1715', edge: '#d0806f', ink: '#ffd0c2', glow: 'rgba(240,120,100,0.6)' },
    adv: { a: '#f7ecd2', b: '#dcc59a', edge: '#a88a52', ink: '#2b1e12', glow: 'rgba(0,0,0,0)' },
  }[kind];
  t = canvasTex(256, 356, (ctx, w, h) => {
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
    ctx.font = NUM_FONT(v >= 10 ? 150 : 190);
    ctx.fillText(String(v), w / 2, h / 2 + 10);
    ctx.shadowBlur = 0;
    ctx.font = NUM_FONT(46);
    ctx.fillText(String(v), 40, 50);
    ctx.save();
    ctx.translate(w - 40, h - 50);
    ctx.rotate(Math.PI);
    ctx.fillText(String(v), 0, 0);
    ctx.restore();
  });
  faceCache.set(key, t);
  return t;
}

function backTex(boss: boolean): THREE.CanvasTexture {
  const base = boss ? '#3b1715' : '#1b2440';
  const line = boss ? 'rgba(235,150,130,0.75)' : 'rgba(225,232,245,0.8)';
  return canvasTex(256, 356, (ctx, w, h) => {
    roundRect(ctx, 0, 0, w, h, 22);
    ctx.fillStyle = '#f1ede4';
    ctx.fill();
    roundRect(ctx, 14, 14, w - 28, h - 28, 12);
    ctx.fillStyle = base;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    for (let i = -h; i < w + h; i += 22) {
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
    ctx.lineWidth = 4;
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

const CHIP_COLORS: Record<number, [string, string]> = {
  100: ['#1d1d24', '#e9e4d8'],
  25: ['#1f6b5c', '#eee8da'],
  5: ['#a12d2d', '#f1ebdd'],
  1: ['#e7e1d2', '#25304a'],
};
const chipMats = new Map<number, THREE.Material[]>();
function chipMaterials(den: number): THREE.Material[] {
  let m = chipMats.get(den);
  if (m) return m;
  const [base, stripe] = CHIP_COLORS[den];
  const side = canvasTex(256, 16, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = stripe;
    for (let i = 0; i < 8; i++) ctx.fillRect(i * 32 + 6, 0, 12, h);
  });
  const top = canvasTex(128, 128, (ctx, w) => {
    const c = w / 2;
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.arc(c, c, c, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = stripe;
    ctx.lineWidth = 10;
    ctx.setLineDash([14, 14]);
    ctx.beginPath();
    ctx.arc(c, c, c - 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.55, 0, Math.PI * 2);
    ctx.stroke();
  });
  const sideM = new THREE.MeshStandardMaterial({ map: side, roughness: 0.45, metalness: 0.05 });
  const topM = new THREE.MeshStandardMaterial({ map: top, roughness: 0.4, metalness: 0.05 });
  m = [sideM, topM, topM];
  chipMats.set(den, m);
  return m;
}
const chipGeo = new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, 28);

/** 金額をチップの山に分ける（100・25・5・1） */
function chipStacks(amount: number): number[][] {
  const stacks: number[][] = [];
  let a = Math.max(0, Math.floor(amount));
  for (const den of [100, 25, 5, 1]) {
    let n = Math.floor(a / den);
    a -= n * den;
    while (n > 0) {
      const k = Math.min(n, 20);
      stacks.push(Array(k).fill(den));
      n -= k;
    }
  }
  return stacks;
}

const STACK_OFFSETS = [
  [0, 0],
  [0.066, 0],
  [0.033, 0.058],
  [-0.033, 0.058],
  [-0.066, 0],
  [-0.033, -0.058],
  [0.033, -0.058],
  [0.099, 0.058],
  [-0.099, 0.058],
  [0.132, 0],
];

function buildChips(group: THREE.Group, amount: number, scatter = false) {
  group.clear();
  const stacks = chipStacks(amount);
  stacks.slice(0, STACK_OFFSETS.length).forEach((s, si) => {
    let [ox, oz] = STACK_OFFSETS[si];
    if (scatter) {
      const a = si * 2.4;
      const r = 0.03 + si * 0.017;
      ox = Math.cos(a) * r;
      oz = Math.sin(a) * r;
    }
    s.forEach((den, k) => {
      const m = new THREE.Mesh(chipGeo, chipMaterials(den));
      m.position.set(ox + (Math.random() - 0.5) * 0.003, CHIP_H / 2 + k * CHIP_H, oz + (Math.random() - 0.5) * 0.003);
      m.rotation.y = Math.random() * Math.PI;
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    });
  });
}

// ---------- 小道具：カード ----------
const cardGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
const backMat = { normal: null as THREE.Material | null, boss: null as THREE.Material | null };

class Card3D {
  /** 置き場所（移動はこちら） */
  group = new THREE.Group();
  /** 裏返しと持ち上げ（演出はこちら） */
  pivot = new THREE.Group();
  front: THREE.Mesh;
  back: THREE.Mesh;
  faceUp = false;
  constructor(boss: boolean) {
    backMat.normal ??= new THREE.MeshStandardMaterial({ map: backTex(false), roughness: 0.6 });
    backMat.boss ??= new THREE.MeshStandardMaterial({ map: backTex(true), roughness: 0.6 });
    this.front = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ roughness: 0.55, transparent: true }));
    this.front.rotation.x = -Math.PI / 2;
    this.back = new THREE.Mesh(cardGeo, (boss ? backMat.boss : backMat.normal)!.clone());
    this.back.rotation.x = Math.PI / 2;
    (this.back.material as THREE.MeshStandardMaterial).transparent = true;
    this.front.position.y = 0.0006;
    this.back.position.y = -0.0006;
    this.front.castShadow = this.back.castShadow = true;
    this.front.receiveShadow = true;
    this.pivot.add(this.front, this.back);
    this.group.add(this.pivot);
    this.pivot.rotation.z = Math.PI; // 裏向き
  }
  setFace(kind: FaceKind, v: number) {
    const m = this.front.material as THREE.MeshStandardMaterial;
    m.map = faceTex(kind, v);
    m.needsUpdate = true;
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
  private mat: THREE.MeshBasicMaterial;
  constructor(look: CharLook, height: number, tint = 0xffffff) {
    this.frames = [0, 1].map((f) => pixelTex(CHAR_W, CHAR_H, (c) => paintChar(c, look, f)));
    this.mat = new THREE.MeshBasicMaterial({ map: this.frames[0], transparent: true, alphaTest: 0.5, color: tint });
    const w = (height * CHAR_W) / CHAR_H;
    const geo = new THREE.PlaneGeometry(w, height);
    geo.translate(0, height / 2, 0); // 足元を原点に
    this.mesh = new THREE.Mesh(geo, this.mat);
  }
  setFrame(f: number) {
    if (this.mat.map !== this.frames[f]) {
      this.mat.map = this.frames[f];
      this.mat.needsUpdate = true;
    }
  }
}

/** 客の見た目（名前で決める。名前は中身を示さない） */
const PATRON_LOOKS: Record<string, CharLook> = {
  赤ら顔の男: { skin: '#e0a080', body: '#7a4a26', girth: 18, hair: '#3a2516', hairStyle: 'bald', cheeks: true, item: 'mug', belt: '#3a2414', beard: null },
  隅の女: { skin: '#e8c8a8', body: '#3e2c50', girth: 12, hat: 'hood', hatColor: '#2e2140', eyes: 'shadow', item: 'mug', pants: '#2a2030' },
  痩せた吟遊詩人: { skin: '#ecd0ae', body: '#3e6a3a', girth: 11, hat: 'bard', hatColor: '#9a2d2a', hair: '#a8743a', hairStyle: 'long', item: 'lute', pants: '#5a3a2a' },
  樽のそばの老人: { skin: '#d8b496', body: '#6a645e', girth: 14, hair: '#ece8e0', hairStyle: 'bald', beard: '#f0ece4', eyes: 'narrow', item: 'mug', pants: '#4a4440' },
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
  private backdrop!: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; next: number };
  private patronSprites: CharSprite[] = [];
  private playerSprites: (CharSprite | null)[] = [];
  private blinkAt: number[] = [];
  private turnRing: THREE.Mesh;
  private dealerBtn: THREE.Mesh;
  private patrons: THREE.Mesh[] = [];
  private seatChips: THREE.Group[] = [];
  private seatBets: THREE.Group[] = [];
  private seatCards: Card3D[][] = [];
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
  private hooks: SceneHooks;
  private raycaster = new THREE.Raycaster();
  private anchors = new Map<string, THREE.Vector3>();
  private disposed = false;

  constructor(root: HTMLElement, hooks: SceneHooks = {}) {
    this.root = root;
    this.hooks = hooks;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    root.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'stage-canvas';
    this.scene.background = new THREE.Color(0x0b0806);
    this.scene.fog = new THREE.Fog(0x0b0806, 5, 12);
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
    this.pot.position.set(0, TABLE_Y, -0.46);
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
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---------- 部屋と家具 ----------
  private buildRoom() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x8a6a50, 0x120c08, 0.6));
    s.add(new THREE.AmbientLight(0x3a2a20, 0.6));
    const spot = new THREE.SpotLight(0xffe2b0, 26, 7, 0.78, 0.55, 1.4);
    spot.position.set(0.15, 3.1, 0.25);
    spot.target.position.set(0, TABLE_Y, -0.1);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0004;
    s.add(spot, spot.target);
    this.spot = spot;
    // 床（ドット絵の板張り）
    const floorTex = pixelTex(64, 64, (c) => {
      for (let i = 0; i < 8; i++) {
        c.fillStyle = ['#2a1b12', '#31200f', '#261810', '#2e1d13'][i % 4];
        c.fillRect(0, i * 8, 64, 8);
        c.fillStyle = '#160d08';
        c.fillRect(0, i * 8, 64, 1);
        c.fillRect((i * 23) % 64, i * 8, 1, 8);
      }
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(10, 10);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.MeshLambertMaterial({ map: floorTex }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    s.add(floor);
    // 奥の壁（ドット絵の一枚絵）
    const canvas = document.createElement('canvas');
    canvas.width = BACK_W;
    canvas.height = BACK_H;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    paintBackdrop(ctx);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    this.backdrop = { tex, ctx, next: 0 };
    const bh = 12;
    const back = new THREE.Mesh(new THREE.PlaneGeometry((bh * BACK_W) / BACK_H, bh), new THREE.MeshBasicMaterial({ map: tex, fog: false, color: 0xd8d0c8 }));
    back.position.set(0, bh / 2 - 1.55, -5.6);
    s.add(back);
  }

  private buildTable() {
    const s = this.scene;
    const felt = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 0.04, 64),
      new THREE.MeshStandardMaterial({
        map: canvasTex(512, 512, (ctx, w, h) => {
          const g = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2);
          g.addColorStop(0, '#1a5558');
          g.addColorStop(1, '#0f3236');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
          noise(ctx, w, h, 0.08, 40000);
          ctx.strokeStyle = 'rgba(227,169,75,0.18)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(w / 2, h / 2, w * 0.36, h * 0.36, 0, 0, Math.PI * 2);
          ctx.stroke();
        }),
        roughness: 0.95,
      }),
    );
    felt.scale.set(RX, 1, RZ);
    felt.position.y = TABLE_Y - 0.02;
    felt.receiveShadow = true;
    felt.castShadow = true;
    s.add(felt);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(1, 0.075, 16, 80), new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: 0.45, metalness: 0.1 }));
    rail.rotation.x = Math.PI / 2;
    rail.scale.set(RX + 0.04, RZ + 0.04, 1.3);
    rail.position.y = TABLE_Y + 0.01;
    rail.castShadow = true;
    rail.receiveShadow = true;
    s.add(rail);
    const apron = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.96, 0.14, 64, 1, true), std(0x2a1a10, 0.6));
    apron.scale.set(RX + 0.06, 1, RZ + 0.06);
    apron.position.y = TABLE_Y - 0.1;
    s.add(apron);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.38, TABLE_Y - 0.15, 20), std(0x24160d, 0.6));
    leg.position.y = (TABLE_Y - 0.15) / 2;
    s.add(leg);
    // カップホルダー
    for (const a of [0.55, 2.6, 3.7, 5.7]) {
      const cup = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.01, 8, 20), new THREE.MeshStandardMaterial({ color: 0xb08a50, metalness: 0.8, roughness: 0.3 }));
      cup.rotation.x = Math.PI / 2;
      cup.position.set(Math.cos(a) * (RX + 0.04), TABLE_Y + 0.07, -Math.sin(a) * (RZ + 0.04));
      s.add(cup);
    }
  }

  private buildCounter() {
    const s = this.scene;
    const cw = 7.2;
    const counter = new THREE.Mesh(
      new THREE.PlaneGeometry(cw, (cw * COUNTER_H) / COUNTER_W),
      new THREE.MeshBasicMaterial({ map: pixelTex(COUNTER_W, COUNTER_H, paintCounter), color: 0xd0c4b8 }),
    );
    counter.position.set(0, ((cw * COUNTER_H) / COUNTER_W) / 2, -4.7);
    s.add(counter);
    const names = Object.keys(PATRON_LOOKS);
    PATRON_X.forEach((x, k) => {
      const sp = new CharSprite(PATRON_LOOKS[names[k]], 1.55, 0xe8dcd0);
      sp.mesh.position.set(x, 0, PATRON_Z);
      sp.mesh.userData.patron = k;
      s.add(sp.mesh);
      this.patronSprites.push(sp);
      this.patrons.push(sp.mesh);
      this.blinkAt.push(performance.now() + 1000 + Math.random() * 3000);
      this.anchors.set(`patron-${k}`, new THREE.Vector3(x, k % 2 ? 2.02 : 1.72, PATRON_Z));
    });
  }

  // ---------- 座席の配置 ----------
  /** 相手の席の角度（左から右へ） */
  private seatAngles(n: number): number[] {
    return ({ 1: [90], 2: [135, 45], 3: [148, 90, 32] } as Record<number, number[]>)[n] ?? [];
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
    for (const cs of this.seatCards) for (const c of cs) this.scene.remove(c.group);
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
      const cp = isMe ? new THREE.Vector3(-0.42, TABLE_Y, 0.66) : this.seatPoint(i, 0.8);
      chips.position.copy(cp);
      const bp = isMe ? new THREE.Vector3(0.0, TABLE_Y, 0.34) : this.seatPoint(i, 0.5);
      bets.position.copy(bp);
      this.scene.add(chips, bets);
      this.seatChips.push(chips);
      this.seatBets.push(bets);
      if (!isMe) {
        const look = PLAYER_LOOKS[names[i]] ?? HUMAN_LOOKS[i % HUMAN_LOOKS.length];
        const sp = new CharSprite(look, 1.4, 0xe0d4c8);
        const p = this.seatPoint(i, 1.45);
        // 下半身は卓の縁に隠れる高さに座らせる
        sp.mesh.position.set(p.x, 0.05, p.z);
        this.scene.add(sp.mesh);
        this.playerSprites.push(sp);
        const ap = this.seatPoint(i, 0.86);
        this.anchors.set(`seat-${i}`, new THREE.Vector3(ap.x, TABLE_Y + 0.08, ap.z));
      } else this.playerSprites.push(null);
      this.seatCards.push([]);
    }
  }

  // ---------- 状態の反映 ----------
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

    // 場のカード
    const shown = opts.replayShown ?? g.shown;
    const vals = opts.replayShown != null && g.debug ? g.debug.board : g.board;
    this.board.forEach((c, i) => {
      const v = i < shown ? vals[i] : null;
      if (v != null && !c.faceUp) {
        c.setFace(i >= 4 ? 'boss' : 'dungeon', v);
        const lastShown = opts.replayShown != null ? opts.replayShown - 1 : (last?.shown ?? 0);
        this.flip(c, true, now + (i - lastShown) * 140 * (i < 4 ? 1 : 0), i >= 4 ? 700 : 450, i >= 4);
      } else if (v == null && c.faceUp) this.flip(c, false, now, 250);
    });

    // 手札
    g.players.forEach((p, i) => {
      const cards = this.seatCards[i];
      const visible = p.hand ?? (i !== you ? opts.peek?.[i] : null) ?? null;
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

    // チップ
    const chipsNow = g.players.map((p) => p.chips);
    const betsNow = g.players.map((p) => p.bet);
    g.players.forEach((_, i) => {
      if (!last || last.chips[i] !== chipsNow[i] || this.seatChips[i].children.length === 0) buildChips(this.seatChips[i], chipsNow[i]);
      if (!last || last.bets[i] !== betsNow[i]) {
        if (betsNow[i] > 0 && (!last || betsNow[i] > last.bets[i])) this.pop(this.seatBets[i], now);
        buildChips(this.seatBets[i], betsNow[i]);
      }
    });
    // ポット（ベット中は前のラウンドまでの分を中央に置く）
    const potShown = g.phase === 'end' || g.phase === 'over' ? 0 : g.pot - betsNow.reduce((a, b) => a + b, 0);
    if (g.phase === 'end' && last && last.phase !== 'end' && g.result) {
      const res = g.result;
      const winners = [...new Set(res.pots.flatMap((p) => p.winners))];
      if (res.vanished > 0 && winners.length === 0) this.vanishPot(now);
      else if (winners.length) this.slidePot(this.seatChips[winners[0]].position, now);
      else buildChips(this.pot, 0);
    } else if (!last || last.pot !== potShown) {
      buildChips(this.pot, potShown, true);
      this.pot.scale.setScalar(1);
      this.pot.position.set(0, TABLE_Y, -0.46);
    }

    // 手番とボタン
    if (g.phase === 'bet' && g.turn >= 0) {
      this.turnRing.visible = true;
      this.turnRing.position.copy(this.seatChips[g.turn].position).setY(TABLE_Y + 0.002);
    } else this.turnRing.visible = false;
    if (g.button >= 0) {
      const bp = g.button === you ? new THREE.Vector3(0.3, TABLE_Y, 0.62) : this.seatPoint(g.button, 0.66);
      this.dealerBtn.position.set(bp.x, TABLE_Y + 0.005, bp.z);
    }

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
    this.board = [];
    const dealFrom = new THREE.Vector3(0, TABLE_Y + 0.3, -0.75);
    for (let i = 0; i < 6; i++) {
      const c = new Card3D(i >= 4);
      const x = i < 4 ? -0.52 + i * 0.155 : 0.2 + (i - 4) * 0.155;
      const to = new THREE.Vector3(x + 0.03, TABLE_Y + 0.002, -0.14);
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
            to = new THREE.Vector3(-0.09 + k * 0.17, TABLE_Y + 0.004, 0.63);
            c.group.scale.setScalar(1.25);
          } else {
            const base = this.seatPoint(i, 0.62);
            const side = new THREE.Vector3(-base.z, 0, base.x).normalize().multiplyScalar(0.075 * (k ? 1 : -1));
            to = base.clone().add(side).setY(TABLE_Y + 0.003);
            c.group.rotation.y = Math.atan2(base.x, base.z);
          }
          this.scene.add(c.group);
          this.slide(c.group, dealFrom, to, now + k * 260 + i * 60, 360);
          cards.push(c);
        }
      }
      this.seatCards[i] = cards;
    });
    this.last = null;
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
    const from = c.pivot.rotation.z;
    const to = up ? 0 : Math.PI;
    this.tween(t0, dur, (k) => {
      const e = ease(k);
      c.pivot.rotation.z = from + (to - from) * e;
      c.pivot.position.y = Math.sin(k * Math.PI) * (slam ? 0.14 : 0.05);
    }, () => {
      c.pivot.position.y = 0;
      c.pivot.rotation.z = to;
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
      this.pot.children.forEach((c) => ((c as THREE.Mesh).visible = Math.random() > k));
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
    this.tween(performance.now(), 500, (k) => (this.spot.intensity = 26 + Math.sin(k * Math.PI) * 18));
  }

  // ---------- 視線の操作 ----------
  setLook(counter: boolean) {
    this.lookTarget = counter ? 1 : 0;
  }

  private bindInput() {
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY, look: this.lookTarget, yaw: this.yaw, moved: false };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) d.moved = true;
      // 下へドラッグすると視線が上がる（画面を引き下ろす感覚）
      this.lookTarget = Math.min(1, Math.max(0, d.look + dy / (el.clientHeight * 0.45)));
      this.yaw = Math.max(-0.45, Math.min(0.45, d.yaw - dx / el.clientWidth));
    });
    const up = (e: PointerEvent) => {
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
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private frame() {
    const now = performance.now();
    const t = this.clock.getElapsedTime();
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
    if (!this.drag) this.yaw *= 0.92;
    const aspect = this.camera.aspect;
    // 縦長の画面では少し引いて、卓の幅が収まるようにする
    const back = aspect < 1.2 ? (1.2 - aspect) : 0;
    const e = ease(this.look);
    const tableLook = LOOK_TABLE.clone().add(new THREE.Vector3(0, back * 0.12, -back * 0.1));
    const target = new THREE.Vector3().lerpVectors(tableLook, LOOK_COUNTER, e);
    const pos = CAM_POS.clone().add(new THREE.Vector3(0, back * 0.9 * (1 - e), back * 0.55 * (1 - e * 0.6)));
    this.camera.position.copy(pos);
    const fovTable = aspect < 1 ? 50 + back * 30 : 50;
    // カウンターは横幅で合わせる（縦長の画面でも4人とも入るように）
    const vFromH = (hDeg: number) => (2 * Math.atan(Math.tan((hDeg * Math.PI) / 360) / aspect) * 180) / Math.PI;
    const fovCounter = Math.min(100, Math.max(52, vFromH(56)));
    this.camera.fov = fovTable + (fovCounter - fovTable) * e;
    this.camera.updateProjectionMatrix();
    const dir = target.sub(pos);
    dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.camera.lookAt(pos.clone().add(dir));
    // 灯りの揺らぎ（背景を描き直す）と、人物のまばたき・身じろぎ
    if (now > this.backdrop.next) {
      paintBackdrop(this.backdrop.ctx, Math.sin(t * 7) * 0.5 + Math.sin(t * 13) * 0.5);
      this.backdrop.tex.needsUpdate = true;
      this.backdrop.next = now + 140;
    }
    this.patronSprites.forEach((sp, i) => {
      const blinking = now > this.blinkAt[i];
      if (blinking && now > this.blinkAt[i] + 160) this.blinkAt[i] = now + 1500 + Math.random() * 3500;
      sp.setFrame(blinking ? 1 : 0);
      sp.mesh.position.y = Math.round(Math.sin(t * 1.6 + i * 1.3) * 1.2) * 0.012;
    });
    // プレイヤーの板はカメラの方を向ける
    for (const sp of this.playerSprites) {
      if (!sp) continue;
      sp.mesh.rotation.y = Math.atan2(this.camera.position.x - sp.mesh.position.x, this.camera.position.z - sp.mesh.position.z);
    }
    if (this.turnRing.visible) (this.turnRing.material as THREE.MeshBasicMaterial).opacity = 0.45 + Math.sin(t * 4) * 0.35;
    this.renderer.render(this.scene, this.camera);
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
      if (a === 'board') p = new THREE.Vector3(0, TABLE_Y, 0.07);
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
      el.style.transform = `translate(${x}px, ${((1 - v.y) / 2) * h}px) translate(-50%, ${below ? '0' : '-100%'})`;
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
