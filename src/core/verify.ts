// Hard checks on a commentary against the facts it was written from (a failure rejects it):
// citations exist, no coordinates, A/B only when marked on the board, the quoted loss matches,
// the grade word is not contradicted, Chinese only, advice goes to the side that moved,
// no loops, not too long.
import type { MoveInput } from './prompt.ts';

const GRADES = ['好棋', '小亏', '疑问手', '恶手', '败着'];
const MAX_LEN = 300;

const plain = (t: string) => t.replace(/\[[a-z0-9]+\]/g, '').replace(/\s+/g, '');

export function check(t: string, i: MoveInput): string[] {
  const errs: string[] = [];
  const ids = new Set(['eval', 'ctx']);
  if (i.best) ids.add('b');
  if (i.reply) ids.add('r');
  for (const g of i.groups) ids.add(g.id);
  for (const a of i.areas) ids.add(a.id);
  for (const x of i.terms) ids.add(x.id);
  for (const m of t.matchAll(/\[([a-z0-9]+)\]/g)) if (!ids.has(m[1])) errs.push(`cites missing [${m[1]}]`);
  if (!/\[[a-z0-9]+\]/.test(t)) errs.push('no citations');
  const coords = t.match(/(?<![A-Za-z])[A-HJ-T](1[0-9]|[1-9])(?![0-9])/g);
  if (coords) errs.push(`coordinates ${coords.join(',')}`);
  if (/A 位|A位/.test(t) && !i.best) errs.push('mentions A but AI chose the played move');
  if (/B 位|B位/.test(t) && !(i.reply && (!i.best || i.reply.coord !== i.best.coord))) errs.push('mentions B but no separate reply mark');
  const loss = t.match(/亏约?\s*([0-9.]+)\s*目/);
  if (loss && Math.abs(Number(loss[1]) - i.eval.loss) > 0.6) errs.push(`loss ${loss[1]} vs ${i.eval.loss}`);
  for (const gw of GRADES) {
    if (gw !== i.eval.grade && new RegExp(`[，,]\\s*(是)?${gw}`).test(t)) errs.push(`grade word ${gw} vs ${i.eval.grade}`);
  }
  const other = i.move.color === '黑' ? '白' : '黑';
  if (new RegExp(`${other}(棋)?(应该|应当|本应)`).test(t)) errs.push(`advice to ${other}, but ${i.move.color} moved`);
  const p = plain(t);
  if (/(.{8,}?)(?:.*?\1){2}/s.test(p)) errs.push('repeats itself');
  if (p.length > MAX_LEN) errs.push(`too long (${p.length})`);
  if (/[a-z]{4,}/i.test(t.replace(/\[[a-z0-9]+\]/g, '').replace(/KataGo|AI/g, ''))) errs.push('latin words');
  return errs;
}
