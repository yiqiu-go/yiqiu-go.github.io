// Go concepts (术语) recognised from KataGo data and the board. Each term carries the evidence
// it was decided on, so the text (template now, a language model later) can only say what holds.
import { Board, BLACK, type Color, type Point } from './board.ts';
import type { TurnResult } from './analysis.ts';
import type { Facts } from './facts.ts';
import { regionName } from './facts.ts';

export type Phase = 'opening' | 'middle' | 'endgame';

export type Term =
  | { code: 'phase'; phase: Phase }
  | { code: 'corner_point'; name: string }           // 星位 / 小目 / 三三 / 目外 / 高目
  | { code: 'approach' }                             // 挂角
  | { code: 'enclosure' }                            // 守角
  | { code: 'invade_33' }                            // 点三三
  | { code: 'big_point'; move: string }              // 大场 (played or missed)
  | { code: 'vital_point'; move: string; group: string; side: 'self' | 'opponent' } // 急所 next to an unsettled group
  | { code: 'invasion' }                             // 打入
  | { code: 'reduction' }                            // 侵消
  | { code: 'sente' }                                // 先手：对方需要应
  | { code: 'gote' }                                 // 后手：对方可以脱先
  | { code: 'solid'; group: string }                 // 本手 / 补棋
  | { code: 'vulgar'; chain: string }                // 俗手：打吃帮对方补强
  | { code: 'tesuji'; prior: number }                // 手筋 / 妙手：好棋而人很难想到
  | { code: 'ko_take' }                              // 提劫
  | { code: 'ko_threat' }                            // 找劫材
  | { code: 'ko_resolve' };                          // 消劫 / 粘劫

// Provisional thresholds; to be tuned against professional commentary.
const SECURE = 0.75;
const POTENTIAL = 0.25;

export type Balance = { secure: number; potential: number };

/** Territory (实地: confidently owned points) and influence (外势: leaning points) for one side. */
export function balance(own: number[], side: Color): Balance {
  const s = side === 'B' ? 1 : -1;
  let secure = 0, potential = 0;
  for (const v of own) {
    const x = s * v;
    if (x > SECURE) secure += 1;
    else if (x > POTENTIAL) potential += x;
  }
  return { secure, potential: Math.round(potential) };
}

/** Share of the board whose owner is already clear. */
export function settled(own: number[]): number {
  return own.filter(v => Math.abs(v) > 0.7).length / own.length;
}

export function phaseOf(moveNumber: number, own: number[]): Phase {
  const st = settled(own);
  if (moveNumber <= 50 && st < 0.4) return 'opening';
  if (st > 0.82) return 'endgame';
  return 'middle';
}

const lineOf = (x: number, y: number, n: number) => Math.min(x, y, n - 1 - x, n - 1 - y) + 1;
const cheb = (a: Point, b: Point) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

function gtp(s: string, n: number): Point | null {
  if (!s || s.toLowerCase() === 'pass') return null;
  return { x: 'ABCDEFGHJKLMNOPQRSTUVWXYZ'.indexOf(s[0].toUpperCase()), y: n - Number(s.slice(1)) };
}

/** Which corner (0..3) a point belongs to, if it lies in a 6×6 corner box. */
function cornerOf(p: Point, n: number): number | null {
  if (n < 13) return null;
  const left = p.x < 6, right = p.x >= n - 6, top = p.y < 6, bottom = p.y >= n - 6;
  if (top && left) return 0;
  if (top && right) return 1;
  if (bottom && left) return 2;
  if (bottom && right) return 3;
  return null;
}

function cornerStones(b: Board, corner: number, color: number): number {
  let c = 0;
  for (let i = 0; i < b.cells.length; i++) {
    if (b.cells[i] === color && cornerOf(b.pt(i), b.size) === corner) c++;
  }
  return c;
}

const CORNER_NAMES: Record<string, string> = {
  '3,3': '三三', '4,4': '星位', '3,4': '小目', '4,3': '小目', '3,5': '目外', '5,3': '目外', '4,5': '高目', '5,4': '高目',
};

function nearestStone(b: Board, p: Point, color?: number): number {
  let best = Infinity;
  for (let i = 0; i < b.cells.length; i++) {
    const c = b.cells[i];
    if (!c || (color !== undefined && c !== color)) continue;
    best = Math.min(best, cheb(p, b.pt(i)));
  }
  return best;
}

/**
 * Terms for move k. `before`/`after` are the boards around the move,
 * `tb`/`ta` KataGo's analyses of them, `f` the facts already extracted.
 */
