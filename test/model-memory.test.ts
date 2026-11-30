import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWarning, type ModelResources } from '../src/app/model-memory.ts';

const mac: ModelResources = { system: { platform: 'macos', pressure: 1, available_mib: 4624 }, gpu: null, file_mib: 2756 };
const win: ModelResources = { system: { platform: 'windows', pressure: null, available_mib: 4096 }, gpu: { name: 'GPU', total_mib: 6144, free_mib: 3600 }, file_mib: 2756 };
test('Mac checks current unified memory headroom and pressure independently', () => {
  assert.equal(loadWarning(mac), null);
  for (const pressure of [2, 4]) assert.equal(loadWarning({...mac, system:{...mac.system, pressure}})?.canTry, false);
  assert.equal(loadWarning({...mac, system:{...mac.system, available_mib:4623}})?.canTry, false);
  assert.equal(loadWarning({...mac, system:{...mac.system, pressure:null}})?.canTry, true);
});
test('Windows checks total and available VRAM and system RAM', () => {
  assert.equal(loadWarning(win), null);
  for (const gpu of [{...win.gpu!, free_mib:3599}, {...win.gpu!, total_mib:2048, free_mib:null}]) {
    assert.equal(loadWarning({...win,gpu})?.canTry, false);
  }
  assert.equal(loadWarning({...win,system:{...win.system,available_mib:512}})?.canTry, false);
  assert.equal(loadWarning({...win,gpu:null})?.canTry,true);
  assert.equal(loadWarning({...win,gpu:{...win.gpu!,free_mib:null}})?.canTry,true);
});
test('unknown is never silent and larger weights increase the estimate', () => {
  assert.equal(loadWarning(null)?.canTry,true);
  assert.equal(loadWarning({...win,file_mib:8192})?.canTry,false);
});

test('desktop starts only after a safe reading or a one-time choice on an unknown reading', async t => {
  const values = new Map<string, string>();
  const calls: string[] = [];
  let reading: ModelResources | null = null;
  t.mock.method(globalThis, 'fetch', async () => new Response('ok'));
  const storage = { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __TAURI_INTERNALS__: {
    invoke: async (cmd: string) => {
      calls.push(cmd);
      return cmd === 'model_resources' ? reading : 9123;
    },
  } } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'localStorage'); });
  const { Commentator } = await import('../src/app/llm.ts');
  const writer = new Commentator();
  await writer.start('model.gguf');
  assert.equal(writer.blocked, true);
  assert.equal(writer.canTry, true);
  assert.ok(!calls.includes('llm_start'));
  reading = {...mac, system: {...mac.system, pressure: 4}};
  await writer.start('model.gguf', true);
  assert.equal(writer.canTry, false);
  assert.ok(!calls.includes('llm_start'));
  reading = null;
  await writer.start('model.gguf', true);
  assert.equal(writer.state, 'ready');
  assert.equal(writer.saved(), 'off');
  await writer.stop();
  reading = win;
  await writer.start('model.gguf');
  assert.equal(writer.state, 'ready');
  assert.equal(writer.saved(), 'model.gguf');
});
