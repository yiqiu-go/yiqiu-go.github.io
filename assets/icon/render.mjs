// Render the icon and the lockup to PNG, and build the app's icon set (src-tauri/icons) from the one SVG.
//   python make_icon.py && python make_wordmark.py && node render.mjs
// Every size is drawn from the vector at that size (headless Edge), so the small ones get the SVG's own small
// form (no texture under 41 px, no board lines under 25 px) instead of a blurred large one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ICONS = path.resolve(HERE, '../../src-tauri/icons');
const EDGE = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const browser = await puppeteer.launch({ executablePath: EDGE, headless: true, args: ['--force-color-profile=srgb'] });
const page = await browser.newPage();

/** The SVG file drawn at w×h CSS px (device scale 1), as PNG bytes with a transparent background. */
async function draw(file, w, h = w) {
  const svg = fs.readFileSync(path.join(HERE, file)).toString('base64');
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}img{display:block}</style>`
    + `<img width="${w}" height="${h}" src="data:image/svg+xml;base64,${svg}">`);
  await page.waitForFunction(() => document.images[0].complete && document.images[0].naturalWidth > 0);
  return page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
}

/** Windows .ico: one PNG frame per size (as the Tauri CLI writes it). */
function ico(frames) {
  const head = Buffer.alloc(6 + 16 * frames.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(frames.length, 4);
  let offset = head.length;
  frames.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4);            // planes
    head.writeUInt16LE(32, e + 6);           // bits per pixel
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...frames.map(f => f.png)]);
}

/** macOS .icns from PNG entries. */
function icns(entries) {
  const parts = entries.map(([type, png]) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, 'ascii');
    h.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([h, png]);
  });
  const h = Buffer.alloc(8);
  h.write('icns', 0, 'ascii');
  h.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4);
  return Buffer.concat([h, ...parts]);
}

const cache = new Map();
const at = async size => cache.get(size) ?? cache.set(size, await draw('yiqiu-icon.svg', size)).get(size);
const put = (file, buf) => { fs.writeFileSync(file, buf); console.log('wrote', path.relative(process.cwd(), file)); };

put(path.join(HERE, 'yiqiu-icon.png'), await at(512));
put(path.join(HERE, 'yiqiu-icon-1024.png'), await at(1024));
put(path.join(HERE, 'yiqiu-lockup.png'), await draw('yiqiu-lockup.svg', 1240, 512));

const pngs = {
  '32x32.png': 32, '64x64.png': 64, '128x128.png': 128, '128x128@2x.png': 256, 'icon.png': 512, 'StoreLogo.png': 50,
  ...Object.fromEntries([30, 44, 71, 89, 107, 142, 150, 284, 310].map(n => [`Square${n}x${n}Logo.png`, n])),
};
for (const [file, size] of Object.entries(pngs)) put(path.join(ICONS, file), await at(size));
// Windows asks for 16/20/24/32/40/48/64/256 at the usual display scales, and 30/36/60/72/96 at 125–150%.
const frames = [];
for (const size of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256]) frames.push({ size, png: await at(size) });
put(path.join(ICONS, 'icon.ico'), ico(frames));
put(path.join(ICONS, 'icon.icns'), icns([
  ['icp4', await at(16)], ['icp5', await at(32)], ['icp6', await at(64)], ['ic07', await at(128)],
  ['ic08', await at(256)], ['ic09', await at(512)], ['ic10', await at(1024)], ['ic11', await at(32)],
  ['ic12', await at(64)], ['ic13', await at(256)], ['ic14', await at(512)],
]));
await browser.close();