export function moveTerms(f: Facts, played: Point | null, before: Board, after: Board, tb: TurnResult, ta: TurnResult, prevKo: number): Term[] {
  const n = before.size;
  const terms: Term[] = [];
  const phase = phaseOf(f.moveNumber, tb.ownership);
  terms.push({ code: 'phase', phase });
  if (!played) return terms;

  const me = f.color === 'B' ? BLACK : 3 - BLACK;
  const opp = 3 - me;
  const s = f.color === 'B' ? 1 : -1;
  const i = played.y * n + played.x;
  const ownMe = s * tb.ownership[i];          // how much the point was "mine" before the move
  const line = lineOf(played.x, played.y, n);

  // Opening shapes in a corner.
  const corner = cornerOf(played, n);
  if (corner !== null && phase === 'opening') {
    const mine = cornerStones(before, corner, me), theirs = cornerStones(before, corner, opp);
    const dx = Math.min(played.x, n - 1 - played.x) + 1, dy = Math.min(played.y, n - 1 - played.y) + 1;
    const name = CORNER_NAMES[`${dx},${dy}`];
    if (mine === 0 && theirs === 0 && name) terms.push({ code: 'corner_point', name });
    else if (mine === 0 && theirs >= 1 && dx === 3 && dy === 3) terms.push({ code: 'invade_33' });
    else if (mine === 0 && theirs === 1) terms.push({ code: 'approach' });
    else if (mine === 1 && theirs === 0) terms.push({ code: 'enclosure' });
  }

  // Big point: an open area on the side or a corner-side extension, far from everything.
  const empty = nearestStone(before, played) >= 4;
  if (phase === 'opening' && empty && line >= 3 && line <= 4 && corner === null) {
    terms.push({ code: 'big_point', move: f.move });
  } else if (phase !== 'endgame' && !f.best.same && f.loss.points >= 1.5) {
    const bp = gtp(f.best.move, n);
    if (bp && nearestStone(before, bp) >= 4 && lineOf(bp.x, bp.y, n) <= 4 && cornerOf(bp, n) === null) {
      terms.push({ code: 'big_point', move: f.best.move });
    }
  }

  // Vital point: AI's move sits right next to a group whose fate is still open.
  if (!f.best.same && f.loss.points >= 2) {
    const bp = gtp(f.best.move, n);
    if (bp) {
      const g = unsettledGroupNear(before, tb.ownership, bp);
      if (g) terms.push({ code: 'vital_point', move: f.best.move, group: g.label, side: g.color === me ? 'self' : 'opponent' });
    }
  }

  // Invasion / reduction: playing inside or at the edge of the opponent's sphere.
  const friends = nearestStone(before, played, me);
  if (ownMe <= -0.6 && friends > 2) terms.push({ code: 'invasion' });
  else if (ownMe > -0.6 && ownMe <= -0.2 && friends > 2 && line >= 4) terms.push({ code: 'reduction' });

  // Sente / gote: does the opponent have to answer here? Only meaningful in the endgame;
  // in the opening and in fights nearly every reply is local or every move is "gote".
  if (phase === 'endgame' && f.reply && f.reply.distance !== null && f.loss.points < 1.5) {
    terms.push({ code: f.reply.distance <= 2 ? 'sente' : 'gote' });
  }

  // Solid move: shores up an own group that was not yet safe.
  if (f.loss.points < 1) {
    const g = strengthenedGroup(after, tb.ownership, ta.ownership, played, me);
    if (g) terms.push({ code: 'solid', group: g });
  }

  // Vulgar move: an atari that only makes the opponent connect, at a cost.
  if (f.tactics.atari.length && f.loss.points >= 1 && f.reply) {
    const rp = gtp(f.reply.move, n);
    if (rp && f.tactics.atari.some(a => { const ap = gtp(a, n); return ap && cheb(rp, ap) <= 2; })) {
      terms.push({ code: 'vulgar', chain: f.tactics.atari[0] });
    }
  }

  // Tesuji: a strong move a human would rarely find.
  const tactical = f.tactics.captured > 0 || f.tactics.atari.length > 0 || f.groups.length > 0;
  if (f.loss.points <= 0.5 && f.prior.played !== null && f.prior.played < 0.05 && tactical) {
    terms.push({ code: 'tesuji', prior: f.prior.played });
  }

  // Ko.
  if (after.ko >= 0) terms.push({ code: 'ko_take' });
  else if (prevKo >= 0) {
    const kp = before.pt(prevKo);
    if (cheb(kp, played) >= 3) terms.push({ code: 'ko_threat' });
    else terms.push({ code: 'ko_resolve' });
  }
  return terms;
}

function groupLabel(b: Board, stones: number[]): string {
  const n = b.size;
  const sorted = stones.slice().sort((a, c) => a - c);
  const p = b.pt(sorted[Math.floor(sorted.length / 2)]);
  return regionName(p.x, p.y, n) + '的' + (b.cells[sorted[0]] === BLACK ? '黑' : '白') + '棋';
}

