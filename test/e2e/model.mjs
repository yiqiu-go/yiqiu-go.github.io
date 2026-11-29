// End-to-end check of the commentary model in headless Edge against `npm run dev`.
//   node test/e2e/model.mjs <model.gguf> [http://localhost:5173]
// Loads the sample, waits for move 79's final analysis, then for the model's commentary.
import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const model = resolve(process.argv[2] || 'engine/gguf/echogo_4b-Q5_K_M.gguf');
const url = process.argv[3] || 'http://localhost:5173';
const out = 'out/shots-model';
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  protocolTimeout: 900000,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1400,900'],
  defaultViewport: { width: 1400, height: 900 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.evaluateOnNewDocument(m => localStorage.setItem('echogo.model', m), model);
const shot = async name => { await new Promise(r => setTimeout(r, 300)); await page.screenshot({ path: `${out}/${name}.png` }); };
const step = msg => console.log(new Date().toISOString().slice(11, 19), msg);

await page.goto(url, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !document.getElementById('h-model').textContent.includes('正在加载'), { timeout: 120000 });
step('model: ' + await page.$eval('#h-model', e => e.innerText.replace(/\s+/g, ' ')));

/** Open the sample game as a dropped file: the app has no sample button, the record ships in its examples folder. */
const openSample = () => page.evaluate(text => {
  const dt = new DataTransfer();
  dt.items.add(new File([text], 'AlphaGo 对 李世石 第四局.sgf'));
  window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
}, readFileSync('samples/alphago-lee-g4.sgf', 'utf8'));
await openSample();
await page.waitForSelector('body.has-game');
await page.waitForFunction(() => document.getElementById('move-no').textContent === '0');   // loaded and back at move 0
await page.evaluate(() => { for (let i = 0; i < 79; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); });
const t0 = Date.now();
await page.waitForSelector('#ai-text', { timeout: 600000 });
step(`model started writing after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
await page.waitForFunction(() => document.querySelector('#ai-text .ai-para')?.textContent.length > 20, { timeout: 120000 }).catch(() => {});
await shot('1-writing');
await page.waitForFunction(() => !document.querySelector('#ai-text')?.classList.contains('writing'), { timeout: 300000 });
step(`done after ${((Date.now() - t0) / 1000).toFixed(1)}s: ` + await page.$eval('#ai-text', e => e.innerText.replace(/\s+/g, ' ')));
step('rule-based text open: ' + await page.$eval('#card details.rules', e => e.open).catch(() => 'no details'));
await shot('2-done');
if (await page.$('#ai-text .cite')) {
  await page.click('#ai-text .cite');
  await shot('3-cite');
  step('clicked first citation');
}
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
await browser.close();
