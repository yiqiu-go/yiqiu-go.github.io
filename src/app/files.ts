// Opening and saving SGF files, in the desktop app and in a plain browser.
import { invoke } from '@tauri-apps/api/core';
import { resolveResource } from '@tauri-apps/api/path';
import { open, save } from '@tauri-apps/plugin-dialog';
import { inTauri } from './engine.ts';

const DIR_KEY = 'echogo.sgfDir';

/** Decode SGF bytes: UTF-8 if valid, otherwise GBK (common for Chinese game records). */
export function decodeSgf(bytes: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  if (!utf8.includes('�')) return utf8;
  try {
    const gbk = new TextDecoder('gbk').decode(bytes);
    if (!gbk.includes('�')) return gbk;
  } catch { /* no GBK decoder: keep UTF-8 */ }
  return utf8;
}

/** Ask for an SGF. Desktop: the system dialog, in the folder the last record came from; the first time, in
 *  the examples folder installed with the app (a game to try it on, rather than a sample button). */
export async function pickSgf(): Promise<File | null> {
  if (!inTauri) return pickInBrowser();
  let dir: string | undefined;
  try { dir = localStorage.getItem(DIR_KEY) ?? undefined; } catch { /* storage blocked */ }
  dir ??= await resolveResource('examples').catch(() => undefined);
  const path = await open({ defaultPath: dir, filters: [{ name: '棋谱', extensions: ['sgf'] }] });
  if (typeof path !== 'string') return null;
  const name = path.split(/[\\/]/).pop() ?? path;
  try { localStorage.setItem(DIR_KEY, path.slice(0, path.length - name.length - 1)); } catch { /* storage blocked */ }
  return new File([await invoke<ArrayBuffer>('read_file', { path })], name);
}

function pickInBrowser(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.sgf';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export async function saveText(defaultName: string, text: string): Promise<string | null> {
  if (inTauri) {
    const path = await save({ defaultPath: defaultName, filters: [{ name: 'SGF', extensions: ['sgf'] }] });
    if (!path) return null;
    await invoke('write_text', { path, contents: text });
    return path;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-go-sgf' }));
  a.download = defaultName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return defaultName;
}
