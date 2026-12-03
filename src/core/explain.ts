// Commentary (zh) in the way human commentators write it: name the move by its shape
// ("黑79挖"), give a verdict grounded in direction / size / severity ("欠佳""略显温柔""见小"),
// say what should have been played and why, what happened instead, and show the line as a
// reference diagram. Numbers only back the words up. Every sentence is rendered from a fact.
// No coordinates: like a printed diagram, the AI's move is point A and the opponent's reply
// point B (both marked on the board); variation moves are referred to by their numbers.
import { pvSteps, type Facts, type GroupFact, type Grade, type Reason, type Step } from './facts.ts';
import { fmtLead, type GameSummary, type Phase, type PlayerStats, type Term } from './concepts.ts';
import { isAggressive, isPassive } from './shape.ts';
import type { Board, Color } from './board.ts';

export const GRADE_LABEL: Record<Grade, string> = {
  good: '好棋',
  inaccuracy: '小亏',
  mistake: '疑问手',
  blunder: '恶手',
  losing: '败着',
};

export const PHASE_LABEL: Record<Phase, string> = { opening: '布局', middle: '中盘', endgame: '官子' };

const C = { B: '黑', W: '白' } as const;
const other = (c: Color): Color => (c === 'B' ? 'W' : 'B');

function cheb(a: string, b: string, n = 19): number | null {
  const p = (s: string) => (s && s !== 'pass' ? { x: 'ABCDEFGHJKLMNOPQRSTUVWXYZ'.indexOf(s[0]), y: n - Number(s.slice(1)) } : null);
  const A = p(a), B = p(b);
  return A && B ? Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y)) : null;
}

/** How safe a group is, in words (from its ownership, -1..1). */
function safety(v: number): string {
  if (v >= 0.75) return '安定';
  if (v >= 0.4) return '尚可';
  if (v >= 0) return '偏薄';
  if (v >= -0.5) return '危险';
  return '被吃';
}

function groupChange(g: GroupFact, color: string): string {
  const a = safety(g.before), b = safety(g.after);
  const name = `${g.region}的${color}棋`;
  if (g.change === 'died') return `${name}被吃`;
  if (g.change === 'lived') return `${name}活了`;
  return a === b ? `${name}${g.change === 'weakened' ? '变薄' : '变厚'}` : `${name}由${a}变得${b}`;
}

/** How the move is named: the opening term or the shape verb. */
function moveName(f: Facts): string {
  for (const t of f.terms) {
    if (t.code === 'corner_point') return '占' + t.name;
    if (t.code === 'approach') return '挂角';
    if (t.code === 'enclosure') return '守角';
    if (t.code === 'invade_33') return '点三三';
  }
  return f.verbs.played ?? '';
}

export function title(f: Facts): string {
  return `${C[f.color]}${f.moveNumber}${moveName(f)}`;
}

export function headline(f: Facts): string {
  return `${title(f)} · ${GRADE_LABEL[f.loss.grade]}`;
}

// ---------- judging the move in commentators' words ----------

type Judgement = { word: string; overplay: boolean; soft: boolean; small: boolean; direction: boolean; slack: boolean };

