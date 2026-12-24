// 3D の卓。着席した目線で卓を見下ろし、視線を上げると奥のカウンターに酒場の客が座っている。
// 数字や操作は HUD（HTML）に任せ、ここは見た目と演出だけを受け持つ。
import * as THREE from 'three';
import type { RoomView } from '../game/protocol';
import type { TableView } from '../game/view';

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

// ---------- 小道具：人物 ----------
interface FigureOpts {
  body: number;
  skin: number;
  height?: number;
  girth?: number;
  hat?: 'none' | 'hood' | 'bard' | 'cap';
  hatColor?: number;
  hair?: number | null;
  beard?: number | null;
  redNose?: boolean;
  hunch?: number;
}

function std(color: number, rough = 0.8) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough });
}

/** 座った人物（腰から上）。原点は座面 */
function makeFigure(o: FigureOpts): THREE.Group {
  const g = new THREE.Group();
  const h = o.height ?? 1;
  const w = o.girth ?? 1;
  const torsoH = 0.5 * h;
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.13 * w, 0.17 * w, torsoH, 14), std(o.body));
  torso.position.y = torsoH / 2 + 0.02;
  torso.castShadow = true;
  g.add(torso);
  // 腿（座った姿勢）
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.06 * w, 0.22, 4, 8), std(0x2a211b));
    leg.rotation.x = Math.PI / 2;
    leg.position.set(s * 0.075 * w, 0.03, 0.12);
    g.add(leg);
  }
  const upper = new THREE.Group();
  upper.position.y = torsoH + 0.02;
  upper.rotation.x = o.hunch ?? 0;
  g.add(upper);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), std(o.skin, 0.7));
  head.position.y = 0.13;
  head.castShadow = true;
  upper.add(head);
  // 目
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), std(0x140d08, 0.3));
    eye.position.set(s * 0.035, 0.145, 0.088);
    upper.add(eye);
  }
  if (o.redNose) {
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), std(0xc0443a, 0.5));
    nose.position.set(0, 0.12, 0.1);
    upper.add(nose);
    for (const s of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), new THREE.MeshStandardMaterial({ color: 0xd8584a, transparent: true, opacity: 0.7 }));
      cheek.position.set(s * 0.06, 0.1, 0.075);
      upper.add(cheek);
    }
  }
  if (o.hair != null) {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.104, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), std(o.hair));
    hair.position.y = 0.14;
    hair.rotation.x = -0.25;
    upper.add(hair);
  }
  if (o.beard != null) {
    const beard = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.26, 12), std(o.beard));
    beard.rotation.x = Math.PI;
    beard.position.set(0, -0.01, 0.07);
    upper.add(beard);
  }
  const hc = o.hatColor ?? o.body;
  if (o.hat === 'hood') {
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.135, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), std(hc));
    hood.position.set(0, 0.13, -0.02);
    hood.rotation.x = -0.35;
    upper.add(hood);
    const cape = new THREE.Mesh(new THREE.ConeGeometry(0.24 * w, 0.55, 16, 1, true), new THREE.MeshStandardMaterial({ color: hc, roughness: 0.9, side: THREE.DoubleSide }));
    cape.position.set(0, -0.2, -0.02);
    upper.add(cape);
  } else if (o.hat === 'bard') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.012, 20), std(hc));
    brim.position.y = 0.2;
    brim.rotation.z = 0.18;
    upper.add(brim);
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.16, 14), std(hc));
    crown.position.y = 0.28;
    crown.rotation.z = 0.35;
    upper.add(crown);
    const feather = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.22), new THREE.MeshStandardMaterial({ color: 0xf2f0e6, side: THREE.DoubleSide }));
    feather.position.set(0.08, 0.33, -0.02);
    feather.rotation.z = -0.7;
    upper.add(feather);
  } else if (o.hat === 'cap') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.108, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), std(hc));
    cap.position.y = 0.15;
    upper.add(cap);
  }
  // 腕
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.045 * w, 0.26 * h, 4, 8), std(o.body));
    arm.position.set(s * 0.17 * w, -0.14, 0.06);
    arm.rotation.x = -0.9;
    arm.rotation.z = s * 0.12;
    arm.castShadow = true;
    upper.add(arm);
  }
  g.userData.upper = upper;
  return g;
}

