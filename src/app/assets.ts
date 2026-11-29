// The realistic set shared by the review board and the welcome scene: photographed materials under the
// light of a photographed room. Everything is bundled in public/assets, all CC0:
//   · lebombo_1k.hdr, plywood_* (the kaya), rosewood_veneer1_* (the bowls): Poly Haven
//   · leaf-red.webp, leaf-momiji.webp: cut from "Red maple leaf on a white background" and
//     "Japanese Maple Leaf", Wikimedia Commons
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
/** A CSS colour token as a three.js colour. */
export function tone(name: string): THREE.Color {
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = css(name);
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return new THREE.Color().setRGB(d[0] / 255, d[1] / 255, d[2] / 255, THREE.SRGBColorSpace);
}

/** Small seeded RNG, so the textures look the same every run. */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ASSET = (f: string) => `assets/${f}`;
export const KAYA = { diff: ASSET('plywood_diff_2k.jpg'), nor: ASSET('plywood_nor_gl_1k.jpg'), rough: ASSET('plywood_rough_1k.jpg') };
const ROSEWOOD = { diff: ASSET('rosewood_veneer1_diff_1k.jpg'), nor: ASSET('rosewood_veneer1_nor_gl_1k.jpg'), rough: ASSET('rosewood_veneer1_rough_1k.jpg') };
const LEAVES = [ASSET('leaf-red.webp'), ASSET('leaf-momiji.webp')];
const HDRI = ASSET('lebombo_1k.hdr');
/** Turns the photographed room so its window is up and to the left, where the lamp is. */
const ENV_TURN = 3.35;

const images = new Map<string, Promise<HTMLImageElement>>();
export function image(url: string): Promise<HTMLImageElement> {
  let p = images.get(url);
  if (!p) {
    p = new Promise((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => no(new Error('素材没有加载：' + url));
      i.src = url;
    });
    images.set(url, p);
  }
  return p;
}

export async function texture(url: string, { srgb = false, repeat = 1, rotate = 0 } = {}): Promise<THREE.Texture> {
  const t = new THREE.Texture(await image(url));
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  if (rotate) { t.center.set(0.5, 0.5); t.rotation = rotate; }
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// ---------- light: the photographed room, or a soft room drawn in code if it will not load ----------

let hdrKit: Promise<THREE.DataTexture> | null = null;
function hdr(): Promise<THREE.DataTexture> {
  hdrKit ??= new HDRLoader().loadAsync(HDRI).then(t => { t.mapping = THREE.EquirectangularReflectionMapping; return t; });
  return hdrKit;
}

function softRoom(): THREE.Scene {
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.SphereGeometry(40, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Color(0.42, 0.4, 0.37) }, mid: { value: new THREE.Color(0.17, 0.15, 0.13) }, low: { value: new THREE.Color(0.04, 0.035, 0.03) } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 top, mid, low; varying vec3 vDir; void main() { float h = vDir.y; gl_FragColor = vec4(h > 0.0 ? mix(mid, top, pow(h, 0.8)) : mix(mid, low, pow(-h, 0.5)), 1.0); }',
  })));
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(22, 26), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 3.5, 3.25), side: THREE.DoubleSide }));
  pane.position.set(-16, 26, -12);
  pane.lookAt(0, 0, 0);
  room.add(pane);
  return room;
}

export async function environment(renderer: THREE.WebGLRenderer, scene: THREE.Scene, intensity: number): Promise<void> {
  const pm = new THREE.PMREMGenerator(renderer);
  try { scene.environment = pm.fromEquirectangular(await hdr()).texture; }
  catch { scene.environment = pm.fromScene(softRoom(), 0.02).texture; }
  scene.environmentIntensity = intensity;
  scene.environmentRotation.set(0, ENV_TURN, 0);
  pm.dispose();
}

// ---------- the board: kaya cut straight, satin, eased edges ----------

export const PAD = 0.95;   // board edge beyond the outer grid line, in grid units
const COLS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';

export function starPoints(n: number): [number, number][] {
  if (n < 7) return [];
  const e = n >= 13 ? 3 : 2;
  const pts = [e, n - 1 - e];
  const out: [number, number][] = [];
  for (const x of pts) for (const y of pts) out.push([x, y]);
  if (n % 2 === 1) {
    const c = (n - 1) / 2;
    out.push([c, c]);
    if (n >= 15) out.push([c, e], [c, n - 1 - e], [e, c], [n - 1 - e, c]);
  }
  return out;
}