function judge(f: Facts): Judgement {
  const bestDist = cheb(f.move, f.best.move) ?? 0;
  const replyLocal = !!f.reply && f.reply.distance !== null && f.reply.distance <= 2;
  const replyFar = !!f.reply && f.reply.distance !== null && f.reply.distance > 3;
  const selfHit = f.groups.some(g => g.owner === 'self' && (g.change === 'died' || g.change === 'weakened'));
  const lossy = f.loss.points >= 1;
  const overplay = lossy && isAggressive(f.verbs.played) && replyLocal && (selfHit || f.loss.points >= 3);
  const soft = lossy && !overplay && bestDist <= 2 && isAggressive(f.verbs.best) && isPassive(f.verbs.played);
  const small = lossy && bestDist >= 6 && (f.ownBefore ?? 0) >= 0.3;
  const direction = lossy && bestDist >= 6 && !small && f.loss.points >= 2;
  const slack = lossy && replyFar && !small && !direction;
  const tesuji = f.terms.some(t => t.code === 'tesuji');

  let word = '';
  switch (f.loss.grade) {
    case 'good':
      if (tesuji) word = '妙手！';
      else if (f.best.same && (f.verbs.played === '粘' || f.verbs.played === '退' || f.verbs.played === '立')) word = '是本手。';
      break;
    case 'inaccuracy':
      word = slack ? '稍缓。' : soft ? '略显温柔。' : '稍有亏损。';
      break;
    case 'mistake':
      word = overplay ? '过分了。' : soft ? '略显温柔。' : small ? '见小。' : direction ? '方向有问题。' : slack ? '是缓手。' : '欠佳。';
      break;
    case 'blunder':
      word = overplay ? '过于强硬，是恶手。' : (small || direction) ? '方向错误，是恶手。' : '是恶手。';
      break;
    case 'losing':
      word = '成为败着。';
      break;
  }
  return { word, overplay, soft, small, direction, slack };
}

/** Why the AI's move: what it does for the groups around it, or what it takes. */
function purpose(f: Facts, j: Judgement): string {
  const vital = f.terms.find(t => t.code === 'vital_point' && t.move === f.best.move) as Extract<Term, { code: 'vital_point' }> | undefined;
  if (vital) return vital.side === 'self' ? `，先补强${vital.group}` : `，攻击${vital.group}，这里是急所`;
  if (f.terms.some(t => t.code === 'big_point' && t.move === f.best.move)) return '，抢占大场';
  if (j.small) return '，脱先抢更大的地方';
  if (j.soft) return '，更为严厉';
  return '';
}

/** "黑1扳，白2长，黑3……": the numbers are shown on the board, so no coordinates. */
export function stepsText(steps: Step[]): string {
  return steps.slice(0, 6)
    .map(s => `${C[s.color]}${s.num}${s.verb && s.verb !== '停一手' ? s.verb : (s.verb ?? '')}`)
    .join('，') + (steps.length ? '……' : '');
}

/** Board label of the opponent's reply: B, or A when it falls on the AI's point (only one mark is drawn). */
function replyLabel(f: Facts): string {
  return f.reply && !f.best.same && f.reply.move === f.best.move ? 'A' : 'B';
}

export type Para = { text: string; reason: Reason | null; kind: 'verdict' | 'should' | 'actual' | 'term' };

export type Commentary = {
  title: string;
  paras: Para[];
  refBest: string;     // 参考图 text for the AI's line ('' if none)
  refReply: string;    // the opponent's punishing line
  data: string;        // the numbers, kept short
};

