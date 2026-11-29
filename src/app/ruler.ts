// The game as a ruled scale under the board: black's lead above the line and white's below, filled in as
// the background analysis finishes each position (dotted where it has not yet); a square where each
// mistake fell, the move being shown as one indigo line. Click anywhere to go there.
import type { Facts, Grade } from '../core/facts.ts';
import { GRADE_LABEL, title } from '../core/explain.ts';

const NS = 'http://www.w3.org/2000/svg';
const MARKED: Grade[] = ['mistake', 'blunder', 'losing'];
const CLIP = 12;   // points of lead at the top and bottom of the scale

export class Ruler {
  onPick: (at: number) => void = () => {};
  private total = 0;
  private leads: (number | null)[] = [];
  private facts: Facts[] = [];
  private at = 0;
  private status = '';

  constructor(private box: HTMLElement, private svg: SVGSVGElement, private lead: HTMLElement) {
    new ResizeObserver(() => this.draw()).observe(box);
    box.addEventListener('click', e => {
      if (!this.total) return;
      const r = box.getBoundingClientRect();
      this.onPick(Math.max(0, Math.min(this.total, Math.round((e.clientX - r.left) / r.width * this.total))));
    });
  }

  /** `leads[k]` = black's lead after k moves once that position is analyzed, else null. */
  set(total: number, leads: (number | null)[], facts: Facts[]): void {
    this.total = total;
    this.leads = leads;
    this.facts = facts;
    this.draw();
  }

  setCursor(at: number): void {
    this.at = at;
    this.draw();
  }

  /** What the engine is doing, while it is not done: shown in place of the lead. */
  setStatus(text: string): void {
    this.status = text;
    this.draw();
  }

  private draw(): void {
    const s = this.svg, box = this.box;
    const W = box.clientWidth, H = box.clientHeight, base = 28, k = 18 / CLIP;
    s.replaceChildren();
    for (const t of box.querySelectorAll('.tick')) t.remove();
    box.setAttribute('aria-valuemax', String(this.total));
    box.setAttribute('aria-valuenow', String(this.at));
    if (!W) return;
    s.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const mk = (tag: string, attrs: Record<string, string | number>, style?: string) => {
      const e = document.createElementNS(NS, tag);
      for (const a in attrs) e.setAttribute(a, String(attrs[a]));
      if (style) e.setAttribute('style', style);
      s.append(e);
      return e;
    };
    const n = Math.max(1, this.total);
    const x = (i: number) => i / n * W, y = (v: number) => base - Math.max(-CLIP, Math.min(CLIP, v)) * k;
    const clip = (id: string, y0: number, h: number) => {
      const c = document.createElementNS(NS, 'clipPath');
      c.id = id;
      const r = document.createElementNS(NS, 'rect');
      for (const [a, v] of Object.entries({ x: 0, y: y0, width: W, height: h })) r.setAttribute(a, String(v));
      c.append(r);
      s.append(c);
    };
    clip('rl-above', 0, base);
    clip('rl-below', base, H);
    // runs of analysed positions get the curve; the rest waits on a dotted line
    const runs: { on: boolean; a: number; b: number }[] = [];
    for (let i = 0; i <= this.total; i++) {
      const on = this.leads[i] != null, last = runs[runs.length - 1];
      if (last && last.on === on) last.b = i; else runs.push({ on, a: i, b: i });
    }
    for (const r of runs) {
      if (!r.on) {
        mk('line', { x1: x(r.a), y1: base, x2: x(r.b), y2: base, 'stroke-width': 1.2, 'stroke-dasharray': '2 5' }, 'stroke: var(--color-muted)');
        continue;
      }
      const pts: string[] = [];
      for (let i = r.a; i <= r.b; i++) pts.push(`${x(i).toFixed(1)},${y(this.leads[i]!).toFixed(1)}`);
      const poly = `${x(r.a).toFixed(1)},${base} ${pts.join(' ')} ${x(r.b).toFixed(1)},${base}`;
      mk('polygon', { points: poly, 'clip-path': 'url(#rl-above)' }, 'fill: var(--color-stone-b2)');
      mk('polygon', { points: poly, 'clip-path': 'url(#rl-below)', 'stroke-width': 1 }, 'fill: var(--color-stone-w1); stroke: var(--color-stone-b2)');
      mk('polyline', { points: pts.join(' '), fill: 'none', 'stroke-width': 1 }, 'stroke: var(--color-ink-2)');
      mk('line', { x1: x(r.a), y1: base, x2: x(r.b), y2: base, 'stroke-width': 1 }, 'stroke: var(--color-ink)');
    }
    const step = this.total > 300 ? 20 : 10, every = this.total > 300 ? 100 : 50;
    for (let i = 0; i <= this.total; i += step) {
      const big = i % every === 0;
      mk('line', { x1: x(i), y1: H - 16, x2: x(i), y2: H - (big ? 23 : 19), 'stroke-width': 1 }, 'stroke: var(--color-muted)');
      if (big) mk('text', { x: x(i), y: H - 1, 'text-anchor': i === 0 ? 'start' : 'middle', class: 'tick-label' }).textContent = String(i);
    }
    mk('line', { x1: x(this.at), y1: 0, x2: x(this.at), y2: H - 16, 'stroke-width': 2 }, 'stroke: var(--color-accent)');
    for (const f of this.facts) {
      if (!MARKED.includes(f.loss.grade)) continue;
      const v = this.leads[f.moveNumber];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tick';
      const what = `${title(f)}，${GRADE_LABEL[f.loss.grade]}`;
      b.setAttribute('aria-label', `第 ${f.moveNumber} 手，${what}`);
      b.style.setProperty('--grade', `var(--color-grade-${f.loss.grade})`);
      b.style.transform = `translate(${x(f.moveNumber).toFixed(1)}px, ${y(v ?? 0).toFixed(1)}px)`;
      const tip = document.createElement('span');
      tip.className = 'tip';
      tip.textContent = what;
      b.append(document.createElement('i'), tip);
      b.onclick = e => { e.stopPropagation(); this.onPick(f.moveNumber); };
      box.append(b);
    }
    const v = this.leads[this.at];
    this.lead.replaceChildren();
    if (this.status) this.lead.textContent = this.status;
    else if (v == null) this.lead.textContent = '分析中';
    else {
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = Math.abs(v).toFixed(1);
      this.lead.append(`${v >= 0 ? '黑' : '白'}领先 `, num, ' 目');
    }
  }
}
