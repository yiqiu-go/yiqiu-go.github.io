// Fact extraction: everything we say about move k comes from comparing
// KataGo's analysis of turn k-1 (before the move) with turn k (after it).
// Every fact has a stable id so text (and later the model) can cite it.
import { Board, toGtp, type Color, type Point } from './board.ts';
import type { SgfGame } from './sgf.ts';
import type { TurnResult, MoveInfo } from './analysis.ts';
import { moveTerms, type Term } from './concepts.ts';
import { shapeVerb } from './shape.ts';

export type Grade = 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'losing';

export type Facts = {
  moveNumber: number;
  color: Color;
  move: string;               // GTP, or 'pass'
  loss: { points: number; winrate: number; grade: Grade };
  best: { move: string; pv: string[]; same: boolean; playedRank: number };
  reply: { move: string; pv: string[]; distance: number | null } | null;
  groups: GroupFact[];
  areas: AreaFact[];
  tactics: { captured: number; atari: string[]; selfAtari: boolean };
  ownBefore: number | null;   // mover's ownership of the played point before the move (-1..1)
  prior: { played: number | null; best: number | null };
  reasons: Reason[];
  terms: Term[];              // Go concepts (phase, 先手/后手, 打入, 手筋 …) with their evidence
  verbs: { played: string | null; best: string | null; reply: string | null };   // 挡、挖、扳 …
};

/** Shape verb of a move played on `b`, working out what it captures or ataris. */
export function verbOf(b: Board, p: Point | null, color: Color): string | null {
  if (!p) return shapeVerb(b, p, color);
  const t = b.clone();
  const caps = t.play(p, color);
  if (caps === null) return null;
  const opp = color === 'B' ? 2 : 1;
  const i = t.idx(p.x, p.y);
  const atari = t.neighbors(i).filter(nb => t.cells[nb] === opp && t.chainAt(nb).libs.size === 1).length;
  return shapeVerb(b, p, color, caps.length, atari, t.ko >= 0);
}

export type Step = { num: number; color: Color; move: string; verb: string | null };

/** A principal variation as numbered steps with shape verbs (参考图 text). */
export function pvSteps(b: Board, pv: string[], color: Color, max = 8): Step[] {
  const t = b.clone();
  const out: Step[] = [];
  let c = color;
  for (const mv of pv.slice(0, max)) {
    const p = parseGtp(mv, t.size);
    const verb = verbOf(t, p, c);
    if (t.play(p, c) === null) break;
    out.push({ num: out.length + 1, color: c, move: mv, verb });
    c = c === 'B' ? 'W' : 'B';
  }
  return out;
}

export type GroupFact = {
  id: string;                 // g1, g2, ...
  owner: 'self' | 'opponent'; // relative to the player of move k
  stones: string[];
  points: number[];           // board indices (for highlighting)
  region: string;
  before: number;             // owner's ownership averaged over the stones (-1 dead .. 1 alive)
  after: number;
  change: 'died' | 'lived' | 'weakened' | 'strengthened';
};

export type AreaFact = {
  id: string;                 // a1, a2, ...
  region: string;
  points: number;             // signed swing for the mover (negative = lost)
  cells: number[];            // board indices
};

export type Reason =
  | { code: 'best' }
  | { code: 'near_best' }
  | { code: 'group_danger'; ref: string }
  | { code: 'let_live'; ref: string }
  | { code: 'area_lost'; ref: string }
  | { code: 'self_atari' }
  | { code: 'refuted' }
  | { code: 'bigger_elsewhere' }
  | { code: 'slack' }
  | { code: 'redundant' };

// Thresholds are provisional; Phase 0 evaluation will tune them.
const GRADE_EDGES: [number, Grade][] = [[0.5, 'good'], [2, 'inaccuracy'], [5, 'mistake'], [10, 'blunder']];
const LOCAL_DIST = 3;
const FAR_DIST = 6;
const AREA_CELL_TH = 0.4;
const AREA_MIN_POINTS = 2;
const ALIVE = 0.5;
const GROUP_DELTA = 0.6;

export function grade(points: number): Grade {
  for (const [edge, g] of GRADE_EDGES) if (points <= edge) return g;
  return 'losing';
}

export function regionName(cx: number, cy: number, size: number): string {
  const h = cx < size / 3 ? 0 : cx > (2 * size) / 3 - 1 ? 2 : 1;
  const v = cy < size / 3 ? 0 : cy > (2 * size) / 3 - 1 ? 2 : 1;
  return [
    ['左上角', '上边', '右上角'],
    ['左边', '中腹', '右边'],
    ['左下角', '下边', '右下角'],
  ][v][h];
}

