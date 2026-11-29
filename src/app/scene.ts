// The welcome scene: a board replaying the opening of a famous game while maple leaves fall, turn in the
// air and settle on it, over ink hills. It runs only while the welcome page is showing, and holds still under
// reduced motion or when the menu's 动效 setting is off (the way to stop a loop that runs past five seconds).
import * as THREE from 'three';
import { boardMesh, blobTexture, curledLeaf, environment, leafMesh, leafTextures, stoneGeometry, stoneMaterials, tone } from './assets.ts';

// The first 60 moves of an amateur dan game (spiritburd vs kurachan, one of the bundled examples):
// [x, y, 1 = black | 2 = white].
const MOVES: [number, number, number][] = [[3,15,1],[15,5,2],[4,2,1],[14,16,2],[16,14,1],[16,16,2],[16,11,1],[16,9,2],[14,11,1],[2,3,2],[2,5,1],[4,3,2],[5,3,1],[4,4,2],[2,2,1],[1,2,2],[3,2,1],[2,4,2],[1,1,1],[2,7,2],[16,4,1],[15,4,2],[16,5,1],[16,6,2],[17,6,1],[16,3,2],[16,7,1],[15,6,2],[17,3,1],[17,2,2],[16,2,1],[15,3,2],[17,4,1],[16,1,2],[14,2,1],[15,2,2],[10,2,1],[14,1,2],[9,15,1],[8,2,2],[10,4,1],[8,4,2],[10,6,1],[8,6,2],[10,8,1],[8,8,2],[2,11,1],[3,16,2],[2,16,1],[4,16,2],[2,17,1],[4,15,2],[3,14,1],[7,16,2],[9,17,1],[7,14,2],[9,13,1],[4,12,2],[3,12,1],[4,11,2]];
const HALF = 9, BW = 18 + 2 * 0.95;

type Leaf = {
  m: THREE.Mesh; mat: THREE.MeshStandardMaterial; i: number; mode: 'fall' | 'land' | 'rest' | 'fade';
  t: number; v: number; a: number; f: number; ph: number; spin: number;
  axis: THREE.Vector3; q0: THREE.Quaternion; q1: THREE.Quaternion; y0: number; rest: number;
};

