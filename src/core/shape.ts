// Shape verbs (棋形动作): how a commentator names a move — 挡、退、扳、挖、跳、飞 … —
// decided from the stones around it, before the move is played.
import { Board, type Color, type Point } from './board.ts';

const line = (b: Board, x: number, y: number) => Math.min(x, y, b.size - 1 - x, b.size - 1 - y) + 1;

function at(b: Board, x: number, y: number): number {
  return x < 0 || y < 0 || x >= b.size || y >= b.size ? -1 : b.cells[y * b.size + x];
}

const ORTH: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Chain id (lowest index of the chain) so stones of one chain count once. */
function chainId(b: Board, x: number, y: number): number {
  return Math.min(...b.chainAt(y * b.size + x).stones);
}

function within(b: Board, p: Point, r: number, color: number): boolean {
  for (let y = p.y - r; y <= p.y + r; y++) for (let x = p.x - r; x <= p.x + r; x++) {
    if ((x !== p.x || y !== p.y) && at(b, x, y) === color) return true;
  }
  return false;
}

const AGGRESSIVE = new Set(['提', '打', '断', '挖', '扳', '挡', '顶', '冲', '压', '靠', '碰', '托', '镇', '点', '夹', '肩冲']);
const PASSIVE = new Set(['粘', '长', '退', '立', '爬', '尖', '跳', '飞', '大飞', '并']);

export const isAggressive = (v: string | null) => !!v && AGGRESSIVE.has(v);
export const isPassive = (v: string | null) => !v || PASSIVE.has(v);

/**
 * The verb for playing `p` with `color` on board `b` (the position before the move).
 * `captured`/`atari`/`ko` describe what the move does; null when no common name fits.
 */