/** The top: two tiles of veneer across, so the grain is as fine as the real wood, turned to run top to
 *  bottom; the lines lacquered on. Coordinates only when asked for: a real board has none. */
export async function boardTop(n: number, labels: boolean): Promise<THREE.CanvasTexture> {
  const [wood] = await Promise.all([image(KAYA.diff), document.fonts.ready]);
  const span = n - 1 + 2 * PAD;
  const C = 2048, cv = document.createElement('canvas');
  cv.width = cv.height = C;
  const g = cv.getContext('2d')!, line = css('--color-wood-line');
  g.filter = 'sepia(0.15) saturate(0.95) hue-rotate(4deg) brightness(1.75) contrast(0.85)';
  g.save();
  g.translate(C / 2, C / 2);
  g.rotate(Math.PI / 2);
  for (const x of [-C / 2, 0]) for (const y of [-C / 2, 0]) g.drawImage(wood, x, y, C / 2, C / 2);
  g.restore();
  g.filter = 'none';
  const u = C / span, o = PAD * u;
  g.strokeStyle = line;
  g.globalAlpha = 0.9;
  g.lineWidth = Math.max(2, u * 0.036);
  for (let i = 0; i < n; i++) {
    const q = o + i * u;
    g.beginPath(); g.moveTo(o, q); g.lineTo(C - o, q); g.moveTo(q, o); g.lineTo(q, C - o); g.stroke();
  }
  g.lineWidth = u * 0.07;
  g.strokeRect(o, o, (n - 1) * u, (n - 1) * u);
  g.fillStyle = line;
  for (const [a, b] of starPoints(n)) { g.beginPath(); g.arc(o + a * u, o + b * u, u * 0.1, 0, 7); g.fill(); }
  if (labels) {
    g.globalAlpha = 0.5;
    g.font = `500 ${Math.round(u * 0.34)}px "Hanken Grotesk", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const q = o + i * u;
      g.fillText(COLS[i], q, o * 0.45); g.fillText(COLS[i], q, C - o * 0.45);
      g.fillText(String(n - i), o * 0.45, q); g.fillText(String(n - i), C - o * 0.45, q);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

async function boardSide(): Promise<THREE.CanvasTexture> {
  const wood = await image(KAYA.diff), cv = document.createElement('canvas');
  cv.width = cv.height = 1024;
  const g = cv.getContext('2d')!;
  g.filter = 'sepia(0.4) saturate(1.3) brightness(0.92)';
  g.drawImage(wood, 0, 0, 1024, 1024);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A board of n lines: a slab of kaya (its top at y = 0), and for a floor board four legs beneath it.
 *  `userData.top` is the top's material, so its texture can be swapped (coordinates on or off). */
export async function boardMesh(n: number, labels: boolean, { thick = 1.5, legs = 0 } = {}): Promise<THREE.Group> {
  const span = n - 1 + 2 * PAD;
  const [top, side, nor, rough] = await Promise.all([boardTop(n, labels), boardSide(),
    texture(KAYA.nor, { rotate: Math.PI / 2, repeat: 2 }), texture(KAYA.rough, { rotate: Math.PI / 2, repeat: 2 })]);
  // an oiled, satin top: the light spreads over it instead of glaring off it
  const topMat = new THREE.MeshPhysicalMaterial({ map: top, normalMap: nor, normalScale: new THREE.Vector2(0.2, 0.2), roughnessMap: rough, roughness: 0.86, clearcoat: 0.05, clearcoatRoughness: 0.6 });
  const sideMat = new THREE.MeshStandardMaterial({ map: side, normalMap: nor, normalScale: new THREE.Vector2(0.25, 0.25), roughness: 0.7 });
  const group = new THREE.Group();
  // eased edges: a real board's corners are rounded off, and they catch the light
  const slab = new THREE.Mesh(new RoundedBoxGeometry(span, thick, span, 3, 0.16), [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  slab.position.y = -thick / 2;
  slab.castShadow = slab.receiveShadow = true;
  group.add(slab);
  group.userData.top = topMat;
  if (legs) {
    // the lathe takes its profile from the bottom up
    const prof = [[0, -legs], [0.5, -legs], [0.68, -legs + 0.18], [0.92, -legs * 0.58], [0.98, -legs * 0.45], [0.62, -legs * 0.16], [0.78, -0.06], [0.72, 0], [0, 0]];
    const legGeo = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 40);
    const d = span / 2 - 2.4;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = new THREE.Mesh(legGeo, sideMat);
      leg.position.set(sx * d, -thick, sz * d);
      leg.castShadow = leg.receiveShadow = true;
      group.add(leg);
    }
  }
  return group;
}

// ---------- stones: satin rather than polished; the white ones carry a shell's growth lines ----------

export const STONE = { r: 0.47, top: 0.2, bottom: 0.07 };
export const STONE_H = STONE.top + STONE.bottom;

/** Domed on top, nearly flat beneath (its base at y = 0). */
export function stoneGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 48; i++) {
    const phi = Math.PI * i / 48, s = Math.sin(phi), c = Math.cos(phi);
    pts.push(new THREE.Vector2(STONE.r * Math.pow(s, 0.92), (c >= 0 ? STONE.top : STONE.bottom) * c));
  }
  // the lathe wants its profile from the bottom up, or every normal points inward
  const g = new THREE.LatheGeometry(pts.reverse(), 72);
  g.translate(0, STONE.bottom, 0);
  // seen from above, so the texture is projected from above: the growth lines stay straight
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * STONE.r) + 0.5, pos.getZ(i) / (2 * STONE.r) + 0.5);
  uv.needsUpdate = true;
  return g;
}

function stoneSurface(kind: 'b' | 'w', seed: number): THREE.CanvasTexture {
  const C = 256, cv = document.createElement('canvas');
  cv.width = cv.height = C;
  const g = cv.getContext('2d')!, rnd = seeded(seed);
  g.fillStyle = css(kind === 'w' ? '--color-stone-3d-w' : '--color-stone-3d-b');
  g.fillRect(0, 0, C, C);
  if (kind === 'w') {
    g.strokeStyle = css('--color-stone-line');
    for (let k = 0; k < 30; k++) {
      const y = rnd() * C, bend = (rnd() - 0.5) * 16;
      g.globalAlpha = 0.05 + rnd() * 0.12;
      g.lineWidth = 0.6 + rnd() * 2.4;
      g.beginPath(); g.moveTo(-8, y); g.bezierCurveTo(C * 0.3, y + bend, C * 0.7, y + bend, C + 8, y + bend * 0.4); g.stroke();
    }
  }
  // a faint mottle, so the colour is never perfectly even
  for (let k = 0; k < 2200; k++) {
    g.globalAlpha = 0.035;
    g.fillStyle = rnd() < 0.5 ? '#fff' : '#000';
    const r = 1 + rnd() * 3;
    g.fillRect(rnd() * C, rnd() * C, r, r);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** The surface is never uniformly smooth: a soft noise for the roughness, so highlights break up. */
function roughnessNoise(): THREE.CanvasTexture {
  const C = 256, cv = document.createElement('canvas');
  cv.width = cv.height = C;
  const g = cv.getContext('2d')!, img = g.createImageData(C, C), rnd = seeded(11);
  for (let i = 0; i < C * C; i++) { const v = 112 + rnd() * 40; img.data.set([v, v, v, 255], i * 4); }
  g.putImageData(img, 0, 0);
  g.filter = 'blur(2px)';
  g.drawImage(cv, 0, 0);
  return new THREE.CanvasTexture(cv);
}

export function stoneMaterials(): { b: THREE.MeshPhysicalMaterial; w: THREE.MeshPhysicalMaterial } {
  const noise = roughnessNoise(), w = tone('--color-stone-3d-w');
  return {
    b: new THREE.MeshPhysicalMaterial({ map: stoneSurface('b', 31), roughnessMap: noise, roughness: 1.2, clearcoat: 0.32, clearcoatRoughness: 0.34 }),
    w: new THREE.MeshPhysicalMaterial({ map: stoneSurface('w', 71), roughnessMap: noise, roughness: 1.1, clearcoat: 0.2, clearcoatRoughness: 0.4, sheen: 0.15, sheenRoughness: 0.5, sheenColor: w }),
  };
}

/** A soft dark disc: the occlusion under a stone, a bowl or the board, which a shadow map is too coarse to draw. */
export function blobTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!, grd = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  grd.addColorStop(0, css('--color-shadow'));
  grd.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(cv);
}

/** A flat disc with a letter or a figure, for the marks laid on the board. */
export function labelTexture(fill: string, ink: string, text: string, mono: boolean): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d')!;
  if (fill) { g.fillStyle = fill; g.beginPath(); g.arc(128, 128, 120, 0, 7); g.fill(); }
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = mono ? `500 ${text.length > 3 ? 72 : text.length > 2 ? 84 : 100}px "DM Mono", monospace` : `600 ${text.length > 2 ? 96 : 128}px "Hanken Grotesk", sans-serif`;
  g.fillText(text, 128, 136);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- the set's natural things: lacquered rosewood bowls, a celadon cup, maple leaves ----------

/** Lacquered rosewood bowls, lid on; returns a maker that places one. */
export async function bowlMaker(): Promise<(x: number, y: number, z: number, turn: number) => THREE.Mesh> {
  const [map, nor, rough] = await Promise.all([texture(ROSEWOOD.diff, { srgb: true }), texture(ROSEWOOD.nor), texture(ROSEWOOD.rough)]);
  const mat = new THREE.MeshPhysicalMaterial({ map, normalMap: nor, normalScale: new THREE.Vector2(0.4, 0.4), roughnessMap: rough, roughness: 0.9, clearcoat: 0.5, clearcoatRoughness: 0.28 });
  const prof = [[0, 0], [1.6, 0], [2.15, 0.12], [2.55, 0.62], [2.7, 1.3], [2.6, 1.95], [2.3, 2.4], [2.24, 2.46], [2.36, 2.52], [2.28, 2.92], [1.72, 3.26], [0.9, 3.42], [0, 3.46]];
  const geo = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 72);
  return (x, y, z, turn) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = turn;
    m.castShadow = m.receiveShadow = true;
    return m;
  };
}
export const BOWL_TOP = 3.46;

/** A celadon cup of tea; the lathe takes the profile up the outside, over the rim and down the inside. */
export function teacup(): THREE.Group {
  const prof = [[0, 0], [0.62, 0], [0.66, 0.04], [0.64, 0.16], [0.58, 0.2], [0.7, 0.3], [0.98, 0.62], [1.18, 1.02], [1.3, 1.4], [1.34, 1.5], [1.28, 1.53], [1.2, 1.44], [1.08, 1.06], [0.88, 0.68], [0.6, 0.42], [0.3, 0.32], [0, 0.3]];
  const g = new THREE.Group();
  const cup = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 64),
    new THREE.MeshPhysicalMaterial({ color: tone('--color-celadon'), roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.06 }));
  const tea = new THREE.Mesh(new THREE.CircleGeometry(1.06, 48).rotateX(-Math.PI / 2),
    new THREE.MeshPhysicalMaterial({ color: tone('--color-tea'), roughness: 0.04, clearcoat: 1 }));
  tea.position.y = 1.06;
  cup.castShadow = cup.receiveShadow = tea.receiveShadow = true;
  g.add(cup, tea);
  return g;
}

/** A leaf is not flat: cupped across, bent a little along its length. */
export function curledLeaf(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, 12, 12), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, 0.24 * x * x + 0.1 * y * y - 0.04 * y); }
  g.computeVertexNormals();
  return g;
}

let leafKit: Promise<THREE.CanvasTexture[]> | null = null;
/** The two photographed leaves, and the same leaves turned a little more orange or yellow. */
export function leafTextures(): Promise<THREE.CanvasTexture[]> {
  leafKit ??= Promise.allSettled(LEAVES.map(image)).then(got => {
    const srcs = got.map(r => (r.status === 'fulfilled' ? r.value : null));
    const looks: [number, string][] = [[0, 'none'], [0, 'hue-rotate(22deg) saturate(1.1)'], [0, 'hue-rotate(42deg) saturate(1.2) brightness(1.08)'], [1, 'none'], [1, 'hue-rotate(20deg)'], [1, 'hue-rotate(-6deg) brightness(0.94)']];
    return looks.filter(([i]) => srcs[i]).map(([i, f]) => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 512;
      const g = cv.getContext('2d')!;
      g.filter = f;
      g.drawImage(srcs[i]!, 0, 0, 512, 512);
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    });
  });
  return leafKit;
}

/** A leaf mesh that casts a leaf-shaped shadow. */
export function leafMesh(geo: THREE.BufferGeometry, map: THREE.Texture, transparent = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, transparent, side: THREE.DoubleSide, roughness: 0.6 }));
  m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5 });
  return m;
}

/** The maple leaves as the shadow they throw: a silhouette of each, in the gobo's shade. */
export async function leafSilhouettes(shade: string): Promise<HTMLCanvasElement[]> {
  const got = await Promise.allSettled(LEAVES.map(image));
  return got.flatMap(r => {
    if (r.status !== 'fulfilled') return [];
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const x = c.getContext('2d')!;
    x.drawImage(r.value, 0, 0, 256, 256);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = shade;
    x.fillRect(0, 0, 256, 256);
    return [c];
  });
}