export class WelcomeScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.5, 220);
  private sun = new THREE.DirectionalLight(0xffffff, 1.8);
  private canvas: HTMLCanvasElement;
  private hills: SVGSVGElement;
  private built: Promise<void> | null = null;
  private started = false;
  private running = false;
  private reduced = false;
  private visible = false;
  private last = 0;
  private time = 0;
  private target = new THREE.Vector3(10, -3, 3);
  private base = new THREE.Vector3(-8, 36, 42);
  private ptr = { x: 0, y: 0, sx: 0, sy: 0 };
  private placed: THREE.Mesh[] = [];
  private leaves: Leaf[] = [];
  private drops: { s: THREE.Mesh; sh: THREE.Mesh; t: number; landed: boolean }[] = [];
  private rings: { m: THREE.Mesh; t: number }[] = [];
  private mi = 0;
  private wait = 0;
  private fading = 0;
  private geo = stoneGeometry();
  private mats = stoneMaterials();
  private blob = blobTexture();
  private ringGeo = new THREE.RingGeometry(0.46, 0.53, 64);

  constructor(canvas: HTMLCanvasElement, hills: SVGSVGElement, pointerArea: HTMLElement) {
    this.canvas = canvas;
    this.hills = hills;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    drawHills(hills);
    pointerArea.addEventListener('pointermove', e => {
      const r = canvas.getBoundingClientRect();
      this.ptr.x = (e.clientX - r.left) / r.width - 0.5;
      this.ptr.y = (e.clientY - r.top) / r.height - 0.5;
    });
    new ResizeObserver(() => { this.resize(); if (this.started && !this.running) this.renderer.render(this.scene, this.camera); }).observe(canvas);
  }

  private async build(): Promise<void> {
    await environment(this.renderer, this.scene, 0.7);
    const s = this.sun;
    s.color = tone('--color-sun');
    s.position.set(-14, 26, 12);
    s.castShadow = true;
    s.shadow.mapSize.set(2048, 2048);
    Object.assign(s.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 90 });
    s.shadow.bias = -0.0004;
    s.shadow.normalBias = 0.02;
    this.scene.add(s);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.16 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.5 - 0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);
    const [board, texes] = await Promise.all([boardMesh(19, false).catch(() => null), leafTextures()]);
    if (board) this.scene.add(board);
    const geo = curledLeaf();
    for (let i = 0; i < 13 && texes.length; i++) {
      const m = leafMesh(geo, texes[i % texes.length], true);
      this.scene.add(m);
      this.leaves.push({ m, mat: m.material as THREE.MeshStandardMaterial, i, mode: 'fall', t: 0, v: 1, a: 1, f: 1, ph: 0, spin: 1,
        axis: new THREE.Vector3(), q0: new THREE.Quaternion(), q1: new THREE.Quaternion(), y0: 0, rest: 0 });
    }
  }

  private spawn(l: Leaf, anywhere = false): void {
    const R = (a: number, b: number) => a + Math.random() * (b - a);
    l.m.scale.setScalar(R(1.9, 2.7));
    l.m.position.set(R(-15, 15), anywhere ? R(1, 12) : R(9, 14), R(-14, 6));   // over the board's side of the scene, clear of the words
    l.v = R(1.0, 1.7); l.a = R(0.6, 1.5); l.f = R(0.5, 1.1); l.ph = R(0, 6.28);
    l.axis.set(R(-1, 1), R(-0.4, 0.4), R(-1, 1)).normalize();
    l.spin = R(0.7, 1.9);
    l.m.quaternion.setFromAxisAngle(l.axis, R(0, 6.28));
    l.mat.opacity = 1;
    l.mode = 'fall';
  }

  private stepLeaves(dt: number): void {
    for (const l of this.leaves) {
      const p = l.m.position;
      if (l.mode === 'fall') {
        p.y -= l.v * dt;
        p.x += Math.sin(this.time * l.f + l.ph) * l.a * dt;
        p.z += Math.cos(this.time * l.f * 0.7 + l.ph) * l.a * 0.4 * dt;
        l.m.rotateOnAxis(l.axis, l.spin * dt);
        // only a leaf close above the board throws a shadow; high up, its shadow is too diffuse to see
        l.m.castShadow = p.y < 3.5 && Math.abs(p.x) < BW / 2 - 0.6 && Math.abs(p.z) < BW / 2 - 0.6;
        if (Math.abs(p.x) < BW / 2 - 0.8 && Math.abs(p.z) < BW / 2 - 0.8 && p.y < 0.9) {
          l.mode = 'land'; l.t = 0; l.q0.copy(l.m.quaternion); l.m.castShadow = false;
          l.q1.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, Math.random() * 6.28));
          l.y0 = p.y; l.rest = 0.03 + l.i * 0.004;
        }
        if (p.y < -14) this.spawn(l);
      } else if (l.mode === 'land') {
        l.t = Math.min(1, l.t + dt / 0.5);
        const k = 1 - Math.pow(1 - l.t, 3);
        l.m.quaternion.copy(l.q0).slerp(l.q1, k);
        p.y = l.y0 + (l.rest - l.y0) * k;
        if (l.t >= 1) { l.mode = 'rest'; l.t = 5 + Math.random() * 4; }
      } else if (l.mode === 'rest') {
        l.t -= dt;
        if (l.t <= 0) { l.mode = 'fade'; l.t = 1; }
      } else {
        l.t -= dt / 1.4;
        l.mat.opacity = Math.max(0, l.t);
        if (l.t <= 0) this.spawn(l);
      }
    }
  }

  private addStone(i: number, falling: boolean): void {
    const [x, y, c] = MOVES[i];
    const s = new THREE.Mesh(this.geo, c === 1 ? this.mats.b : this.mats.w);
    s.castShadow = s.receiveShadow = true;
    s.rotation.y = i * 2.39996;
    s.position.set(x - HALF, falling ? 3.4 : 0, y - HALF);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.25).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.blob, transparent: true, depthWrite: false, opacity: falling ? 0 : 0.5 }));
    sh.position.set(s.position.x + 0.05, 0.003, s.position.z + 0.05);
    this.scene.add(s, sh);
    this.placed.push(s, sh);
    if (falling) this.drops.push({ s, sh, t: 0, landed: false });
  }

  private stepStones(dt: number): void {
    for (const d of this.drops) {
      d.t += dt;
      const p = d.s.position, shm = d.sh.material as THREE.MeshBasicMaterial;
      if (d.t < 0.36) { p.y = 3.4 * (1 - Math.pow(d.t / 0.36, 2)); shm.opacity = 0.5 * Math.pow(d.t / 0.36, 2); }
      else {
        if (!d.landed) {
          d.landed = true;
          const m = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: tone('--color-ripple'), transparent: true, depthWrite: false, toneMapped: false }));
          m.rotation.x = -Math.PI / 2;
          m.position.set(p.x, 0.006, p.z);
          this.scene.add(m);
          this.rings.push({ m, t: 0 });
        }
        const u = (d.t - 0.36) / 0.16;
        p.y = u < 1 ? 0.06 * Math.sin(Math.PI * u) : 0;
        shm.opacity = 0.5;
      }
    }
    this.drops = this.drops.filter(d => d.t < 0.6);
    for (const r of this.rings) {
      r.t += dt / 0.9;
      r.m.scale.setScalar(1 + r.t * 2.2);
      (r.m.material as THREE.MeshBasicMaterial).opacity = 0.45 * (1 - r.t);
    }
    this.rings = this.rings.filter(r => { if (r.t < 1) return true; this.scene.remove(r.m); (r.m.material as THREE.Material).dispose(); return false; });
    if (this.fading > 0) {
      this.fading -= dt / 1.2;
      for (const m of this.placed) {
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.transparent = true;
        mat.opacity = Math.max(0, this.fading) * (m.geometry === this.geo ? 1 : 0.5);
      }
      if (this.fading <= 0) { this.reset(); this.wait = 0.8; }
      return;
    }
    this.wait -= dt;
    if (this.wait > 0) return;
    if (this.mi < MOVES.length) { this.addStone(this.mi++, true); this.wait = this.mi === MOVES.length ? 6 : this.mi < 10 ? 0.45 : 1.6; }
    else this.fading = 1;
  }

  private reset(): void {
    for (const m of this.placed) {
      this.scene.remove(m);
      if (m.geometry !== this.geo) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    }
    this.placed = [];
    this.drops = [];
    this.mi = 0;
    this.fading = 0;
    for (const mat of [this.mats.b, this.mats.w]) { mat.transparent = false; mat.opacity = 1; mat.needsUpdate = true; }
  }

  /** Reduced motion: the game laid out, three leaves resting on it. */
  private still(): void {
    for (let i = 0; i < MOVES.length; i++) this.addStone(i, false);
    this.leaves.forEach((l, i) => {
      if (i > 2) { l.m.visible = false; return; }
      l.m.visible = true;
      l.m.scale.setScalar(2.3);
      l.m.position.set([-5, 4, 1][i], 0.03 + i * 0.004, [3, -4, 6][i]);
      l.m.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, i * 2.1));
    });
  }

  private aim(): void {
    const c = this.camera;
    c.position.set(this.base.x + this.ptr.sx * 1.6, this.base.y - this.ptr.sy * 0.9, this.base.z);
    c.lookAt(this.target);
    for (const h of this.hills.querySelectorAll<SVGGElement>('.hill')) {
      const depth = Number(h.dataset.depth);
      h.style.transform = `translate3d(${(-this.ptr.sx * depth).toFixed(1)}px, ${(-this.ptr.sy * depth * 0.3).toFixed(1)}px, 0)`;
    }
  }

  private resize(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1.45 ? 34 : 30;
    this.camera.updateProjectionMatrix();
  }

  private frame(now: number): void {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    const p = this.ptr;
    p.sx += (p.x - p.sx) * Math.min(1, dt * 2.5);
    p.sy += (p.y - p.sy) * Math.min(1, dt * 2.5);
    this.aim();
    this.stepStones(dt);
    this.stepLeaves(dt);
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(t => this.frame(t));
  }

  private loop(): void {
    if (this.running || this.reduced || !this.visible) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(t => this.frame(t));
  }

  async show(): Promise<void> {
    this.visible = true;
    this.built ??= this.build();
    await this.built;
    if (!this.visible) return;
    this.resize();
    if (!this.started) {
      this.started = true;
      if (this.reduced) this.still();
      else {
        for (let i = 0; i < 24; i++) this.addStone(i, false);
        this.mi = 24;
        this.wait = 1.2;
        for (const l of this.leaves) this.spawn(l, true);
      }
    }
    this.aim();
    this.renderer.render(this.scene, this.camera);
    this.loop();
  }

  hide(): void {
    this.visible = false;
    this.running = false;
  }

  /** Motion turned on or off: start over in the new manner. */
  setReduced(v: boolean): void {
    this.reduced = v;
    this.running = false;
    if (!this.started) return;
    this.reset();
    this.started = false;
    if (this.visible) void this.show();
  }
}

