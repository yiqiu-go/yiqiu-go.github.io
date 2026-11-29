// The AI's top choices for the next move, each with what it is for. Every candidate is treated as
// if it had been played: the same facts as for a real move (groups, areas, shape, terms), taken
// from KataGo's per-candidate ownership, then said in a few words.
import { Board, fromGtp, other, type Color } from './board.ts';
import type { TurnResult } from './analysis.ts';
import { extractMove, pvSteps, regionName, type Facts, type Replay } from './facts.ts';
import { termTags } from './explain.ts';
import type { SgfGame } from './sgf.ts';

const C = { B: '黑', W: '白' } as const;

export type Candidate = {
  rank: number;              // 1, 2, 3 …
  move: string;              // GTP
  idx: number | null;        // board index (null = pass)
  color: Color;
  gap: number;               // points behind the AI's first choice, for the player to move
  winrate: number;           // for the player to move, 0..1
  pv: string[];
  facts: Facts;
  name: string;              // 「右上角挂角」
  tags: string[];            // 大场、急所、先手 …
  why: string[];             // what it does, in a few short phrases
  line: string;              // 参考图 text
};

/** Up to `max` candidates from a final analysis of position `at` that carries per-move ownership. */
export function candidates(g: SgfGame, r: Replay, at: number, root: TurnResult, max = 3): Candidate[] {
  const n = g.size;
  const color: Color = root.rootInfo.currentPlayer;
  const s = color === 'B' ? 1 : -1;
  const infos = root.moveInfos.filter(m => m.ownership)
    .sort((a, b) => a.order - b.order).slice(0, max);
  if (!infos.length) return [];
  const top = infos[0];
  const before = r.boards[at];
  return infos.flatMap((mi, k) => {
    const p = mi.move.toLowerCase() === 'pass' ? null : fromGtp(mi.move, n);
    const after = before.clone();
    const caps = after.play(p, color);
    if (caps === null) return [];
    // As if the candidate had been played: a one-move continuation of the game up to `at`.
    const g2: SgfGame = { ...g, moves: g.moves.slice(0, at).concat({ color, point: p }) };
    const r2: Replay = { boards: r.boards.slice(0, at + 1).concat(after), captured: r.captured.slice(0, at + 1).concat([caps]) };
    const reply = mi.pv.length > 1
      ? [{ ...mi, move: mi.pv[1], order: 0, prior: 0, pv: mi.pv.slice(1) }] : [];
    const ta: TurnResult = {
      turnNumber: at + 1,
      rootInfo: { winrate: mi.winrate, scoreLead: mi.scoreLead, visits: mi.visits, currentPlayer: other(color) },
      moveInfos: reply, ownership: mi.ownership!,
    };
    const f = extractMove(g2, r2, at + 1, root, ta);
    const idx = p ? p.y * n + p.x : null;
    const where = p ? regionName(p.x, p.y, n) : '';
    const opening = openingName(f);
    const verb = f.verbs.played ?? opening;
    return [{
      rank: k + 1, move: mi.move, idx, color,
      gap: Math.max(0, Math.round(s * (top.scoreLead - mi.scoreLead) * 10) / 10),
      winrate: color === 'B' ? mi.winrate : 1 - mi.winrate,
      pv: mi.pv, facts: f,
      name: p ? `${where}${verb ?? '落子'}` : '停一手',
      // A corner move in the opening is not an invasion or a reduction, whatever ownership says.
      tags: termTags(f).filter(t => !['布局', '中盘', '官子'].includes(t) && !(opening && (t === '侵消' || t === '打入'))),
      why: reasons(f, color, k === 0),
      line: '参考图：' + lineText(before, mi.pv, color),
    }];
  });
}

/** Opening moves have no shape verb: name them as a player would (星位, 挂角, 守角 …). */
function openingName(f: Facts): string | null {
  for (const t of f.terms) {
    if (t.code === 'corner_point') return t.name;
    if (t.code === 'approach') return '挂角';
    if (t.code === 'enclosure') return '守角';
    if (t.code === 'invade_33') return '点三三';
  }
  return null;
}

/** 参考图 text; a step with no shape verb (an opening move) is named by where it goes. */
function lineText(b: Board, pv: string[], color: Color): string {
  const steps = pvSteps(b, pv, color).slice(0, 6);
  const at = (mv: string) => { const p = fromGtp(mv, b.size); return p ? regionName(p.x, p.y, b.size) : '停一手'; };
  return steps.map(st => `${C[st.color]}${st.num}${st.verb && st.verb !== '停一手' ? st.verb : at(st.move)}`).join('，')
    + (steps.length ? '……' : '');
}

/** What the move does, from its facts: groups saved or attacked, territory gained, stones taken. */
function reasons(f: Facts, color: Color, first: boolean): string[] {
  const me = C[color], opp = C[other(color)];
  const out: string[] = [];
  if (f.tactics.captured) out.push(`提掉${f.tactics.captured}子`);
  else if (f.tactics.atari.length) out.push('打吃');
  for (const g of f.groups.slice(0, 2)) {
    const who = g.owner === 'self' ? me : opp;
    out.push(
      g.change === 'lived' ? `${g.region}的${who}棋做活` :
      g.change === 'strengthened' ? (g.owner === 'self' ? `补强${g.region}的${who}棋` : `${g.region}的${who}棋变厚`) :
      g.change === 'died' ? (g.owner === 'opponent' ? `吃掉${g.region}的${who}棋` : `${g.region}的${who}棋被吃`) :
      g.owner === 'opponent' ? `攻击${g.region}的${who}棋` : `${g.region}的${who}棋变薄`);
  }
  const gain = f.areas.filter(a => a.points > 0).sort((a, b) => b.points - a.points)[0];
  if (gain) out.push(`${gain.region}多出约 ${Math.round(gain.points)} 目`);
  const give = f.areas.filter(a => a.points < 0).sort((a, b) => a.points - b.points)[0];
  if (give && out.length) out.push(`代价是${give.region}让出约 ${Math.round(-give.points)} 目`);
  if (!out.length) out.push(first ? '没有局部得失，全局评价最好' : '没有明显得失，只是比首选稍缓');
  return out.slice(0, 3);
}
