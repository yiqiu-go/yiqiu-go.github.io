// What the commentary model reads for one move: the facts, numbered so every sentence it
// writes can cite them, and nothing it would have to work out on the board by itself.
import type { Board, Color } from './board.ts';
import { pvSteps, type Facts } from './facts.ts';
import { fmtLead, type Term } from './concepts.ts';
import { GRADE_LABEL, PHASE_LABEL, title } from './explain.ts';

const C = { B: '黑', W: '白' } as const;

function safety(v: number): string {
  if (v >= 0.75) return '安定';
  if (v >= 0.4) return '尚可';
  if (v >= 0) return '偏薄';
  if (v >= -0.5) return '危险';
  return '被吃';
}

export type MoveInput = {
  move: { n: number; color: string; coord: string; name: string; phase: string };
  eval: { before: string; after: string; loss: number; grade: string; winrateDrop: number; aiFirstChoice: boolean };
  best: { id: 'b'; coord: string; verb: string | null; line: string[] } | null;
  reply: { id: 'r'; coord: string; verb: string | null; distance: number | null; line: string[] } | null;
  groups: { id: string; side: string; region: string; stones: number; anchor: string; before: string; after: string; change: string }[];
  areas: { id: string; region: string; swing: number }[];
  terms: { id: string; term: string; detail: string }[];
  tactics: { captured: number; atari: string[]; selfAtari: boolean };
  context?: Context;
};

/** The moves around this one, so commentary can say 「白78挖进来之后」 or 「黑79没有打」. */
export type Context = {
  prev: { name: string; grade: string } | null;
  next: { name: string; answered: 'reply' | 'best' | 'elsewhere' } | null;
};

/** `all[k-1]` = facts of move k (undefined where not analysed). */
export function moveContext(all: (Facts | undefined)[], k: number): Context {
  const f = all[k - 1], p = all[k - 2], nx = all[k];
  return {
    prev: p ? { name: title(p), grade: GRADE_LABEL[p.loss.grade] } : null,
    next: f && nx ? {
      name: title(nx),
      // Did the opponent play the punishing reply KataGo expected, or AI's best, or something else?
      answered: f.reply && nx.move === f.reply.move ? 'reply' : nx.best.same ? 'best' : 'elsewhere',
    } : null,
  };
}

function termDetail(t: Term): [string, string] | null {
  switch (t.code) {
    case 'phase': return null;
    case 'corner_point': return ['占角', t.name];
    case 'approach': return ['挂角', ''];
    case 'enclosure': return ['守角', ''];
    case 'invade_33': return ['点三三', ''];
    case 'big_point': return ['大场', t.move];
    case 'vital_point': return ['急所', `${t.move}：关系到${t.group}（${t.side === 'self' ? '己方' : '对方'}）`];
    case 'invasion': return ['打入', ''];
    case 'reduction': return ['侵消', ''];
    case 'sente': return ['先手', ''];
    case 'gote': return ['后手', ''];
    case 'solid': return ['本手', `补强${t.group}`];
    case 'vulgar': return ['俗手', `打吃 ${t.chain}`];
    case 'tesuji': return ['手筋', ''];
    case 'ko_take': return ['提劫', ''];
    case 'ko_threat': return ['找劫材', ''];
    case 'ko_resolve': return ['消劫', ''];
  }
}

const lineOf = (steps: ReturnType<typeof pvSteps>) =>
  steps.slice(0, 8).map(s => `${C[s.color]}${s.num} ${s.move}${s.verb ? ' ' + s.verb : ''}`);

/** `leadBefore`/`leadAfter`: black's score lead before and after the move. */
export function moveInput(f: Facts, before: Board, after: Board, leadBefore: number, leadAfter: number): MoveInput {
  const phase = f.terms.find(t => t.code === 'phase');
  const opp: Color = f.color === 'B' ? 'W' : 'B';
  const terms: MoveInput['terms'] = [];
  for (const t of f.terms) {
    const d = termDetail(t);
    if (d) terms.push({ id: 't' + (terms.length + 1), term: d[0], detail: d[1] });
  }
  return {
    move: {
      n: f.moveNumber, color: C[f.color], coord: f.move, name: title(f),
      phase: phase && phase.code === 'phase' ? PHASE_LABEL[phase.phase] : '',
    },
    eval: {
      before: fmtLead(leadBefore), after: fmtLead(leadAfter),
      loss: f.loss.points, grade: GRADE_LABEL[f.loss.grade], winrateDrop: f.loss.winrate, aiFirstChoice: f.best.same,
    },
    best: f.best.same ? null : {
      id: 'b', coord: f.best.move, verb: f.verbs.best, line: lineOf(pvSteps(before, f.best.pv, f.color)),
    },
    reply: f.reply ? {
      id: 'r', coord: f.reply.move, verb: f.verbs.reply, distance: f.reply.distance,
      line: lineOf(pvSteps(after, f.reply.pv, opp)),
    } : null,
    groups: f.groups.map(g => ({
      id: g.id, side: g.owner === 'self' ? '己方' : '对方', region: g.region, stones: g.stones.length,
      anchor: g.stones[0], before: safety(g.before), after: safety(g.after), change: g.change,
    })),
    areas: f.areas.map(a => ({ id: a.id, region: a.region, swing: a.points })),
    terms,
    tactics: f.tactics,
  };
}

/** Text board for a reader (the commentary model): X = black, O = white, marks for points of interest. */
export function boardText(b: Board, marks: Record<string, string> = {}): string {
  const cols = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'.slice(0, b.size);
  const rows: string[] = ['   ' + [...cols].join(' ')];
  for (let y = 0; y < b.size; y++) {
    const num = String(b.size - y).padStart(2, ' ');
    const cells: string[] = [];
    for (let x = 0; x < b.size; x++) {
      const mark = marks[cols[x] + (b.size - y)];
      const v = b.cells[y * b.size + x];
      cells.push(mark ?? (v === 1 ? 'X' : v === 2 ? 'O' : '.'));
    }
    rows.push(num + ' ' + cells.join(' ') + ' ' + num);
  }
  rows.push('   ' + [...cols].join(' '));
  return rows.join('\n');
}