/** Three layers of ink hills, each a little darker and nearer; they drift with the pointer. */
function drawHills(s: SVGSVGElement): void {
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag: string, attrs: Record<string, string | number>, parent: Element, style?: string) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    if (style) e.setAttribute('style', style);
    parent.append(e);
    return e;
  };
  s.replaceChildren();
  const defs = mk('defs', {}, s);
  const layers = [
    { base: 220, waves: [[64, 0.0042, 1.2], [28, 0.011, 0.3], [9, 0.031, 2.1]], c: 1, depth: 8 },
    { base: 292, waves: [[50, 0.0036, 2.6], [22, 0.0094, 1.1], [7, 0.027, 0.7]], c: 2, depth: 16 },
    { base: 352, waves: [[36, 0.003, 0.4], [16, 0.0105, 2.4], [6, 0.035, 1.6]], c: 3, depth: 26 },
  ];
  for (const L of layers) {
    const grad = mk('linearGradient', { id: `hill-${L.c}`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    mk('stop', { offset: 0 }, grad, `stop-color: var(--color-hill-${L.c})`);
    mk('stop', { offset: 1 }, grad, `stop-color: var(--color-hill-${L.c}); stop-opacity: 0.2`);
    let d = '';
    for (let x = -120; x <= 1720; x += 10) {
      const y = L.base - L.waves.reduce((sum, [a, f, p]) => sum + a * Math.sin(x * f + p), 0);
      d += (d ? 'L' : 'M') + x + ' ' + y.toFixed(1);
    }
    const g = mk('g', { class: 'hill', 'data-depth': L.depth }, s);
    mk('path', { d: d + 'L1720 420L-120 420Z', fill: `url(#hill-${L.c})` }, g);
  }
}
