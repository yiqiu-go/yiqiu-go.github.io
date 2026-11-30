// The review board: a floor board on a paper set, two bowls, a cup of tea and fallen maple leaves, lit by
// one lamp through a gobo of maple branches. Seen from straight above (or tilted, if asked): 3D is used for
// light, material and height (stones drop, shadows fall), the camera never moves on its own. Frames are drawn
// only while something changes.
import * as THREE from 'three';
import { BLACK } from '../core/board.ts';
import {
  BOWL_TOP, PAD, STONE_H, blobTexture, boardMesh, boardTop, bowlMaker, css, curledLeaf, environment, labelTexture,
  leafMesh, leafSilhouettes, leafTextures, seeded, stoneGeometry, stoneMaterials, teacup, tone,
} from './assets.ts';

export type Tone = 'danger' | 'warn' | 'focus';
const TONE: Record<Tone, string> = { danger: '--color-warn', warn: '--color-grade-mistake', focus: '--color-accent' };
export type View = 'top' | 'tilt';

type Ghost = { idx: number; color: number; num: number };
type Tween = { start: number; dur: number; fn: (k: number) => void };

const BT = 3.6, LEGS = 2.4, FLOOR = -(BT + LEGS);   // a floor board: its slab, its legs, the floor it stands on
const UP = new THREE.Vector3(0, 1, 0);
const LAMP = new THREE.Vector3(-16, 46, -11);