/** `before`/`after`: the boards around the move (for the reference diagrams). */
export function commentary(f: Facts, before: Board, after: Board): Commentary {
  const j = judge(f);
  const me = C[f.color], opp = C[other(f.color)];
  const paras: Para[] = [];

  paras.push({ text: `${title(f)}${j.word ? '，' + j.word : '。'}`, reason: f.reasons[0] ?? null, kind: 'verdict' });

  if (!f.best.same && f.loss.points >= 1) {
    paras.push({ text: `应该在 A 位${f.verbs.best ?? '下'}${purpose(f, j)}。`, reason: null, kind: 'should' });
  }

  // What the move led to.
  if (f.loss.points >= 1) {
    const replyName = f.reply ? `${opp}棋${f.verbs.reply ? '一' + f.verbs.reply : '应在 ' + replyLabel(f) + ' 位'}` : '';
    for (const r of f.reasons) {
      let t = '';
      if (r.code === 'group_danger' || r.code === 'let_live') {
        const g = f.groups.find(x => x.id === r.ref)!;
        t = `${replyName ? '实战' + replyName + '之后，' : ''}${groupChange(g, g.owner === 'self' ? me : opp)}。`;
      } else if (r.code === 'area_lost') {
        const a = f.areas.find(x => x.id === r.ref)!;
        t = `${a.region}的形势因此倒向${opp}方。`;
      } else if (r.code === 'refuted' && f.reply) {
        t = isAggressive(f.verbs.reply)
          ? `${opp}棋在 ${replyLabel(f)} 位${f.verbs.reply}，是严厉的手段。`
          : `${opp}棋只需在 ${replyLabel(f)} 位${f.verbs.reply ?? '应一手'}，就是${opp}好下。`;
      } else if (r.code === 'self_atari') {
        t = `这手让自己只剩一口气。`;
      } else if (r.code === 'redundant') {
        t = `这里本来已经基本是${me}的地盘，这一手有重复之嫌。`;
      } else if ((r.code === 'slack' || r.code === 'bigger_elsewhere') && f.reply && !j.small && !j.direction) {
        t = `${opp}棋得以脱先，抢到 ${replyLabel(f)} 位。`;
      }
      if (t && !paras.some(p => p.text === t)) paras.push({ text: t, reason: r, kind: 'actual' });
    }
  }

  // Go terms that deserve a sentence.
  for (const t of f.terms) {
    let s = '';
    switch (t.code) {
      case 'tesuji': s = f.tactics.captured ? `手筋，一举吃掉 ${f.tactics.captured} 子。` : '这是不容易想到的手筋。'; break;
      case 'vulgar': s = '这个打吃只是帮对方补强，属于俗手。'; break;
      case 'invasion': s = j.overplay || f.loss.points >= 3 ? `打入${opp}的势力范围，但过于勉强。` : `打入${opp}的势力范围。`; break;
      case 'reduction': s = `从外围侵消${opp}的模样。`; break;
      case 'solid': s = `补强了${t.group}，是稳健的本手。`; break;
      case 'big_point': if (t.move === f.move) s = '抢占大场。'; break;
      case 'ko_threat': s = '这是在别处找劫材。'; break;
      case 'ko_resolve': s = '消劫。'; break;
      case 'sente': s = '这是先手。'; break;
      case 'gote': s = f.loss.grade === 'good' && f.reply ? `这手落了后手，${opp}棋可以抢到 ${replyLabel(f)} 位。` : ''; break;
    }
    if (s && !paras.some(p => p.text === s)) paras.push({ text: s, reason: null, kind: 'term' });
  }

  const refBest = !f.best.same && f.loss.points >= 1 && f.best.pv.length ? '参考图：' + stepsText(pvSteps(before, f.best.pv, f.color)) : '';
  const refReply = f.reply && f.loss.grade !== 'good' && f.reply.pv.length
    ? '实战变化：' + stepsText(pvSteps(after, f.reply.pv, other(f.color))) : '';

  const data = f.loss.grade === 'good'
    ? (f.best.same ? '与 AI 首选一致' : '与 AI 首选（A 位）相差不到半目')
    : `亏约 ${f.loss.points.toFixed(1)} 目` + (f.loss.winrate >= 1 ? ` · 胜率 −${f.loss.winrate.toFixed(0)}%` : '');

  return { title: title(f), paras, refBest, refReply, data };
}

export function termTags(f: Facts): string[] {
  const out: string[] = [];
  for (const t of f.terms) {
    const tag = t.code === 'phase' ? PHASE_LABEL[t.phase]
      : t.code === 'invasion' ? '打入' : t.code === 'reduction' ? '侵消' : t.code === 'solid' ? '本手'
      : t.code === 'vulgar' ? '俗手' : t.code === 'tesuji' ? '手筋' : t.code === 'ko_take' ? '提劫'
      : t.code === 'ko_threat' ? '劫材' : t.code === 'big_point' && t.move === f.move ? '大场'
      : t.code === 'sente' ? '先手' : t.code === 'gote' ? '后手' : '';
    if (tag) out.push(tag);
  }
  return out;
}