function dist(a: Point | null, b: Point | null): number | null {
  if (!a || !b) return null;
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function parseGtp(s: string, size: number): Point | null {
  if (!s || s.toLowerCase() === 'pass') return null;
  const cols = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';
  return { x: cols.indexOf(s[0].toUpperCase()), y: size - Number(s.slice(1)) };
}

function bestOf(t: TurnResult): MoveInfo | undefined {
  return t.moveInfos.find(m => m.order === 0) || t.moveInfos[0];
}

/** Same-color stones joined through 8-neighbourhood: a rough "group" for status talk. */
function looseGroups(b: Board): { color: number; stones: number[] }[] {
  const n = b.size;
  const seen = new Uint8Array(n * n);
  const out: { color: number; stones: number[] }[] = [];
  for (let i = 0; i < n * n; i++) {
    const color = b.cells[i];
    if (!color || seen[i]) continue;
    const stones: number[] = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      stones.push(k);
      const x = k % n, y = (k - x) / n;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const j = ny * n + nx;
        if (!seen[j] && b.cells[j] === color) { seen[j] = 1; stack.push(j); }
      }
    }
    out.push({ color, stones });
  }
  return out;
}

/** The region most of the cells fall in (a centroid misnames groups that wrap around). */
function majorityRegion(cells: number[], n: number): string {
  const count = new Map<string, number>();
  for (const i of cells) {
    const r = regionName(i % n, Math.floor(i / n), n);
    count.set(r, (count.get(r) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** Connected (8-neighbour) components of the cells where `pred` holds. */
function components(n: number, pred: (i: number) => boolean): number[][] {
  const seen = new Uint8Array(n * n);
  const out: number[][] = [];
  for (let i = 0; i < n * n; i++) {
    if (seen[i] || !pred(i)) continue;
    const comp: number[] = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      comp.push(k);
      const x = k % n, y = (k - x) / n;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const j = ny * n + nx;
        if (!seen[j] && pred(j)) { seen[j] = 1; stack.push(j); }
      }
    }
    out.push(comp);
  }
  return out;
}

/** Board positions after 0..n moves. */
export function replay(g: SgfGame): Replay {
  const b = new Board(g.size);
  for (const s of g.setup) b.setup(s.point, s.color);
  const boards = [b.clone()];
  const captured: number[][] = [[]];
  g.moves.forEach((m, k) => {
    const caps = b.play(m.point, m.color);
    if (caps === null) throw new Error(`illegal move ${k + 1}: ${m.color} ${toGtp(m.point, g.size)}`);
    boards.push(b.clone());
    captured.push(caps);
  });
  return { boards, captured };
}

export type Replay = { boards: Board[]; captured: number[][] };

export function extractFacts(g: SgfGame, turns: TurnResult[]): Facts[] {
  const r = replay(g);
  const out: Facts[] = [];
  for (let k = 1; k <= g.moves.length; k++) {
    const before = turns[k - 1], after = turns[k];
    if (!before || !after) break;
    out.push(extractMove(g, r, k, before, after));
  }
  return out;
}

/** Facts for move k, from the analyses of the positions before (k-1) and after (k) it. */
export function extractMove(g: SgfGame, r: Replay, k: number, before: TurnResult, after: TurnResult): Facts {
  const n = g.size;
  const { boards, captured } = r;
  const m = g.moves[k - 1];
  const s = m.color === 'B' ? 1 : -1;            // flips black-perspective numbers to the mover's
  const move = toGtp(m.point, n);
  const board = boards[k];

  const points = s * (before.rootInfo.scoreLead - after.rootInfo.scoreLead);
  const wr = s * (before.rootInfo.winrate - after.rootInfo.winrate);
  const loss = { points: round1(points), winrate: round1(wr * 100), grade: grade(points) };

  const b0 = bestOf(before);
  const bestMove = b0 ? b0.move : 'pass';
  const rank = before.moveInfos.slice().sort((a, b) => a.order - b.order).findIndex(x => x.move === move);
  const best = { move: bestMove, pv: b0 ? b0.pv : [], same: bestMove === move, playedRank: rank };
  // Playing the AI's own first choice is never a mistake; a small "loss" there is search noise.
  if (best.same && loss.points < 2) loss.grade = 'good';

  const r0 = bestOf(after);
  const reply = r0
    ? { move: r0.move, pv: r0.pv, distance: dist(parseGtp(r0.move, n), m.point) }
    : null;

  // Groups whose status changed across the move.
  const groups: GroupFact[] = [];
  for (const grp of looseGroups(board)) {
    if (grp.stones.length < 2) continue;
    const gs = grp.color === 1 ? 1 : -1;
    const avg = (own: number[]) => grp.stones.reduce((a, i) => a + gs * own[i], 0) / grp.stones.length;
    const bv = avg(before.ownership), av = avg(after.ownership);
    const owner = (grp.color === 1) === (m.color === 'B') ? 'self' : 'opponent';
    let change: GroupFact['change'] | null = null;
    if (bv > 0 && av <= -ALIVE) change = 'died';
    else if (bv < 0 && av >= ALIVE) change = 'lived';
    else if (av - bv <= -GROUP_DELTA) change = 'weakened';
    else if (av - bv >= GROUP_DELTA) change = 'strengthened';
    if (!change) continue;
    groups.push({
      id: '', owner, change,
      stones: grp.stones.map(i => toGtp(board.pt(i), n)),
      points: grp.stones,
      region: majorityRegion(grp.stones, n),
      before: round2(bv), after: round2(av),
    });
  }
  groups.sort((a, b) => b.stones.length * Math.abs(b.after - b.before) - a.stones.length * Math.abs(a.after - a.before));
  groups.forEach((x, i) => { x.id = 'g' + (i + 1); });

  // Areas whose expected owner swung.
  const diff = before.ownership.map((v, i) => s * (after.ownership[i] - v));
  const areas: AreaFact[] = [];
  for (const sign of [-1, 1]) {
    for (const comp of components(n, i => sign * diff[i] >= AREA_CELL_TH)) {
      const pts = comp.reduce((a, i) => a + diff[i], 0);
      if (Math.abs(pts) < AREA_MIN_POINTS) continue;
      areas.push({ id: '', region: majorityRegion(comp, n), points: round1(pts), cells: comp });
    }
  }
  areas.sort((a, b) => a.points - b.points); // biggest losses first
  areas.forEach((x, i) => { x.id = 'a' + (i + 1); });

  // Local tactics.
  const atari: string[] = [];
  let selfAtari = false;
  if (m.point) {
    const i = board.idx(m.point.x, m.point.y);
    const opp = m.color === 'B' ? 2 : 1;
    for (const nb of board.neighbors(i)) {
      if (board.cells[nb] !== opp) continue;
      const ch = board.chainAt(nb);
      const label = toGtp(board.pt(ch.stones[0]), n);
      if (ch.libs.size === 1 && !atari.includes(label)) atari.push(label);
    }
    const mine = board.chainAt(i);
    selfAtari = mine.libs.size === 1 && board.ko < 0;
  }

  const pIdx = m.point ? m.point.y * n + m.point.x : n * n;
  const bp = parseGtp(bestMove, n);
  const bIdx = bp ? bp.y * n + bp.x : n * n;
  const prior = {
    played: before.policy ? round3(before.policy[pIdx]) : null,
    best: before.policy ? round3(before.policy[bIdx]) : null,
  };
  const ownBefore = m.point ? round2(s * before.ownership[pIdx]) : null;

  const f: Facts = {
    moveNumber: k, color: m.color, move, loss, best, reply, groups, areas,
    tactics: { captured: captured[k].length, atari, selfAtari },
    ownBefore, prior, reasons: [], terms: [],
    verbs: { played: null, best: null, reply: null },
  };
  f.reasons = classify(f, m.point, bp, n);
  f.terms = moveTerms(f, m.point, boards[k - 1], board, before, after, boards[k - 1].ko);
  const opp = m.color === 'B' ? 'W' : 'B';
  f.verbs = {
    played: verbOf(boards[k - 1], m.point, m.color),
    best: verbOf(boards[k - 1], bp, m.color),
    reply: reply ? verbOf(board, parseGtp(reply.move, n), opp) : null,
  };
  return f;
}

/** Pick the one or two reasons that best explain the move, most important first. */
function classify(f: Facts, played: Point | null, bestPt: Point | null, n: number): Reason[] {
  if (f.loss.grade === 'good') return [{ code: f.best.same ? 'best' : 'near_best' }];
  const out: Reason[] = [];
  const selfHit = f.groups.find(g => g.owner === 'self' && (g.change === 'died' || g.change === 'weakened'));
  const oppLive = f.groups.find(g => g.owner === 'opponent' && (g.change === 'lived' || g.change === 'strengthened'));
  const lost = f.areas.find(a => a.points < 0);
  const replyFar = f.reply && f.reply.distance !== null && f.reply.distance > LOCAL_DIST;
  const bestFar = (dist(played, bestPt) ?? 0) >= FAR_DIST;

  if (f.tactics.selfAtari) out.push({ code: 'self_atari' });
  if (selfHit) out.push({ code: 'group_danger', ref: selfHit.id });
  if (oppLive) out.push({ code: 'let_live', ref: oppLive.id });
  if (!replyFar && f.reply && f.loss.grade !== 'inaccuracy') out.push({ code: 'refuted' });
  if (bestFar && replyFar) out.push({ code: 'bigger_elsewhere' });
  else if (replyFar) out.push({ code: 'slack' });
  if (f.ownBefore !== null && f.ownBefore >= 0.8) out.push({ code: 'redundant' });
  if (lost && !selfHit && !oppLive) out.push({ code: 'area_lost', ref: lost.id });
  return out.slice(0, 2);
}

function round1(x: number): number { return Math.round(x * 10) / 10; }
function round2(x: number): number { return Math.round(x * 100) / 100; }
function round3(x: number): number { return Math.round(x * 1000) / 1000; }