export function shapeVerb(b: Board, p: Point | null, color: Color, captured = 0, atari = 0, ko = false): string | null {
  if (!p) return '停一手';
  if (captured > 0) return ko ? '提劫' : '提';
  if (atari > 0) return '打';
  const me = color === 'B' ? 1 : 2, opp = 3 - me;
  const { x, y } = p;
  const L = line(b, x, y);

  const own: [number, number][] = [], foe: [number, number][] = [];
  for (const [dx, dy] of ORTH) {
    const v = at(b, x + dx, y + dy);
    if (v === me) own.push([dx, dy]);
    else if (v === opp) foe.push([dx, dy]);
  }
  const ownChains = new Set(own.map(([dx, dy]) => chainId(b, x + dx, y + dy)));
  const foeChains = new Set(foe.map(([dx, dy]) => chainId(b, x + dx, y + dy)));
  const opposite = (list: [number, number][]) => list.some(([dx, dy]) => list.some(([ex, ey]) => ex === -dx && ey === -dy));

  if (ownChains.size >= 2) return '粘';
  if (foe.length >= 2 && opposite(foe) && !own.length) return '挖';
  if (foeChains.size >= 2) return '断';

  if (foe.length && !own.length) {
    // Hane: diagonal to an own stone that touches the same opponent stone.
    for (const [dx, dy] of foe) {
      const ox = x + dx, oy = y + dy;
      for (const [ex, ey] of DIAG) {
        const sx = x + ex, sy = y + ey;
        if (at(b, sx, sy) === me && Math.abs(sx - ox) + Math.abs(sy - oy) === 1) return '扳';
      }
    }
    const [dx, dy] = foe[0];
    if (L <= 3 && line(b, x + dx, y + dy) > L) return '托';   // underneath an opponent stone, near the edge
    const lone = b.chainAt((y + dy) * b.size + x + dx).stones.length === 1;
    return lone && !within(b, p, 2, me) ? '碰' : '靠';
  }

  if (foe.length && own.length) {
    for (const [dx, dy] of own) {
      // our stone behind, the opponent's in front: head-on
      if (at(b, x - dx, y - dy) === opp) return '顶';
    }
    for (const [dx, dy] of foe) {
      // the opponent's line points at this point: block it
      if (at(b, x + 2 * dx, y + 2 * dy) === opp) return '挡';
    }
    for (const [dx, dy] of own) {
      // pushing out between two opponent stones
      const ex = dy, ey = dx;
      if (at(b, x + ex, y + ey) === opp && at(b, x - ex, y - ey) === opp) return '冲';
    }
    const [dx, dy] = own[0];
    const Ls = line(b, x + dx, y + dy);
    if (L < Ls) return L <= 2 ? '立' : '退';
    if (L > Ls) return '长';
    // along the edge: crawl under the opponent, or press it down
    const above = foe.some(([fx, fy]) => line(b, x + fx, y + fy) > L);
    const below = foe.some(([fx, fy]) => line(b, x + fx, y + fy) < L);
    if (above) return L <= 3 ? '爬' : '长';
    if (below) return '压';
    return '长';
  }

  if (own.length) {
    const [dx, dy] = own[0];
    const Ls = line(b, x + dx, y + dy);
    if (L < Ls) return '立';
    if (L === Ls) {
      // Moving along the edge: is the opponent on the centre side (crawl) or the edge side (press)?
      for (const [px, py] of [[-dy, -dx], [dy, dx]] as [number, number][]) {
        const toCentre = line(b, x + px, y + py) > L;
        const hit = at(b, x + px, y + py) === opp || at(b, x + dx + px, y + dy + py) === opp;
        if (hit) return toCentre ? (L <= 3 ? '爬' : '长') : '压';
      }
    }
    return '长';
  }

  // No contact.
  for (const [dx, dy] of DIAG) if (at(b, x + dx, y + dy) === me) return '尖';
  // Shoulder hit: diagonally above an opponent stone (one line closer to the centre),
  // named by its relation to the opponent, as commentators do.
  if (!within(b, p, 1, me)) {
    for (const [dx, dy] of DIAG) {
      const ox = x + dx, oy = y + dy;
      if (at(b, ox, oy) === opp && line(b, ox, oy) === L - 1 && L <= 5) return '肩冲';
    }
  }
  for (const [dx, dy] of ORTH) {
    if (at(b, x + 2 * dx, y + 2 * dy) === me && at(b, x + dx, y + dy) === 0) return '跳';
  }
  for (const [a, c] of [[1, 2], [2, 1]]) for (const [sx, sy] of DIAG) {
    if (at(b, x + a * sx, y + c * sy) === me) return '飞';
  }
  for (const [a, c] of [[1, 3], [3, 1]]) for (const [sx, sy] of DIAG) {
    if (at(b, x + a * sx, y + c * sy) === me) return '大飞';
  }
  // Extensions along the side.
  if (L >= 3 && L <= 4) {
    for (const [dx, dy] of ORTH) {
      for (const [k, name] of [[3, '拆二'], [4, '拆三']] as const) {
        const sx = x + k * dx, sy = y + k * dy;
        if (at(b, sx, sy) === me && line(b, sx, sy) === L) return name;
      }
    }
  }
  if (!within(b, p, 2, me)) {
    // Cap: two lines above a lone opponent stone, toward the centre.
    for (const [dx, dy] of ORTH) {
      const ox = x + 2 * dx, oy = y + 2 * dy;
      if (at(b, ox, oy) === opp && line(b, ox, oy) === L - 2 && at(b, x + dx, y + dy) === 0) return '镇';
    }
    let diagFoes = 0;
    for (const [dx, dy] of DIAG) if (at(b, x + dx, y + dy) === opp) diagFoes++;
    if (diagFoes >= 2) return '点';
    // Pincer: on the side, a couple of points from an opponent stone on the same line.
    if (L >= 3 && L <= 4) {
      for (const [dx, dy] of ORTH) for (const k of [2, 3, 4]) {
        const ox = x + k * dx, oy = y + k * dy;
        if (at(b, ox, oy) === opp && line(b, ox, oy) === L) return '夹';
      }
    }
  }
  return null;
}