/** Plain text for SGF comments. */
export function explain(f: Facts, before: Board, after: Board): string {
  const c = commentary(f, before, after);
  return [...c.paras.map(p => p.text), c.refBest, c.refReply, `（${c.data}）`].filter(Boolean).join('\n');
}

// ---------- the whole game ----------

/** Localize the recorded SGF result independently of the engine's position estimate. */
export function formatSgfResult(value?: string): string {
  const result = value?.trim();
  if (!result) return '棋谱未记录赛果';
  const normalized = result.toLowerCase();
  if (normalized === '?') return '赛果未知';
  if (normalized === '0' || normalized === 'draw' || normalized === 'jigo') return '和棋';
  if (normalized === 'void') return '对局无结果';

  const win = /^([bw])\s*\+\s*(.*)$/.exec(normalized);
  if (!win) return result;
  const side = win[1] === 'b' ? '黑' : '白';
  const opponent = win[1] === 'b' ? '白' : '黑';
  const reason = win[2];
  if (!reason) return `${side}胜`;
  if (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(reason)) return `${side}胜 ${Number(reason)} 目`;
  if (reason === 'r' || reason === 'resign') return `${side}胜（${opponent}方认输）`;
  if (reason === 't' || reason === 'time') return `${side}胜（${opponent}方超时）`;
  if (reason === 'f' || reason === 'forfeit') return `${side}胜（${opponent}方弃权）`;
  return result;
}

function style(p: PlayerStats): string {
  if (p.thirdLine + p.fourthLine < 6) return '';
  if (p.thirdLine > p.fourthLine * 1.3) return '布局偏重实地';
  if (p.fourthLine > p.thirdLine * 1.3) return '布局偏重外势';
  return '布局实地与外势兼顾';
}

/** 整盘总评, in phases, the way a review is written. */
export function summaryLines(sum: GameSummary, names: Record<Color, string>, facts: Facts[]): { title: string; text: string }[] {
  const out: { title: string; text: string }[] = [];
  for (const p of sum.phases) {
    const db = p.balance.B, dw = p.balance.W;
    const dSecure = db.secure - dw.secure, dPot = db.potential - dw.potential;
    const trade = dSecure <= -5 && dPot >= 5 ? '黑取外势、白取实地，'
      : dSecure >= 5 && dPot <= -5 ? '黑取实地、白取外势，' : '';
    out.push({
      title: `${PHASE_LABEL[p.phase]}（第 ${Math.max(1, p.from)}–${p.to} 手）`,
      text: `${trade}结束时${fmtLead(p.lead)}。`,
    });
  }
  if (sum.turning.length) {
    const byMove = new Map(facts.map(f => [f.moveNumber, f]));
    out.push({
      title: '转折点',
      text: sum.turning.map(t => {
        const f = byMove.get(t.move);
        return `${f ? title(f) : C[t.color] + t.move}，亏约 ${t.points.toFixed(1)} 目，${t.swing}`;
      }).join('；') + '。',
    });
  }
  for (const c of ['B', 'W'] as const) {
    const p = sum.players[c];
    if (!p.moves) continue;
    const bits = [style(p), `平均每手亏 ${p.avgLoss.toFixed(2)} 目`, `与 AI 一致 ${Math.round(p.topMatch * 100)}%`, `疑问手以上 ${p.mistakes} 手`]
      .filter(Boolean);
    out.push({ title: `${C[c]}方 · ${names[c]}`, text: bits.join('，') + '。' });
  }
  const fb = sum.final.blackBalance, fw = sum.final.whiteBalance;
  out.push({
    title: '末手局势估计',
    text: `${fmtLead(sum.final.lead)}。黑方确定地约 ${fb.secure} 目、外势 ${fb.potential}；白方确定地约 ${fw.secure} 目、外势 ${fw.potential}。`,
  });
  return out;
}
