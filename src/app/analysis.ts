// Analysis of one game on the resident engine:
//   · the move being viewed is analyzed at once (high priority, live partial results);
//   · the rest of the game fills in behind it (low priority), so the graph and mistake list grow;
//   · after an edit (a move played or taken back) the finished positions before it are kept;
//   · the AI's candidates for the next move come with per-move ownership (what each would gain),
//     from the move-first query or, for positions finished in the background, one small query.
import { gameQuery, type TurnResult } from '../core/analysis.ts';
import type { SgfGame } from '../core/sgf.ts';
import type { Engine } from './engine.ts';

export type Slot = { result: TurnResult; final: boolean };

let gen = 0;

export class GameAnalysis {
  readonly turns: (Slot | undefined)[];
  readonly cands: (TurnResult | undefined)[] = [];   // final results carrying per-move ownership
  private asked = new Set<number>();
  private bgId: string;
  private fgId = '';
  private fgSeq = 0;
  private stopped = false;

  constructor(
    private engine: Engine,
    private game: SgfGame,
    private visits: number,
    private onUpdate: (turn: number, final: boolean) => void,
    seed: (Slot | undefined)[] = [],
  ) {
    this.turns = new Array(game.moves.length + 1);
    seed.forEach((s, t) => { if (s?.final && t < this.turns.length) this.turns[t] = s; });
    this.bgId = `bg${++gen}`;
    const missing = [...this.turns.keys()].filter(t => !this.turns[t]?.final);
    const all = gameQuery(game, visits) as Record<string, unknown>;
    if (missing.length) engine.query({ ...all, id: this.bgId, priority: 0, analyzeTurns: missing }, msg => this.take(msg));
  }

  get finals(): number {
    return this.turns.reduce((a, s) => a + (s?.final ? 1 : 0), 0);
  }

  /** Make sure the positions around move `at` are analyzed first, with live updates. */
  focus(at: number): void {
    if (this.stopped) return;
    const need = [at - 1, at].filter(t => t >= 0 && t < this.turns.length && !this.turns[t]?.final);
    if (this.fgId) this.engine.terminate(this.fgId);
    this.fgId = '';
    if (!need.length) return;
    this.fgId = `${this.bgId}-fg${++this.fgSeq}`;
    const q = gameQuery(this.game, this.visits) as Record<string, unknown>;
    this.engine.query(
      { ...q, id: this.fgId, analyzeTurns: need, priority: 100, reportDuringSearchEvery: 0.25, includeMovesOwnership: true },
      msg => this.take(msg),
    );
  }

  /** Position `at` analyzed with per-move ownership, or null (then asked for, once). */
  candidates(at: number): TurnResult | null {
    if (this.cands[at]) return this.cands[at]!;
    if (this.stopped || !this.turns[at]?.final || this.asked.has(at)) return null;
    this.asked.add(at);
    const q = gameQuery(this.game, this.visits) as Record<string, unknown>;
    this.engine.query({ ...q, id: `${this.bgId}-c${at}`, analyzeTurns: [at], priority: 50, includeMovesOwnership: true },
      msg => this.take(msg));
    return null;
  }

  stop(): void {
    this.stopped = true;
    this.engine.terminate(this.bgId);
    if (this.fgId) this.engine.terminate(this.fgId);
  }

  private take(msg: any): void {
    if (this.stopped || msg.error || typeof msg.turnNumber !== 'number' || !msg.rootInfo) return;
    const t = msg.turnNumber as number;
    const final = msg.isDuringSearch === false;
    if (final && msg.moveInfos?.[0]?.ownership && !this.cands[t]) {
      this.cands[t] = msg as TurnResult;
      if (this.turns[t]?.final) { this.onUpdate(t, true); return; }
    }
    const cur = this.turns[t];
    if (cur?.final) return;                              // never replace a finished result
    if (!final && cur && cur.result.rootInfo.visits > msg.rootInfo.visits) return;
    this.turns[t] = { result: msg as TurnResult, final };
    this.onUpdate(t, final);
  }
}