function makeMug(): THREE.Group {
  const g = new THREE.Group();
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.036, 0.11, 14), new THREE.MeshStandardMaterial({ color: 0x8a5a30, roughness: 0.6 }));
  cup.position.y = 0.055;
  const foam = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.041, 0.02, 14), std(0xf3ead2, 0.9));
  foam.position.y = 0.11;
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.008, 6, 12, Math.PI), cup.material);
  handle.position.set(0.045, 0.055, 0);
  handle.rotation.z = -Math.PI / 2;
  g.add(cup, foam, handle);
  return g;
}

function makeStool(): THREE.Group {
  const g = new THREE.Group();
  const wood = std(0x4a2f1c, 0.7);
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 18), wood);
  seat.position.y = 0.74;
  seat.castShadow = true;
  g.add(seat);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.74, 6), wood);
    leg.position.set(Math.cos(a) * 0.13, 0.37, Math.sin(a) * 0.13);
    leg.rotation.set(Math.sin(a) * 0.08, 0, -Math.cos(a) * 0.08);
    g.add(leg);
  }
  return g;
}

function makeBarrel(r = 0.32, h = 0.7): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), std(0x6b4325, 0.8));
  body.position.y = h / 2;
  body.castShadow = true;
  g.add(body);
  for (const y of [0.12, 0.5, 0.88]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(r + 0.005, 0.012, 6, 24), std(0x3a3330, 0.4));
    band.rotation.x = Math.PI / 2;
    band.position.y = h * y;
    g.add(band);
  }
  return g;
}

