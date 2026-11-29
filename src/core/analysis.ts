// KataGo analysis protocol: types, the one-query-per-game request, and collecting the replies.
// Shared by the desktop app and the Node CLI; transport (process, HTTP, Tauri) lives elsewhere.
import { toGtp } from './board.ts';
import type { SgfGame } from './sgf.ts';

export type MoveInfo = {
  move: string;
  order: number;
  visits: number;
  winrate: number;   // black's perspective (reportAnalysisWinratesAs = BLACK)
  scoreLead: number; // black's perspective
  prior: number;
  pv: string[];
  ownership?: number[];  // with includeMovesOwnership: the position after this move
};

export type TurnResult = {
  turnNumber: number;
  rootInfo: { winrate: number; scoreLead: number; visits: number; currentPlayer: 'B' | 'W' };
  moveInfos: MoveInfo[];
  ownership: number[];   // size*size, row-major from top-left, black's perspective
  policy?: number[];     // size*size + 1 (last = pass), -1 for illegal points
};

/** The single query that analyzes every position of a game (turn 0 .. moves.length). */
export function gameQuery(g: SgfGame, maxVisits: number): object {
  return {
    id: 'game',
    boardXSize: g.size,
    boardYSize: g.size,
    komi: g.komi,
    rules: g.rules,
    initialStones: g.setup.map(s => [s.color, toGtp(s.point, g.size)]),
    moves: g.moves.map(m => [m.color, toGtp(m.point, g.size)]),
    analyzeTurns: Array.from({ length: g.moves.length + 1 }, (_, i) => i),
    maxVisits,
    includeOwnership: true,
    includePolicy: true,
  };
}

/** Feeds KataGo stdout lines; resolves once every turn has a final result. */
export class TurnCollector {
  readonly total: number;
  private turns = new Map<number, TurnResult>();

  constructor(total: number) {
    this.total = total;
  }

  get done(): number {
    return this.turns.size;
  }

  /** Returns an error message for a KataGo error line, otherwise null. */
  feed(line: string): string | null {
    let msg: any;
    try { msg = JSON.parse(line); } catch { return null; }
    if (msg.error) return String(msg.error);
    if (msg.warning || msg.isDuringSearch || typeof msg.turnNumber !== 'number') return null;
    this.turns.set(msg.turnNumber, msg as TurnResult);
    return null;
  }

  complete(): boolean {
    return this.turns.size === this.total;
  }

  results(): TurnResult[] {
    return [...this.turns.values()].sort((a, b) => a.turnNumber - b.turnNumber);
  }
}
