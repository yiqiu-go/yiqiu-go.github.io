// One resident KataGo, inside Tauri or (during development) through the Vite bridge.
// Both transports deliver the same lines: "o:<stdout>", "e:<stderr>", "x:<exit code>".
import { invoke, Channel } from '@tauri-apps/api/core';

export const inTauri = '__TAURI_INTERNALS__' in window;

export type EngineState = 'starting' | 'tuning' | 'ready' | 'dead';

type Handler = (msg: any) => void;

export class Engine {
  state: EngineState = 'starting';
  error = '';
  onState: (s: EngineState) => void = () => {};
  private handlers = new Map<string, Handler>();
  private tail: string[] = [];
  private session = 0;
  private devAbort: AbortController | null = null;

  async start(): Promise<void> {
    const id = ++this.session;
    this.handlers.clear();
    this.tail = [];
    this.setState('starting');
    const onLine = (line: string) => { if (id === this.session) this.line(line); };
    if (inTauri) {
      const ch = new Channel<string>();
      ch.onmessage = onLine;
      await invoke('engine_start', { onEvent: ch });
    } else {
      this.devAbort?.abort();
      const ctl = new AbortController();
      this.devAbort = ctl;
      const res = await fetch('/api/engine/events', { signal: ctl.signal });
      readLines(res, onLine).catch(() => { if (!ctl.signal.aborted && id === this.session) this.line('x:-1'); });
    }
  }

  /** Send a query; `onMsg` gets every reply carrying its id (partial and final). */
  query(q: { id: string } & Record<string, unknown>, onMsg: Handler): void {
    this.handlers.set(q.id, onMsg);
    this.send(q);
  }

  terminate(id: string): void {
    if (!this.handlers.delete(id)) return;
    this.send({ id: 'stop-' + id, action: 'terminate', terminateId: id });
  }

  private send(obj: object): void {
    const line = JSON.stringify(obj);
    if (inTauri) invoke('engine_send', { line }).catch(e => this.die(String(e)));
    else fetch('/api/engine/send', { method: 'POST', body: line }).catch(e => this.die(String(e)));
  }

  private line(line: string): void {
    const kind = line[0], body = line.slice(2);
    if (kind === 'e') {
      this.tail.push(body);
      if (this.tail.length > 30) this.tail.shift();
      if (/tuning/i.test(body) && this.state === 'starting') this.setState('tuning');
      if (/ready to begin handling requests/i.test(body)) this.setState('ready');
      return;
    }
    if (kind === 'x') { this.die(friendly(this.tail)); return; }
    let msg: any;
    try { msg = JSON.parse(body); } catch { return; }
    if (this.state !== 'ready') this.setState('ready');
    const h = msg.id && this.handlers.get(msg.id);
    if (h) h(msg);
  }

  private die(reason: string): void {
    this.error = reason;
    this.setState('dead');
  }

  private setState(s: EngineState): void {
    if (this.state === s) return;
    this.state = s;
    this.onState(s);
  }
}

async function readLines(res: Response, onLine: (l: string) => void): Promise<void> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      onLine(buf.slice(0, i).replace(/\r$/, ''));
      buf = buf.slice(i + 1);
    }
  }
}

function friendly(tail: string[]): string {
  const text = tail.join('\n');
  if (/opencl|cl_|platform|device/i.test(text)) {
    return '显卡计算（OpenCL）启动失败。请更新显卡驱动后重启软件。\n\n' + tail.slice(-6).join('\n');
  }
  return 'KataGo 意外退出，请重启软件。\n\n' + tail.slice(-8).join('\n');
}