/** 客の見た目（名前で決める。名前は中身を示さない） */
const PATRON_LOOKS: Record<string, FigureOpts & { barrel?: boolean; lute?: boolean }> = {
  赤ら顔の男: { body: 0x6b4226, skin: 0xd98a6c, girth: 1.35, hair: 0x3a2516, redNose: true },
  隅の女: { body: 0x3b2a4a, skin: 0xe4c3a5, girth: 0.85, hat: 'hood', hatColor: 0x2e2140 },
  痩せた吟遊詩人: { body: 0x3e5f3a, skin: 0xe8c9a6, height: 1.15, girth: 0.75, hat: 'bard', hatColor: 0x8a2d2a, hair: 0x9a6a32, lute: true },
  樽のそばの老人: { body: 0x5a5550, skin: 0xd6b292, hair: 0xe8e4dc, beard: 0xeeeae2, hunch: 0.25, barrel: true },
};
const PLAYER_COLORS = [0x2f4f6f, 0x6f3a2f, 0x3f5f3a, 0x5a4a2a];
const PLAYER_HATS: FigureOpts['hat'][] = ['cap', 'none', 'cap', 'none'];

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
  private lanterns: THREE.PointLight[] = [];
  private turnRing: THREE.Mesh;
  private dealerBtn: THREE.Mesh;
  private patrons: THREE.Group[] = [];
  private players: THREE.Group[] = [];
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
    s.add(new THREE.HemisphereLight(0x8a6a50, 0x120c08, 0.5));
    s.add(new THREE.AmbientLight(0x3a2a20, 0.6));
    const spot = new THREE.SpotLight(0xffe2b0, 26, 7, 0.78, 0.55, 1.4);
    spot.position.set(0.15, 3.1, 0.25);
    spot.target.position.set(0, TABLE_Y, -0.1);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0004;
    s.add(spot, spot.target);
    // 卓の上の吊りランプ
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.22, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.6, side: THREE.DoubleSide }));
    shade.position.set(0.15, 3.2, 0.25);
    s.add(shade);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({
        map: canvasTex(
          512,
          512,
          (ctx, w, h) => {
            for (let i = 0; i < 8; i++) {
              ctx.fillStyle = ['#2a1b12', '#31200f', '#261810', '#2e1d13'][i % 4];
              ctx.fillRect(0, (i * h) / 8, w, h / 8);
              ctx.fillStyle = 'rgba(0,0,0,0.5)';
              ctx.fillRect(0, (i * h) / 8, w, 2);
              ctx.fillRect(((i * 137) % w), (i * h) / 8, 2, h / 8);
            }
            noise(ctx, w, h, 0.12);
          },
          [6, 6],
        ),
        roughness: 0.85,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    s.add(floor);

    const wallTex = canvasTex(
      512,
      512,
      (ctx, w, h) => {
        for (let i = 0; i < 10; i++) {
          ctx.fillStyle = i % 2 ? '#22160e' : '#1d130c';
          ctx.fillRect((i * w) / 10, 0, w / 10, h);
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect((i * w) / 10, 0, 2, h);
        }
        noise(ctx, w, h, 0.1);
      },
      [4, 1],
    );
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.2), wallMat);
    back.position.set(0, 2.1, -5.4);
    s.add(back);
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.PlaneGeometry(10, 4.2), wallMat);
      side.position.set(sx * 5, 2.1, -0.5);
      side.rotation.y = -sx * Math.PI / 2;
      s.add(side);
    }
    // 梁
    for (let i = 0; i < 4; i++) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(10, 0.18, 0.22), std(0x1a0f08));
      beam.position.set(0, 3.6, -4.6 + i * 1.8);
      s.add(beam);
    }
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
    const wood = new THREE.MeshStandardMaterial({
      map: canvasTex(
        256,
        256,
        (ctx, w, h) => {
          ctx.fillStyle = '#3b2414';
          ctx.fillRect(0, 0, w, h);
          for (let i = 0; i < 40; i++) {
            ctx.strokeStyle = `rgba(0,0,0,${0.1 + Math.random() * 0.2})`;
            ctx.beginPath();
            const y = Math.random() * h;
            ctx.moveTo(0, y);
            ctx.bezierCurveTo(w / 3, y + 8, (2 * w) / 3, y - 8, w, y + 3);
            ctx.stroke();
          }
          noise(ctx, w, h, 0.08);
        },
        [6, 1],
      ),
      roughness: 0.6,
    });
    const bar = new THREE.Mesh(new THREE.BoxGeometry(6.6, 1.05, 0.55), wood);
    bar.position.set(0, 0.525, -4.35);
    bar.castShadow = true;
    bar.receiveShadow = true;
    s.add(bar);
    const top = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.06, 0.7), new THREE.MeshStandardMaterial({ color: 0x5a3820, roughness: 0.35 }));
    top.position.set(0, 1.08, -4.3);
    top.receiveShadow = true;
    s.add(top);
    // 棚と酒瓶
    for (let row = 0; row < 3; row++) {
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.04, 0.3), std(0x3b2414));
      shelf.position.set(0, 1.55 + row * 0.55, -5.25);
      s.add(shelf);
      for (let i = 0; i < 18; i++) {
        const hue = [0x2f6b3a, 0x7a3a1a, 0x8a6a2a, 0x3a2a5a, 0x6b1a1a][(i + row * 3) % 5];
        const hgt = 0.22 + ((i * 7 + row) % 4) * 0.04;
        const bottle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.045, hgt, 10),
          new THREE.MeshStandardMaterial({ color: hue, roughness: 0.15, metalness: 0.1, emissive: hue, emissiveIntensity: 0.15 }),
        );
        bottle.position.set(-2.6 + i * 0.3 + ((row * 0.13) % 0.2), 1.57 + row * 0.55 + hgt / 2, -5.22);
        s.add(bottle);
      }
    }
    // ランタン
    for (const x of [-2.4, 0, 2.4]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, 0.14), new THREE.MeshStandardMaterial({ color: 0xffb35a, emissive: 0xff9a3a, emissiveIntensity: 2.2 }));
      lamp.position.set(x, 2.35, -4.2);
      s.add(lamp);
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 1.2, 4), std(0x222222));
      chain.position.set(x, 3.0, -4.2);
      s.add(chain);
      const l = new THREE.PointLight(0xff9a4a, 4.5, 5.5, 1.6);
      l.position.set(x, 2.2, -4.0);
      s.add(l);
      this.lanterns.push(l);
    }
    // 客の顔を照らす灯り（卓の側から）
    const face = new THREE.SpotLight(0xffc890, 14, 7, 0.6, 0.7, 1.2);
    face.position.set(0, 2.6, -1.6);
    face.target.position.set(0, 1.2, PATRON_Z);
    s.add(face, face.target);
    // 樽の山
    for (const [x, z] of [
      [3.8, -4.6],
      [4.3, -3.9],
      [-4.1, -4.4],
    ]) {
      const b = makeBarrel(0.34, 0.75);
      b.position.set(x, 0, z);
      s.add(b);
    }
    // 客席の椅子と客
    const names = Object.keys(PATRON_LOOKS);
    PATRON_X.forEach((x, k) => {
      const stool = makeStool();
      stool.position.set(x, 0, PATRON_Z);
      s.add(stool);
      const look = PATRON_LOOKS[names[k]];
      const fig = makeFigure(look);
      fig.position.set(x, 0.77, PATRON_Z);
      // 卓の方へ体を向ける
      fig.rotation.y = Math.atan2(-x, 3.7) * 0.8;
      fig.userData.patron = k;
      fig.traverse((o) => (o.userData.patron = k));
      s.add(fig);
      this.patrons.push(fig);
      const mug = makeMug();
      mug.position.set(x + 0.18, 1.11, -4.12);
      s.add(mug);
      if (look.barrel) {
        const b = makeBarrel(0.26, 0.6);
        b.position.set(x + 0.48, 0, PATRON_Z + 0.15);
        s.add(b);
      }
      if (look.lute) {
        const lute = new THREE.Group();
        const bodyL = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10), std(0x9a6232, 0.5));
        bodyL.scale.set(1, 1.25, 0.45);
        const neck = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.02), std(0x5a3418));
        neck.position.y = 0.24;
        lute.add(bodyL, neck);
        lute.position.set(0.12, 0.3, 0.15);
        lute.rotation.z = -0.9;
        fig.add(lute);
      }
      this.anchors.set(`patron-${k}`, new THREE.Vector3(x, k % 2 ? 2.12 : 1.92, PATRON_Z));
    });
  }

  // ---------- 座席の配置 ----------
  /** 相手の席の角度（左から右へ） */
  private seatAngles(n: number): number[] {
    return ({ 1: [90], 2: [140, 40], 3: [155, 90, 25] } as Record<number, number[]>)[n] ?? [];
  }

  /** 席 i の、卓の縁からの割合 k の位置 */
  seatPoint(i: number, k: number): THREE.Vector3 {
    if (i === this.you) return new THREE.Vector3(0, TABLE_Y, RZ * k);
    const rel = (i - this.you + this.seatCount) % this.seatCount; // 1..n−1
    const a = (this.seatAngles(this.seatCount - 1)[rel - 1] * Math.PI) / 180;
    return new THREE.Vector3(Math.cos(a) * RX * k, TABLE_Y, -Math.sin(a) * RZ * k);
  }

  private rebuildSeats(n: number, you: number, names: string[]) {
    for (const g of [...this.players, ...this.seatChips, ...this.seatBets]) this.scene.remove(g);
    for (const cs of this.seatCards) for (const c of cs) this.scene.remove(c.group);
    this.players = [];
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
      const fig = new THREE.Group();
      if (!isMe) {
        const f = makeFigure({ body: PLAYER_COLORS[i % 4], skin: [0xe0b896, 0xc89a78, 0xf0cfae, 0xb88a68][i % 4], hat: PLAYER_HATS[i % 4], hatColor: 0x3a2a1a, hair: PLAYER_HATS[i % 4] === 'none' ? [0x2a1a10, 0x6a4a2a, 0x111111, 0x8a6a3a][i % 4] : null });
        const p = this.seatPoint(i, 1.28);
        f.position.set(p.x, 0.5, p.z);
        f.lookAt(0, 0.5, 0);
        fig.add(f);
        const chair = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.8, 0.08), std(0x161a22, 0.5));
        chair.position.set(p.x * 1.1, 0.75, p.z * 1.1);
        chair.lookAt(0, 0.75, 0);
        fig.add(chair);
        const ap = this.seatPoint(i, 0.86);
        this.anchors.set(`seat-${i}`, new THREE.Vector3(ap.x, TABLE_Y + 0.08, ap.z));
      }
      this.scene.add(fig);
      this.players.push(fig);
      this.seatCards.push([]);
    }
    void names;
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
    const ls = this.lanterns;
    this.tween(performance.now(), 500, (k) => ls.forEach((l) => (l.intensity = 4.5 + Math.sin(k * Math.PI) * 6)));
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
    // 灯りの揺らぎと客の身じろぎ
    this.lanterns.forEach((l, i) => (l.intensity += (4.5 + Math.sin(t * 7 + i * 2) * 0.5 + Math.sin(t * 13 + i) * 0.3 - l.intensity) * 0.2));
    this.patrons.forEach((p, i) => {
      const u = p.userData.upper as THREE.Group;
      u.rotation.z = Math.sin(t * 0.8 + i * 1.7) * 0.04;
      p.position.y = 0.77 + Math.sin(t * 1.3 + i) * 0.004;
    });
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
