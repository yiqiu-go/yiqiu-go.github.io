// End-to-end check of the app in headless Edge against `npm run dev` (with the KataGo bridge): the welcome
// page, the sample game (dropped as a file) with its commentary card and timeline, the menu, and free play (placing and taking back).
//   node test/e2e/app.mjs [http://localhost:5173]
import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync } from 'node:fs';

const url = process.argv[2] || 'http://localhost:5173';
const out = 'out/shots-app';
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  protocolTimeout: 900000,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 1400, height: 900 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('requestfailed', r => errors.push('requestfailed: ' + r.url() + ' ' + r.failure()?.errorText));
await page.evaluateOnNewDocument(() => localStorage.removeItem('echogo.model'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const shot = name => page.screenshot({ path: `${out}/${name}.png` });
const step = msg => console.log(new Date().toISOString().slice(11, 19), msg);
const card = () => page.$eval('#card', e => e.innerText.replace(/\s+/g, ' ').slice(0, 200));
const moveNo = () => page.$eval('#move-no', e => e.textContent);

await page.goto(url, { waitUntil: 'load' });
await wait(5000);
await shot('1-welcome');

/** Open the sample game as a dropped file: the app has no sample button, the record ships in its examples folder. */
const openSample = () => page.evaluate(text => {
  const dt = new DataTransfer();
  dt.items.add(new File([text], 'AlphaGo 对 李世石 第四局.sgf'));
  window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
}, readFileSync('samples/alphago-lee-g4.sgf', 'utf8'));
await openSample();
await page.waitForSelector('body.has-game');
await page.evaluate(() => { for (let i = 0; i < 79; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); });
await page.waitForFunction(() => document.querySelector('#card .chip'), { timeout: 300000, polling: 500 });
await page.waitForFunction(() => document.querySelector('#card .cands .row'), { timeout: 300000, polling: 500 });
step('move 79: ' + await card());
await wait(3000);
await shot('2-game');

await page.click('#menu-btn');
await wait(500);
await shot('3-menu');
await page.click('#new');
await page.waitForSelector('body.free');
await wait(2500);
// the board fills the stage above the timeline: tengen is its centre
const c = await page.evaluate(() => {
  const st = document.getElementById('stage').getBoundingClientRect(), sc = document.getElementById('scale').offsetHeight;
  return { x: st.left + st.width / 2, y: st.top + 24 + (st.height - sc - 16 - 48) / 2 };
});
await page.mouse.click(c.x, c.y);
await wait(1200);
step('after a click at the centre: move ' + await moveNo());
await page.keyboard.press('Backspace');
await wait(800);
step('after Backspace: move ' + await moveNo());
await shot('4-free');
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
await browser.close();