export class Board3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(16, 1, 1, 600);
  private canvas: HTMLCanvasElement;
  private n = 19;
  private span = 18 + 2 * PAD;
  private bottomInset = 0;            // px at the bottom of the canvas the timeline floats over
  private view: View = 'top';
  private coords = false;
  private lamp: THREE.SpotLight;
  private set: THREE.Mesh;
  private props = new THREE.Group();  // board, bowls, cup, leaves: rebuilt for another board size
  private boardTopMat: THREE.MeshPhysicalMaterial | null = null;
  private build = 0;
  private geo = stoneGeometry();
  private mats = stoneMaterials();
  private ghostMats = { b: this.mats.b.clone(), w: this.mats.w.clone() };
  private hoverMats = { b: this.mats.b.clone(), w: this.mats.w.clone() };
  private blob = blobTexture();
  private blacks!: THREE.InstancedMesh;
  private whites!: THREE.InstancedMesh;
  private blobs!: THREE.InstancedMesh;
  private ghostBlacks!: THREE.InstancedMesh;
  private ghostWhites!: THREE.InstancedMesh;
  private hover: THREE.Mesh;
  private dropper: THREE.Mesh;        // the stone being set down, while it falls
  private lastRing: THREE.Mesh;
  private markers = new THREE.Group();
  private cands = new THREE.Group();
  private marked = new Set<number>(); // points carrying an A/B mark
  private markerKey = '';
  private labels = new THREE.Group();
  private fx = new THREE.Group();
  private rings!: THREE.InstancedMesh;
  private terrBlack!: THREE.InstancedMesh;
  private terrWhite!: THREE.InstancedMesh;
  private dim: THREE.Mesh;
  private dimTex!: THREE.DataTexture;
  private dimTarget = 0;
  private cells: Int8Array = new Int8Array(361);
  private last = -1;
  private tweens: Tween[] = [];
  private raf = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // soft shadows, as under a window; a tone curve that keeps the wood and the paper their own colour
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.VSMShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.scene.background = tone('--color-set');
    void environment(this.renderer, this.scene, 0.72).then(() => this.render());

    // one lamp, far up and to the left so the board is lit evenly, a gobo of maple leaves in front of it;
    // its cone is set so the board's edge falls at rho 0.39 in the gobo's frame
    this.lamp = new THREE.SpotLight(tone('--color-sun'), 3500, 0, 0.462, 1, 2);
    this.lamp.position.copy(LAMP);
    this.lamp.target.position.set(0, FLOOR * 0.4, 0);
    this.lamp.castShadow = true;
    this.lamp.shadow.mapSize.set(2048, 2048);
    this.lamp.shadow.camera.near = 25;
    this.lamp.shadow.camera.far = 110;
    this.lamp.shadow.radius = 7;
    this.lamp.shadow.blurSamples = 16;
    this.lamp.shadow.bias = -0.0005;
    this.lamp.shadow.normalBias = 0.03;
    void mapleGobo().then(map => { this.lamp.map = map; this.render(); });

    this.set = new THREE.Mesh(cyclorama(160, 60, 26, 9, 60), new THREE.MeshStandardMaterial({ color: tone('--color-set'), roughness: 0.95, bumpMap: paperTooth(), bumpScale: 0.6 }));
    this.set.receiveShadow = true;

    for (const m of [this.ghostMats.b, this.ghostMats.w]) { m.transparent = true; m.opacity = 0.7; m.depthWrite = false; }
    for (const m of [this.hoverMats.b, this.hoverMats.w]) { m.transparent = true; m.opacity = 0.5; m.depthWrite = false; }
    this.hover = new THREE.Mesh(this.geo, this.hoverMats.b);
    this.hover.visible = false;
    this.dropper = new THREE.Mesh(this.geo, this.mats.b);
    this.dropper.castShadow = true;
    this.dropper.visible = false;
    this.lastRing = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.18, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ toneMapped: false }));
    this.lastRing.visible = false;

    const dimMat = new THREE.MeshBasicMaterial({ color: tone('--color-shadow'), transparent: true, opacity: 0, depthWrite: false });
    this.dim = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), dimMat);
    this.dim.position.y = STONE_H + 0.3;
    this.dim.renderOrder = 10;

    this.scene.add(this.lamp, this.lamp.target, this.set, this.props, this.hover, this.dropper, this.lastRing,
      this.markers, this.cands, this.labels, this.fx, this.dim);
    this.setSize(19);
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
  }

  // ---------- geometry ----------

  /** World position of grid point index i. */
  private world(i: number, y = 0): THREE.Vector3 {
    const h = (this.n - 1) / 2;
    return new THREE.Vector3((i % this.n) - h, y, Math.floor(i / this.n) - h);
  }

  /** A stone at point i, turned by a fixed per-point angle so the shell's lines vary. */
  private stoneMatrix(i: number, y = 0): THREE.Matrix4 {
    const q = new THREE.Quaternion().setFromAxisAngle(UP, ((i * 2654435761) % 6283) / 1000);
    return new THREE.Matrix4().compose(this.world(i, y), q, new THREE.Vector3(1, 1, 1));
  }

  /** Grid point under a screen position, or null off the grid. */
  pointAt(clientX: number, clientY: number): number | null {
    const r = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.ray.intersectPlane(new THREE.Plane(UP, 0), new THREE.Vector3());
    if (!hit) return null;
    const h = (this.n - 1) / 2;
    const x = Math.round(hit.x + h), y = Math.round(hit.z + h);
    return x >= 0 && y >= 0 && x < this.n && y < this.n ? y * this.n + x : null;
  }

  /** A translucent stone where the next move would go (null hides it). */
  setHover(i: number | null, color: number): void {
    const show = i !== null && !this.cells[i];
    if (show) {
      this.hover.material = color === BLACK ? this.hoverMats.b : this.hoverMats.w;
      this.hover.position.copy(this.world(i));
    }
    if (show || this.hover.visible) { this.hover.visible = show; this.render(); }
  }

  /** Room the timeline takes at the bottom of the canvas, in CSS px: the board is centred above it. */
  setInsets(bottom: number): void {
    if (Math.abs(bottom - this.bottomInset) < 1) return;
    this.bottomInset = bottom;
    this.resize();
  }

  setView(v: View): void {
    this.view = v;
    this.resize();
  }

  async setCoordinates(on: boolean): Promise<void> {
    this.coords = on;
    const mat = this.boardTopMat;
    if (!mat) return;
    const map = await boardTop(this.n, on);
    mat.map?.dispose();
    mat.map = map;
    mat.needsUpdate = true;
    this.render();
  }

  setSize(n: number): void {
    this.setMarkers(null, null);
    this.n = n;
    this.span = n - 1 + 2 * PAD;
    this.cells = new Int8Array(n * n);
    for (const m of [this.blacks, this.whites, this.blobs, this.ghostBlacks, this.ghostWhites, this.rings, this.terrBlack, this.terrWhite]) {
      if (m) { this.scene.remove(m); m.dispose(); }
    }
    const inst = (mat: THREE.Material, shadow: boolean) => {
      const m = new THREE.InstancedMesh(this.geo, mat, n * n);
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      m.count = 0;
      this.scene.add(m);
      return m;
    };
    this.blacks = inst(this.mats.b, true);
    this.whites = inst(this.mats.w, true);
    this.ghostBlacks = inst(this.ghostMats.b, false);
    this.ghostWhites = inst(this.ghostMats.w, false);
    this.blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.25, 1.25).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.blob, transparent: true, depthWrite: false, opacity: 0.55 }), n * n);
    this.blobs.count = 0;
    this.scene.add(this.blobs);

    const ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false });
    this.rings = new THREE.InstancedMesh(new THREE.RingGeometry(0.47, 0.6, 48).rotateX(-Math.PI / 2), ringMat, n * n);
    this.rings.count = 0;
    this.rings.renderOrder = 5;
    this.scene.add(this.rings);

    const sq = new THREE.PlaneGeometry(0.42, 0.42).rotateX(-Math.PI / 2);
    this.terrBlack = new THREE.InstancedMesh(sq, new THREE.MeshBasicMaterial({ color: tone('--color-stone-b2'), transparent: true, opacity: 0.8, toneMapped: false }), n * n);
    this.terrWhite = new THREE.InstancedMesh(sq, new THREE.MeshBasicMaterial({ color: tone('--color-stone-w1'), transparent: true, opacity: 0.85, toneMapped: false }), n * n);
    for (const t of [this.terrBlack, this.terrWhite]) { t.count = 0; t.renderOrder = 6; this.scene.add(t); }

    // the spotlight mask: one texel per grid point, linearly filtered for soft edges
    this.dimTex = new THREE.DataTexture(new Uint8Array(n * n * 4).fill(255), n, n, THREE.RGBAFormat);
    this.dimTex.magFilter = THREE.LinearFilter;
    this.dimTex.minFilter = THREE.LinearFilter;
    this.dimTex.flipY = false;
    const dm = this.dim.material as THREE.MeshBasicMaterial;
    dm.alphaMap = this.dimTex;
    dm.needsUpdate = true;
    this.dim.scale.set(this.span, 1, this.span);
    this.dimTex.repeat.set(this.span / n, this.span / n);
    this.dimTex.offset.set(-(this.span - n) / (2 * n), -(this.span - n) / (2 * n));

    void this.dress(n);
    this.resize();
  }

  /** The board and the things around it, for an n-line board. */
  private async dress(n: number): Promise<void> {
    const id = ++this.build;
    const span = this.span, s = span / (18 + 2 * PAD);
    const [board, bowl, texes] = await Promise.all([
      boardMesh(n, this.coords, { thick: BT, legs: LEGS }).catch(() => null),
      bowlMaker().catch(() => null),
      leafTextures(),
    ]);
    if (id !== this.build) return;
    this.props.clear();
    this.boardTopMat = null;
    const flat = (w: number, x: number, z: number, opacity: number) => {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(w, w).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.blob, transparent: true, depthWrite: false, opacity }));
      b.position.set(x, FLOOR + 0.01, z);
      this.props.add(b);
    };
    if (board) {
      this.props.add(board);
      this.boardTopMat = board.userData.top as THREE.MeshPhysicalMaterial;
      flat(span * 1.35, 0.6, 0.5, 0.55);   // the board's own occlusion on the floor
    }
    // each player's bowl at their right hand: black near us on the right, white across on the left
    const bowls: [number, number, number][] = [[span / 2 + 2.9, 6.2 * s, 0.4], [-span / 2 - 2.9, -6.2 * s, 2.1]];
    if (bowl) for (const [x, z, turn] of bowls) { this.props.add(bowl(x, FLOOR, z, turn)); flat(7.2, x + 0.3, z + 0.3, 0.5); }
    // the things a player keeps beside the board: a cup of tea, and the leaves that fell while they thought
    const cup = teacup();
    cup.position.set(span / 2 + 1.9, FLOOR, -5.2 * s);
    this.props.add(cup);
    flat(3.6, cup.position.x + 0.3, cup.position.z + 0.3, 0.5);
    const geo = curledLeaf();
    // [x, z, size, turn, look, resting height]; the last one rests on the white bowl's lid
    const leaves: [number, number, number, number, number, number][] = [
      [-span / 2 - 1.75, 1.4 * s, 3.2, 0.6, 3, 0], [-span / 2 - 2.55, 4.7 * s, 2.8, 2.4, 1, 0], [-span / 2 - 1.05, 8.0 * s, 3.0, 4.1, 0, 0],
      [span / 2 + 1.55, -1.6 * s, 2.9, 5.2, 4, 0], [span / 2 + 2.45, 1.5 * s, 2.6, 1.3, 2, 0],
      [-4.2 * s, -span / 2 - 1.95, 3.3, 3.3, 5, 0], [3.6 * s, -span / 2 - 2.65, 2.8, 0.2, 1, 0], [8.8 * s, -span / 2 - 1.35, 3.1, 2.0, 3, 0],
      [-span / 2 - 2.55, -6.5 * s, 2.4, 1.0, 0, BOWL_TOP],
    ];
    if (texes.length) {
      for (const [x, z, size, turn, k, y] of leaves) {
        const m = leafMesh(geo, texes[k % texes.length]);
        m.scale.setScalar(size);
        m.rotation.set(-Math.PI / 2, 0, turn);
        m.position.set(x, FLOOR + y + 0.04, z);
        m.castShadow = m.receiveShadow = true;
        this.props.add(m);
      }
    }
    this.render();
  }

  private resize(): void {
    const el = this.canvas.parentElement!;
    const W = el.clientWidth, H = el.clientHeight;
    if (!W || !H) return;
    this.renderer.setSize(W, H, false);
    const c = this.camera;
    const room = H - this.bottomInset - 48;
    const boardPx = Math.max(160, Math.floor(this.view === 'top' ? Math.min(W - 112, room - 32) : Math.min(W - 48, room)));
    c.aspect = W / H;
    c.fov = this.view === 'top' ? 16 : 22;
    const d = this.span * H / (2 * Math.tan(c.fov * Math.PI / 360) * boardPx) * (this.view === 'top' ? 1 : 1.12);
    if (this.view === 'top') { c.up.set(0, 0, -1); c.position.set(0, d, 0); }
    else { const a = 30 * Math.PI / 180; c.up.set(0, 1, 0); c.position.set(0, d * Math.cos(a), d * Math.sin(a)); }
    c.lookAt(0, 0, 0);
    const centre = 24 + room / 2;
    c.setViewOffset(W, H, 0, H / 2 - centre, W, H);
    c.updateProjectionMatrix();
    this.render();
  }

  // ---------- content ----------

  /** Real stones. `last` = index of the last move (or -1); `drop` sets it down with a fall and a ripple. */
  setPosition(cells: Int8Array, last: number, drop = false): void {
    this.cells = cells;
    this.last = last;
    const lastColor = last >= 0 ? cells[last] : 0;
    const falling = drop && lastColor !== 0;
    this.fillStones(this.blacks, this.whites, i => cells[i], falling ? new Set([last]) : undefined, true);
    this.lastRing.visible = lastColor !== 0 && !falling;
    if (lastColor) {
      this.lastRing.position.copy(this.world(last, STONE_H + 0.004));
      (this.lastRing.material as THREE.MeshBasicMaterial).color = tone(lastColor === BLACK ? '--color-mark-ink' : '--color-ink');
    }
    this.dropper.visible = false;
    if (falling) this.setDown(last, lastColor);
    this.render();
  }

  /** The stone falls, lands and settles; its shadow gathers under it; a ring of ink spreads out. */
  private setDown(i: number, color: number): void {
    const d = this.dropper;
    d.material = color === BLACK ? this.mats.b : this.mats.w;
    d.position.copy(this.world(i, 3.2));
    d.quaternion.setFromAxisAngle(UP, ((i * 2654435761) % 6283) / 1000);
    d.visible = true;
    this.tween(600, k => {
      if (this.last !== i || this.cells[i] !== color) return;
      const t = Math.min(1, k / 0.72);
      d.position.y = t < 1 ? 3.2 * (1 - t * t) : 0.05 * Math.sin(Math.PI * (k - 0.72) / 0.28);
      if (k >= 1) {
        d.visible = false;
        this.fillStones(this.blacks, this.whites, j => this.cells[j], undefined, true);
        this.lastRing.visible = true;
      }
    });
    this.tween(1, () => this.ripple(i), 430);
  }

  private ripple(i: number): void {
    for (const delay of [0, 170]) {
      const r = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.52, 64).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: tone('--color-ripple'), transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      r.position.copy(this.world(i, 0.005));
      this.fx.add(r);
      this.tween(1000, k => {
        const sc = 1 + 2.4 * (1 - Math.pow(1 - k, 2.4));
        r.scale.set(sc, 1, sc);
        (r.material as THREE.MeshBasicMaterial).opacity = 0.5 * (1 - k);
        if (k >= 1) { this.fx.remove(r); r.geometry.dispose(); (r.material as THREE.Material).dispose(); }
      }, delay);
    }
  }

  private fillStones(b: THREE.InstancedMesh, w: THREE.InstancedMesh, at: (i: number) => number, skip?: Set<number>, real = false): void {
    let nb = 0, nw = 0, ns = 0;
    const m = new THREE.Matrix4(), off = new THREE.Vector3(0.06, 0.003, 0.05);
    for (let i = 0; i < this.n * this.n; i++) {
      const c = at(i);
      if (!c || skip?.has(i)) continue;
      const sm = this.stoneMatrix(i);
      if (c === BLACK) b.setMatrixAt(nb++, sm); else w.setMatrixAt(nw++, sm);
      if (real) this.blobs.setMatrixAt(ns++, m.makeTranslation(this.world(i).add(off)));
    }
    b.count = nb; w.count = nw;
    b.instanceMatrix.needsUpdate = true;
    w.instanceMatrix.needsUpdate = true;
    if (real) { this.blobs.count = ns; this.blobs.instanceMatrix.needsUpdate = true; }
  }

  /** A flat disc with a letter or a figure, laid on the board at point i. */
  private disc(i: number, fill: string, text: string, mono: boolean, y: number, ink = css('--color-mark-ink')): THREE.Mesh {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.86).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: labelTexture(fill, ink, text, mono), transparent: true, depthWrite: false, toneMapped: false }));
    d.position.copy(this.world(i, y));
    d.renderOrder = 7;
    return d;
  }

  private clearGroup(g: THREE.Group): void {
    for (const o of g.children) {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.MeshBasicMaterial | undefined;
      mat?.map?.dispose();
      mat?.dispose();
    }
    g.clear();
  }

  /** A fresh mark fades in and settles from a little larger, like a seal pressed down. */
  private press(o: THREE.Object3D, delay: number): void {
    const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial;
    mat.opacity = 0;
    this.tween(320, k => {
      const e = 1 - Math.pow(1 - k, 3);
      o.scale.setScalar(1.4 - 0.4 * e);
      mat.opacity = e;
    }, delay);
  }

  /** The AI's choice (A, vermilion) and the opponent's answer (B, indigo). */
  setMarkers(best: number | null, reply: number | null): void {
    const onStone = (point: number | null) => point !== null && !!this.cells[point];
    const key = `${best}:${onStone(best)}:${reply}:${onStone(reply)}`;
    // Live analysis redraws the card frequently. Keep unchanged marks on the board.
    if (key === this.markerKey) return;
    this.markerKey = key;
    this.clearGroup(this.markers);
    const add = (i: number, fill: string, label: string) => {
      const mark = this.disc(i, css(fill), label, false, onStone(i) ? STONE_H + 0.02 : 0.012);
      mark.renderOrder = 11; // Keep references legible above the commentary's dim overlay.
      this.markers.add(mark);
      this.press(mark, 0);
    };
    this.marked = new Set([best, reply].filter((i): i is number => i !== null && i >= 0));
    if (best !== null && best >= 0) add(best, '--color-best', best === reply ? 'A/B' : 'A');
    if (reply !== null && reply >= 0 && reply !== best) add(reply, '--color-reply', 'B');
    this.render();
  }

  /** The AI's choices for the next move: blue discs (darkest = first choice) with the win rate on each. */
  setCandidates(marks: { point: number; label: string }[]): void {
    this.clearGroup(this.cands);
    marks.forEach(({ point: i, label }, k) => {
      if (this.cells[i] || this.marked.has(i)) return;   // an A/B mark already sits there
      const d = this.disc(i, css(`--color-cand-${Math.min(k, 2) + 1}`), label, true, 0.014);
      this.cands.add(d);
    });
    this.render();
  }

  /** Thin coloured halos around stones (a group under discussion). */
  setRings(points: number[], t: Tone = 'danger'): void {
    const m = new THREE.Matrix4();
    points.forEach((i, k) => this.rings.setMatrixAt(k, m.makeTranslation(this.world(i, 0.015))));
    this.rings.count = points.length;
    (this.rings.material as THREE.MeshBasicMaterial).color = tone(TONE[t]);
    this.rings.instanceMatrix.needsUpdate = true;
    this.render();
  }

  /** Darken everything except `points` (and their surroundings). null = no focus. */
  setFocus(points: number[] | null, strength = 0.5): void {
    const n = this.n;
    const data = this.dimTex.image.data as Uint8Array;
    if (!points || !points.length) {
      this.dimTarget = 0;
    } else {
      const keep = new Float32Array(n * n);
      for (const p of points) {
        const px = p % n, py = Math.floor(p / n);
        for (let y = Math.max(0, py - 2); y <= Math.min(n - 1, py + 2); y++) {
          for (let x = Math.max(0, px - 2); x <= Math.min(n - 1, px + 2); x++) {
            const d = Math.max(Math.abs(x - px), Math.abs(y - py));
            keep[y * n + x] = Math.max(keep[y * n + x], d <= 1 ? 1 : 0.5);
          }
        }
      }
      // texture row 0 is the bottom of the board (v = 0 after the plane is laid flat)
      for (let i = 0; i < n * n; i++) {
        const a = Math.round((1 - keep[i]) * 255);
        const t = ((n - 1 - Math.floor(i / n)) * n + (i % n)) * 4;
        data[t] = data[t + 1] = data[t + 2] = a;
        data[t + 3] = 255;
      }
      this.dimTex.needsUpdate = true;
      this.dimTarget = strength;
    }
    this.kick();
  }

  /** Territory estimate (black-perspective ownership, -1..1). null hides it. */
  setTerritory(own: number[] | null): void {
    const m = new THREE.Matrix4();
    let nb = 0, nw = 0;
    if (own) {
      for (let i = 0; i < this.n * this.n; i++) {
        const v = own[i];
        if (Math.abs(v) < 0.2) continue;
        const stone = this.cells[i];
        if (stone && ((stone === BLACK) === (v > 0))) continue;   // own stone on own ground: nothing to show
        const s = Math.min(1, Math.sqrt(Math.abs(v)));
        m.makeScale(s, 1, s).setPosition(this.world(i, stone ? STONE_H + 0.02 : 0.01));
        if (v > 0) this.terrBlack.setMatrixAt(nb++, m); else this.terrWhite.setMatrixAt(nw++, m);
      }
    }
    this.terrBlack.count = nb; this.terrWhite.count = nw;
    this.terrBlack.instanceMatrix.needsUpdate = true;
    this.terrWhite.instanceMatrix.needsUpdate = true;
    this.render();
  }

  /**
   * Show a variation: `cells` is the position after the variation's latest move,
   * `ghosts` the variation stones still on the board (drawn translucent and numbered).
   */
  showVariation(cells: Int8Array, ghosts: Ghost[], animateLast: boolean): void {
    const ghostSet = new Set(ghosts.map(g => g.idx));
    this.fillStones(this.blacks, this.whites, i => cells[i], ghostSet, true);
    // ghosts go in move order, so the newest one is the last instance of its colour
    let nb = 0, nw = 0;
    for (const g of ghosts) {
      const m = this.stoneMatrix(g.idx);
      if (g.color === BLACK) this.ghostBlacks.setMatrixAt(nb++, m); else this.ghostWhites.setMatrixAt(nw++, m);
    }
    this.ghostBlacks.count = nb; this.ghostWhites.count = nw;
    this.ghostBlacks.instanceMatrix.needsUpdate = true;
    this.ghostWhites.instanceMatrix.needsUpdate = true;
    this.lastRing.visible = false;
    this.dropper.visible = false;
    this.clearGroup(this.labels);
    for (const g of ghosts) {
      this.labels.add(this.disc(g.idx, '', String(g.num), false, STONE_H + 0.012, css(g.color === BLACK ? '--color-mark-ink' : '--color-ink')));
    }
    if (animateLast && ghosts.length) {
      const g = ghosts[ghosts.length - 1];
      const mesh = g.color === BLACK ? this.ghostBlacks : this.ghostWhites;
      const idx = mesh.count - 1;
      this.tween(260, k => {
        const ease = 1 - Math.pow(1 - k, 3);
        mesh.setMatrixAt(idx, this.stoneMatrix(g.idx, (1 - ease) * 2.2));
        mesh.instanceMatrix.needsUpdate = true;
      });
    }
    this.render();
  }

  clearVariation(): void {
    this.ghostBlacks.count = 0;
    this.ghostWhites.count = 0;
    this.clearGroup(this.labels);
    this.render();
  }

  // ---------- frame loop (only runs while something moves) ----------

  private tween(dur: number, fn: (k: number) => void, delay = 0): void {
    this.tweens.push({ start: performance.now() + delay, dur, fn });
    this.kick();
  }

  private kick(): void {
    if (!this.raf) this.raf = requestAnimationFrame(t => this.frame(t));
  }

  private frame(now: number): void {
    this.raf = 0;
    let busy = false;
    const dm = this.dim.material as THREE.MeshBasicMaterial;
    const d = this.dimTarget - dm.opacity;
    if (Math.abs(d) > 0.005) { dm.opacity += d * 0.18; busy = true; } else dm.opacity = this.dimTarget;
    // tweens started from inside a tween (the ripple) land in the fresh list and are kept
    const current = this.tweens;
    this.tweens = [];
    const keep = current.filter(tw => {
      const k = Math.min(1, Math.max(0, (now - tw.start) / tw.dur));
      if (now >= tw.start) tw.fn(k);
      return k < 1;
    });
    this.tweens = keep.concat(this.tweens);
    if (this.tweens.length) busy = true;
    this.renderer.render(this.scene, this.camera);
    if (busy) this.kick();
  }

  render(): void {
    this.kick();
  }
}

