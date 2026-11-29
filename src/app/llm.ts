// The commentary model: llama.cpp's server running the commentary model, started by the desktop
// shell (or the Vite bridge during development) and spoken to over local HTTP, streaming.
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { inTauri } from './engine.ts';

export type LlmState = 'off' | 'loading' | 'ready' | 'error';
/** What the model takes on the graphics card: 3.43 GiB measured (Q5_K_M, 4096 context, Vulkan). */
export const NEED_MIB = 3600;
export const NEED_TEXT = '约 3.5 GB';
export type Gpu = { name: string; total_mib: number; free_mib: number | null };
type Message = { role: 'system' | 'user'; content: string };

const KEY = 'echogo.model';   // the .gguf started last, or 'off' once the user has stopped the model
const LAST = 'echogo.modelLast';   // the .gguf started last, kept while stopped (to start it again)

export class Commentator {
  state: LlmState = 'off';
  error = '';
  model = '';
  onState: (s: LlmState) => void = () => {};
  /** The memory check stopped the last start (the user may still load the model anyway). */
  blocked = false;
  /** Tokens per second of the last commentary, by llama-server's own timing; 0 if unknown. */
  speed = 0;
  private base = '';
  private session = 0;

  /** The model started last time: its path; 'off' if the user has turned it off since; '' if none ever. */
  saved(): string {
    try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
  }

  /** The model started last, also while stopped; '' if none ever. */
  last(): string {
    try { return localStorage.getItem(LAST) || ''; } catch { return ''; }
  }

  /** Ask for a .gguf file (desktop: file dialog opening in `dir`; browser dev: a path typed in). */
  async pick(dir?: string): Promise<string | null> {
    if (!inTauri) return window.prompt('讲解模型（.gguf）的完整路径', this.last())?.trim() || null;
    const path = await open({ defaultPath: dir || undefined, multiple: false, filters: [{ name: '讲解模型', extensions: ['gguf'] }] });
    return typeof path === 'string' ? path : null;
  }

  /** Load `model`. First, unless `force`, check there is room for it on the graphics card: Windows would
   *  otherwise squeeze it in by paging, and the commentary would crawl. */
  async start(model: string, force = false): Promise<void> {
    const id = ++this.session;
    this.model = model;
    this.blocked = false;
    try { localStorage.setItem(KEY, model); localStorage.setItem(LAST, model); } catch { /* private mode: not remembered */ }
    this.set('loading');
    if (inTauri && !force) {
      const gpu = await invoke<Gpu | null>('gpu_memory').catch(() => null);
      if (id !== this.session) return;
      if (gpu && gpu.free_mib !== null && gpu.free_mib < NEED_MIB) {
        this.blocked = true;
        this.fail(`显存不够：讲解模型需要${NEED_TEXT}显存，${gpu.name} 现在只剩 ${(gpu.free_mib / 1024).toFixed(1)} GB。`
          + '关掉占用显卡的程序（比如游戏）后再点「开始推理」；也可以点「仍然加载」，只是讲解会很慢。');
        return;
      }
    }
    try {
      const port = inTauri
        ? await invoke<number>('llm_start', { model })
        : Number(await (await fetch('/api/llm/start', { method: 'POST', body: model })).text());
      this.base = inTauri ? `http://127.0.0.1:${port}` : '/llm';
      // Loading a model takes a few seconds; /health answers 200 once it can generate.
      for (let i = 0; i < 180 && id === this.session; i++) {
        const ok = await fetch(`${this.base}/health`).then(r => r.ok, () => false);
        if (ok) { this.set('ready'); return; }
        if (inTauri && !(await invoke<boolean>('llm_alive').catch(() => true))) break;   // it exited: no use waiting
        await new Promise(r => setTimeout(r, 500));
      }
      if (id === this.session) this.fail(await this.problem() === 'vram'
        ? `显存不够，讲解模型没能加载（需要${NEED_TEXT}显存）。关掉占用显卡的程序后再点「开始推理」。`
        : '讲解模型没有启动（模型文件是否完整？显存是否够用？）');
    } catch (e) {
      if (id === this.session) this.fail(String(e));
    }
  }

  async stop(): Promise<void> {
    ++this.session;
    this.model = '';
    try { localStorage.setItem(KEY, 'off'); } catch { /* ignore */ }   // and stays off at the next launch
    this.set('off');   // first, so the page drops a commentary in flight instead of seeing it break
    if (inTauri) await invoke('llm_stop').catch(() => {});
  }

  /** Why the server stopped, from its last lines: 'vram' when it ran out of graphics memory. */
  private async problem(): Promise<string> {
    return inTauri ? invoke<string>('llm_problem').catch(() => '') : '';
  }

  /** A commentary broke off. If the server is gone, say why and mark the model stopped; the words are for a
   *  toast (null: nothing to tell). */
  async lost(e: unknown): Promise<string | null> {
    if (this.state !== 'ready') return null;
    const alive = inTauri ? await invoke<boolean>('llm_alive').catch(() => true) : true;
    if (!alive) {
      const msg = await this.problem() === 'vram'
        ? '显存不够，讲解模型停止了。关掉占用显卡的程序后点「开始推理」。'
        : '讲解模型意外停止了，可以点「开始推理」重新加载。';
      this.fail(msg);
      return msg;
    }
    return /memory|allocat/i.test(String(e)) ? '显存不够，这一手的讲解没能写完。' : null;
  }

  /** Stream one commentary; `onText` gets the text so far. Resolves with the whole text. */
  async write(messages: Message[], onText: (t: string) => void, signal: AbortSignal): Promise<string> {
    const res = await fetch(`${this.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        messages, stream: true, temperature: 0, max_tokens: 400,   // greedy
        chat_template_kwargs: { enable_thinking: false },   // answer directly, no thinking
      }),
    });
    this.speed = 0;
    if (!res.ok || !res.body) throw new Error(`讲解模型出错（${res.status}）：${await res.text().catch(() => '')}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return text.trim();
        const chunk = JSON.parse(data);
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) { text += delta; onText(text); }
        if (chunk.timings?.predicted_per_second) this.speed = chunk.timings.predicted_per_second;   // in the last chunk
      }
    }
    return text.trim();
  }

  private fail(msg: string): void {
    this.error = msg;
    this.set('error');
  }

  private set(s: LlmState): void {
    this.state = s;
    this.onState(s);
  }
}
