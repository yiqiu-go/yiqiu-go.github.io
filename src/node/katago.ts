// Node transport for the KataGo analysis engine (CLI and the dev server bridge).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { TurnCollector, type TurnResult } from '../core/analysis.ts';

export type EngineOptions = {
  exe: string;
  model: string;
  config: string;
  onProgress?: (done: number, total: number) => void;
};

export type Session = { send: (line: string) => void; close: () => void; kill: () => void };

/** Start a long-running KataGo analysis process; queries are sent one JSON line at a time.
 *  `overrides` are KataGo config overrides, e.g. ['cudaDeviceToUse=3'] to pin a GPU. */
export function startKatago(
  opt: { exe: string; model: string; config: string; overrides?: string[] },
  onLine: (kind: 'o' | 'e', line: string) => void,
  onExit: (code: number | null) => void,
): Session {
  const args = ['analysis', '-config', opt.config, '-model', opt.model];
  if (opt.overrides?.length) args.push('-override-config', opt.overrides.join(','));
  const proc = spawn(opt.exe, args, { windowsHide: true });
  createInterface({ input: proc.stdout }).on('line', l => onLine('o', l));
  createInterface({ input: proc.stderr }).on('line', l => onLine('e', l));
  proc.on('error', err => { onLine('e', String(err)); onExit(-1); });
  proc.on('exit', code => onExit(code));
  proc.stdin.on('error', () => { /* surfaced through 'exit' */ });
  return {
    send: line => { proc.stdin.write(line.trim() + '\n'); },
    close: () => proc.stdin.end(),     // KataGo finishes pending queries, then exits
    kill: () => proc.kill(),
  };
}

/** Analyze a whole game with one query (CLI). */
export function analyzeGame(query: object & { analyzeTurns: number[] }, opt: EngineOptions): Promise<TurnResult[]> {
  return new Promise((resolve, reject) => {
    const col = new TurnCollector(query.analyzeTurns.length);
    const tail: string[] = [];
    let settled = false;
    const s = startKatago(opt, (kind, line) => {
      if (settled) return;
      if (kind === 'e') { tail.push(line); if (tail.length > 40) tail.shift(); return; }
      const err = col.feed(line);
      if (err) { settled = true; s.kill(); reject(new Error('KataGo: ' + err)); return; }
      opt.onProgress?.(col.done, col.total);
      if (col.complete()) { settled = true; s.kill(); resolve(col.results()); }
    }, code => {
      if (settled) return;
      settled = true;
      reject(new Error(`KataGo exited (code ${code}) before finishing.\n` + tail.join('\n')));
    });
    s.send(JSON.stringify(query));
    s.close();
  });
}

/**
 * A resident KataGo for batch work: the network is loaded once and any number of queries are
 * answered in turn (each query's replies are routed by id). One worker per GPU on a server.
 */
export class KataGoWorker {
  private session: Session;
  private jobs = new Map<string, { col: TurnCollector; resolve: (r: TurnResult[]) => void; reject: (e: Error) => void }>();
  private seq = 0;
  private tail: string[] = [];
  private dead: Error | null = null;

  readonly name: string;

  constructor(opt: { exe: string; model: string; config: string; overrides?: string[] }, name = 'katago') {
    this.name = name;
    this.session = startKatago(opt, (kind, line) => this.line(kind, line), code => {
      this.dead = new Error(`${this.name} exited (code ${code}).\n` + this.tail.join('\n'));
      for (const j of this.jobs.values()) j.reject(this.dead);
      this.jobs.clear();
    });
  }

  analyze(query: Record<string, unknown> & { analyzeTurns: number[] }): Promise<TurnResult[]> {
    if (this.dead) return Promise.reject(this.dead);
    const id = `${this.name}-${++this.seq}`;
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { col: new TurnCollector(query.analyzeTurns.length), resolve, reject });
      this.session.send(JSON.stringify({ ...query, id }));
    });
  }

  close(): void {
    this.session.close();
  }

  private line(kind: 'o' | 'e', line: string): void {
    if (kind === 'e') { this.tail.push(line); if (this.tail.length > 40) this.tail.shift(); return; }
    let id: string | undefined;
    try { id = JSON.parse(line).id; } catch { return; }
    const job = id ? this.jobs.get(id) : undefined;
    if (!job) return;
    const err = job.col.feed(line);
    if (err) { this.jobs.delete(id!); job.reject(new Error('KataGo: ' + err)); return; }
    if (job.col.complete()) { this.jobs.delete(id!); job.resolve(job.col.results()); }
  }
}
