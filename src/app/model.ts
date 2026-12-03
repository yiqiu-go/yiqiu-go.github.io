// The commentary model, downloaded once: by default into a models folder beside the app (so it lives on the
// app's disk and goes with it), or into a folder the user chooses; from a mirror in China (the recommended
// source there: ModelScope) or from Hugging Face, resumable. The desktop shell runs curl for the transfer and reports
// how much of the file is on disk; this side polls it.
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { inTauri } from './engine.ts';

const DIR_KEY = 'echogo.modelDir';   // a folder the user chose for the model; unset: beside the app

export const MODEL_FILE = 'echogo_4b-Q5_K_M.gguf';
export const MODEL_BYTES = 2_889_513_600;
/** The published file's SHA-256 (its Hugging Face LFS id): a finished download must match it. */
export const MODEL_SHA256 = '2d12bb7a2c2a47916a8865279c65edfd67639e5ebbd2d01af9f5f64b84e8962c';
export const BAIDU_MODEL_URL = new URL('https://pan.baidu.com/s/1hXX2RpzqfpkgSaB9MR-aJA?pwd=sbtc');
const REPO = 'Scarick2003buffalo/echogo_4b';
// The China source is the author's ModelScope repository (the same file): hf-mirror.com only redirects to
// Hugging Face's CDN abroad.
export const SOURCES = {
  cn: { name: '国内下载', url: `https://www.modelscope.cn/models/scarick/echogo4b/resolve/master/${MODEL_FILE}` },
  hf: { name: 'Hugging Face', url: `https://huggingface.co/${REPO}/resolve/main/${MODEL_FILE}` },
} as const;
export type Source = keyof typeof SOURCES;
export type DownloadState = 'idle' | 'down' | 'paused' | 'checking' | 'done' | 'error';

type Status = { running: boolean; checking: boolean; bytes: number; done: boolean; error: string };

export class ModelDownload {
  state: DownloadState = 'idle';
  bytes = 0;
  error = '';
  source: Source = 'cn';
  onChange: () => void = () => {};
  /** Downloading needs the desktop shell; in a plain browser only a local file can be picked. */
  readonly available = inTauri;
  /** The model goes in the app's own folder, not under app data (known after the first `path()`). */
  beside = false;
  /** The folder the model is downloaded into (known after the first `path()`). */
  dir = '';
  private chosen = '';
  private dest = '';
  private timer = 0;

  async path(): Promise<string> {
    if (!this.dest) {
      let dir = this.chosen;
      if (!dir) try { dir = localStorage.getItem(DIR_KEY) ?? ''; } catch { /* storage blocked: the default */ }
      if (dir) this.beside = false;
      else ({ dir, beside: this.beside } = await invoke<{ dir: string; beside: boolean }>('models_dir'));
      const sep = dir.includes('\\') ? '\\' : '/';
      this.dir = dir;
      this.dest = dir + (dir.endsWith(sep) ? '' : sep) + MODEL_FILE;
    }
    return this.dest;
  }

  /** Let the user choose the folder for the model (before a download starts); it may hold the model already. */
  async chooseDir(): Promise<void> {
    const picked = await open({ directory: true, defaultPath: this.dir || undefined, title: '选择模型的保存位置' });
    if (typeof picked !== 'string') return;
    this.chosen = picked;
    try { localStorage.setItem(DIR_KEY, picked); } catch { /* storage blocked: for this session only */ }
    this.dest = '';
    this.dir = '';
    await this.check();
  }

  /** What is on disk already: the whole model, part of it, or nothing. */
  async check(): Promise<void> {
    if (!this.available) return;
    const s = await invoke<Status>('download_status', { dest: await this.path() });
    this.bytes = s.bytes;
    this.state = s.done ? 'done' : s.checking ? 'checking' : s.running ? 'down' : s.bytes > 0 ? 'paused' : 'idle';
    if (s.running || s.checking) this.poll();
    this.onChange();
  }

  async start(source: Source = this.source): Promise<void> {
    this.source = source;
    this.error = '';
    try {
      await invoke('download_start', { url: SOURCES[source].url, dest: await this.path(), bytes: MODEL_BYTES, sha256: MODEL_SHA256 });
    } catch (e) {
      this.fail(String(e));
      return;
    }
    this.state = 'down';
    this.onChange();
    this.poll();
  }

  async pause(): Promise<void> {
    clearInterval(this.timer);
    await invoke('download_stop');
    this.state = 'paused';
    this.onChange();
  }

  async cancel(): Promise<void> {
    clearInterval(this.timer);
    await invoke('download_cancel', { dest: await this.path() });
    this.state = 'idle';
    this.bytes = 0;
    this.onChange();
  }

  private poll(): void {
    clearInterval(this.timer);
    this.timer = window.setInterval(async () => {
      const s = await invoke<Status>('download_status', { dest: await this.path() }).catch(e => ({ running: false, checking: false, bytes: this.bytes, done: false, error: String(e) }));
      this.bytes = s.bytes;
      if (s.done) { clearInterval(this.timer); this.state = 'done'; }
      else if (s.error) { clearInterval(this.timer); this.fail(s.error); return; }
      else if (s.checking) this.state = 'checking';   // the file is complete; its size and SHA-256 are being checked
      else if (!s.running) { clearInterval(this.timer); this.state = 'paused'; }
      this.onChange();
    }, 500);
  }

  private fail(msg: string): void {
    this.state = 'error';
    this.error = msg;
    this.onChange();
  }
}
