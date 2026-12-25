// ドット絵風の仕上げ：低い解像度で描いて、輪郭線・色の段階化・ディザをかけ、拡大はぼかさない
import * as THREE from 'three';

/** このレイヤーの物（カード）は仕上げをかけず、画面の解像度で最後に上から描く */
export const CARD_LAYER = 1;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 texel;
uniform float cameraNear;
uniform float cameraFar;
uniform vec3 inkColor;
uniform float levels;
varying vec2 vUv;

float viewZ(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  return -perspectiveDepthToViewZ(d, cameraNear, cameraFar);
}

float bayer4(vec2 p) {
  ivec2 i = ivec2(mod(p, 4.0));
  int k = i.x + i.y * 4;
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return m[k] / 16.0 - 0.5;
}

void main() {
  vec4 col = texture2D(tColor, vUv);
  gl_FragColor = col;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>

  // 輪郭線：自分より奥にある隣があれば（＝物の縁の手前側）線を引く
  float z = viewZ(vUv);
  float zl = viewZ(vUv - vec2(texel.x, 0.0));
  float zr = viewZ(vUv + vec2(texel.x, 0.0));
  float zu = viewZ(vUv + vec2(0.0, texel.y));
  float zd = viewZ(vUv - vec2(0.0, texel.y));
  float far = max(max(zl, zr), max(zu, zd)) - z;
  float edge = step(0.06 * z + 0.02, far);

  // 色を段階化（灯りのグラデーションが段々になる。ごく弱いディザで縞をやわらげる）
  vec3 c = gl_FragColor.rgb;
  c = floor(c * levels + 0.5 + bayer4(gl_FragCoord.xy) * 0.25) / levels;
  c = mix(c, inkColor, edge * 0.85);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  // 奥行きも書き出して、あとから描くカードが物の陰に正しく隠れるように
  gl_FragDepth = texture2D(tDepth, vUv).x;
}`;

export class PixelPass {
  /** 画面の1ドットが何ピクセル分か */
  scale = 2;
  private target: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private postScene = new THREE.Scene();

  constructor(private renderer: THREE.WebGLRenderer) {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthTexture: new THREE.DepthTexture(1, 1),
      samples: 0,
    });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        texel: { value: new THREE.Vector2(1, 1) },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 100 },
        inkColor: { value: new THREE.Color(0x140805) },
        levels: { value: 22 },
      },
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      toneMapped: true,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.postScene.add(this.quad);
  }

  private lightsReady = false;

  /** 画面は端末の解像度のまま、場面だけ 1/scale の解像度で描く */
  setSize(cssW: number, cssH: number, dpr: number) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(cssW, cssH, false);
    const s = this.scale <= 1 ? 1 / dpr : this.scale;
    const w = Math.max(1, Math.round(cssW / s));
    const h = Math.max(1, Math.round(cssH / s));
    this.target.setSize(w, h);
    (this.mat.uniforms.texel.value as THREE.Vector2).set(1 / w, 1 / h);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.mat.uniforms.cameraNear.value = camera.near;
    this.mat.uniforms.cameraFar.value = camera.far;
    const r = this.renderer;
    if (!this.lightsReady) {
      // 灯りはカードの層も照らす。影にはカードも映す
      scene.traverse((o) => {
        if ((o as THREE.Light).isLight) {
          o.layers.enable(CARD_LAYER);
          const sh = (o as THREE.DirectionalLight).shadow;
          if (sh?.camera) sh.camera.layers.enable(CARD_LAYER);
        }
      });
      this.lightsReady = true;
    }
    camera.layers.set(0);
    r.setRenderTarget(this.target);
    r.render(scene, camera);
    r.setRenderTarget(null);
    r.render(this.postScene, this.cam);
    // カードだけ、なめらかなまま上から
    const autoClear = r.autoClear;
    const shadowAuto = r.shadowMap.autoUpdate;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    // 背景色があると three は描く前に画面を消してしまうので、この間だけ外す
    const bg = scene.background;
    scene.background = null;
    camera.layers.set(CARD_LAYER);
    r.render(scene, camera);
    camera.layers.set(0);
    scene.background = bg;
    r.autoClear = autoClear;
    r.shadowMap.autoUpdate = shadowAuto;
  }

  dispose() {
    this.target.dispose();
    this.mat.dispose();
  }
}