// ---------- the set: seamless paper, and the gobo the lamp shines through ----------

/** A seamless set: the floor runs back and curves up into the wall, so there is never a corner. */
function cyclorama(width: number, front: number, back: number, radius: number, height: number): THREE.BufferGeometry {
  const prof: [number, number][] = [[front, 0], [-back + radius, 0]];
  for (let i = 1; i <= 16; i++) { const a = i / 16 * Math.PI / 2; prof.push([-back + radius - radius * Math.sin(a), radius * (1 - Math.cos(a))]); }
  prof.push([-back, height]);
  let acc = 0;
  const along = [0];
  for (let i = 1; i < prof.length; i++) { acc += Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]); along.push(acc); }
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  prof.forEach(([z, y], i) => [-width / 2, width / 2].forEach((x, k) => { pos.push(x, FLOOR + y, z); uv.push(k * width / 40, along[i] / 40); }));
  for (let i = 0; i < prof.length - 1; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The tooth of the paper, as a faint bump. */
function paperTooth(): THREE.CanvasTexture {
  const C = 512, cv = document.createElement('canvas');
  cv.width = cv.height = C;
  const g = cv.getContext('2d')!, img = g.createImageData(C, C), rnd = seeded(5);
  for (let i = 0; i < C * C; i++) { const v = 118 + rnd() * 20; img.data.set([v, v, v, 255], i * 4); }
  g.putImageData(img, 0, 0);
  g.filter = 'blur(1.2px)';
  g.drawImage(cv, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** The gobo, drawn in the lamp's own frame: rho = 1 at the cone's edge. From above the board covers
 *  rho < 0.39 and the floor in view reaches about 0.52; the wall behind catches the rest. Two maple
 *  branches reach in from the corners and loose leaves fill the band round the board; the middle stays
 *  open, so no shadow crosses the stones. */
async function mapleGobo(): Promise<THREE.CanvasTexture> {
  const C = 1024, rnd = seeded(3), shade = css('--color-gobo');
  const onCone = (rho: number, th: number): [number, number] => [C / 2 + Math.cos(th) * rho * C / 2, C / 2 + Math.sin(th) * rho * C / 2];
  const art = document.createElement('canvas');
  art.width = art.height = C;
  const a = art.getContext('2d')!;
  a.strokeStyle = shade;
  a.lineCap = 'round';
  const twigs: [number, number][] = [];
  for (const [th0, th1, w] of [[3.6, 3.95, 15], [0.55, 0.15, 12]]) {
    const [x0, y0] = onCone(1.15, th0), [x1, y1] = onCone(0.6, th1), [cx, cy] = onCone(0.95, (th0 + th1) / 2 + 0.25);
    a.lineWidth = w;
    a.beginPath(); a.moveTo(x0, y0); a.quadraticCurveTo(cx, cy, x1, y1); a.stroke();
    for (let k = 0; k < 7; k++) {
      const t = 0.35 + k * 0.09, u = 1 - t;
      const px = u * u * x0 + 2 * u * t * cx + t * t * x1, py = u * u * y0 + 2 * u * t * cy + t * t * y1;
      const ang = Math.atan2(y1 - y0, x1 - x0) + (k % 2 ? 0.9 : -0.9) + (rnd() - 0.5) * 0.4, len = C * (0.05 + rnd() * 0.05);
      const ex = px + Math.cos(ang) * len, ey = py + Math.sin(ang) * len;
      a.lineWidth = w * 0.4;
      a.beginPath(); a.moveTo(px, py); a.lineTo(ex, ey); a.stroke();
      twigs.push([ex, ey]);
    }
  }
  const sil = await leafSilhouettes(shade);
  // a leaf's shadow must end before the board's edge (rho 0.39, plus the blur)
  const leaf = (x: number, y: number, size: number, alpha: number) => {
    if (!sil.length || Math.hypot(x - C / 2, y - C / 2) / (C / 2) - size / C < 0.44) return;
    a.save();
    a.translate(x, y);
    a.rotate(rnd() * Math.PI * 2);
    a.globalAlpha = alpha;
    a.drawImage(sil[Math.floor(rnd() * sil.length)], -size / 2, -size / 2, size, size);
    a.restore();
  };
  for (const [x, y] of twigs) for (let k = 0; k < 3; k++) leaf(x + (rnd() - 0.5) * C * 0.06, y + (rnd() - 0.5) * C * 0.06, C * (0.08 + rnd() * 0.05), 0.85);
  for (let i = 0; i < 90; i++) {
    const size = C * (0.06 + rnd() * 0.07), rho = 0.44 + size / C + Math.pow(rnd(), 1.5) * 0.5, th = rnd() * Math.PI * 2;
    const [x, y] = onCone(rho, th);
    leaf(x, y, size, rho < 0.6 ? 0.66 : 0.84);
  }
  const cv = document.createElement('canvas');
  cv.width = cv.height = C;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, C, C);
  g.filter = 'blur(6px)';
  g.drawImage(art, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
