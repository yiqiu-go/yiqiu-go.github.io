// What the commentary model reads for one move: the system prompt, the marked board and the facts.
// The app and the promo recorder build it with this same code.
import type { Board } from './board.ts';
import type { Facts } from './facts.ts';
import { boardText, moveContext, moveInput, type MoveInput } from './prompt.ts';

/** The system prompt the commentary model expects. */
export const MODEL_SYSTEM =
  '你是围棋讲解员。根据给出的盘面和 KataGo 事实，为这一手写中文讲解：先点名动作和评价，' +
  '再说应该怎么下、为什么、实战的后果。不说坐标，用 A 位、B 位和棋形关系指代位置；' +
  '每个判断句末用方括号标出依据的事实编号。';

export type Row = { input: MoveInput; board: string };

/** The facts and the marked board for move k. `all[k-1]` = facts of move k (for the context). */
export function moveRow(
  f: Facts, before: Board, after: Board, leadBefore: number, leadAfter: number,
  all: (Facts | undefined)[], k: number,
): Row {
  const input = moveInput(f, before, after, leadBefore, leadAfter);
  input.context = moveContext(all, k);
  const marks: Record<string, string> = { [f.move]: f.color === 'B' ? '@' : '#' };
  if (!f.best.same) marks[f.best.move] = 'A';
  if (f.reply && f.reply.move !== f.best.move) marks[f.reply.move] = 'B';
  return { input, board: boardText(before, marks) };   // before the move; @/# the move, A AI, B reply
}

/** The board, then the facts as compact JSON. */
export function userText(row: Row): string {
  return `盘面（落子前）：\n${row.board}\n\n事实：\n${JSON.stringify(row.input)}`;
}

export function modelMessages(row: Row): { role: 'system' | 'user'; content: string }[] {
  return [{ role: 'system', content: MODEL_SYSTEM }, { role: 'user', content: userText(row) }];
}