/** An unsettled group (status between -0.5 and 0.5) within two points of p. */
function unsettledGroupNear(b: Board, own: number[], p: Point): { label: string; color: number } | null {
  let best: { stones: number[]; size: number } | null = null;
  for (const ch of b.chains()) {
    if (ch.stones.length < 2) continue;
    if (!ch.stones.some(i => cheb(b.pt(i), p) <= 2)) continue;
    const s = ch.color === BLACK ? 1 : -1;
    const st = ch.stones.reduce((a, i) => a + s * own[i], 0) / ch.stones.length;
    if (Math.abs(st) < 0.5 && (!best || ch.stones.length > best.size)) best = { stones: ch.stones, size: ch.stones.length };
  }
  return best ? { label: groupLabel(b, best.stones), color: b.cells[best.stones[0]] } : null;
}

/** The own chain touching the played stone that went from shaky (< 0.6) to clearly safer. */
function strengthenedGroup(after: Board, ob: number[], oa: number[], p: Point, me: number): string | null {
  const i = after.idx(p.x, p.y);
  const ch = after.chainAt(i);
  const others = ch.stones.filter(x => x !== i);
  if (others.length < 2) return null;
  const s = me === BLACK ? 1 : -1;
  const avg = (o: number[]) => others.reduce((a, x) => a + s * o[x], 0) / others.length;
  const b0 = avg(ob), a0 = avg(oa);
  return b0 < 0.6 && a0 - b0 >= 0.2 ? groupLabel(after, others) : null;
}

// ---------- whole game ----------

export type PlayerStats = {
  moves: number;
  avgLoss: number;
  topMatch: number;           // share of moves equal to KataGo's first choice
  mistakes: number;           // mistake or worse
  worst: { move: number; points: number }[];
  thirdLine: number;          // opening moves on the 3rd line or lower (territory style)
  fourthLine: number;         // opening moves on the 4th line or higher (influence style)
};

export type Turning = { move: number; color: Color; points: number; swing: string };

export type GameSummary = {
  phases: { phase: Phase; from: number; to: number; lead: number; balance: Record<Color, Balance> }[];   // at the phase's end
  players: Record<Color, PlayerStats>;
  turning: Turning[];
  final: { lead: number; blackBalance: Balance; whiteBalance: Balance };
};

export function summarize(facts: Facts[], turns: TurnResult[], played: (Point | null)[], n: number): GameSummary {
  const players = { B: emptyStats(), W: emptyStats() } as Record<Color, PlayerStats>;
  for (const f of facts) {
    const p = players[f.color];
    p.moves++;
    p.avgLoss += Math.max(0, f.loss.points);
    if (f.best.same) p.topMatch++;
    if (f.loss.grade === 'mistake' || f.loss.grade === 'blunder' || f.loss.grade === 'losing') p.mistakes++;
    p.worst.push({ move: f.moveNumber, points: f.loss.points });
    const pt = played[f.moveNumber - 1];
    if (pt && f.moveNumber <= 40) {
      const line = lineOf(pt.x, pt.y, n);
      if (line <= 3) p.thirdLine++; else p.fourthLine++;
    }
  }
  for (const p of Object.values(players)) {
    p.avgLoss = p.moves ? Math.round((p.avgLoss / p.moves) * 100) / 100 : 0;
    p.topMatch = p.moves ? Math.round((p.topMatch / p.moves) * 100) / 100 : 0;
    p.worst = p.worst.sort((a, b) => b.points - a.points).slice(0, 3);
  }

  const phases: GameSummary['phases'] = [];
  turns.forEach((t, k) => {
    const ph = phaseOf(k, t.ownership);
    const last = phases[phases.length - 1];
    // Phases only move forward; a brief relapse does not reopen the opening.
    const order = { opening: 0, middle: 1, endgame: 2 };
    const bal = { B: balance(t.ownership, 'B'), W: balance(t.ownership, 'W') };
    if (!last || order[ph] > order[last.phase]) phases.push({ phase: ph, from: k, to: k, lead: t.rootInfo.scoreLead, balance: bal });
    else { last.to = k; last.lead = t.rootInfo.scoreLead; last.balance = bal; }
  });

  const turning = facts
    .filter(f => f.loss.points >= 3)
    .sort((a, b) => b.loss.points - a.loss.points)
    .slice(0, 4)
    .map(f => {
      const lb = turns[f.moveNumber - 1].rootInfo.scoreLead, la = turns[f.moveNumber].rootInfo.scoreLead;
      return { move: f.moveNumber, color: f.color, points: f.loss.points, swing: `${fmtLead(lb)} → ${fmtLead(la)}` };
    })
    .sort((a, b) => a.move - b.move);

  const last = turns[turns.length - 1];
  return {
    phases, players, turning,
    final: { lead: last.rootInfo.scoreLead, blackBalance: balance(last.ownership, 'B'), whiteBalance: balance(last.ownership, 'W') },
  };
}

function emptyStats(): PlayerStats {
  return { moves: 0, avgLoss: 0, topMatch: 0, mistakes: 0, worst: [], thirdLine: 0, fourthLine: 0 };
}

export function fmtLead(v: number): string {
  if (Math.abs(v) < 0.5) return '均势';
  return (v > 0 ? '黑' : '白') + '领先 ' + Math.abs(v).toFixed(1) + ' 目';
}
