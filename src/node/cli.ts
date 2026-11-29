// 弈秋 EchoGo CLI (Phase 0): SGF in -> facts JSON + Markdown + annotated SGF out.
//   node --experimental-strip-types src/node/cli.ts game.sgf [--visits 200] [--reuse] [--out out]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseSgf, writeSgf } from '../core/sgf.ts';
import { analyzeGame } from './katago.ts';
import { gameQuery, type TurnResult } from '../core/analysis.ts';
import { extractFacts, replay, type Grade } from '../core/facts.ts';
import { explain, headline } from '../core/explain.ts';


function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const root = resolve(import.meta.dirname, '..', '..');
const sgfPath = process.argv.slice(2).find(a => !a.startsWith('--') && a.toLowerCase().endsWith('.sgf'));
if (!sgfPath) {
  console.error('usage: npm run explain -- <game.sgf> [--visits 200] [--reuse] [--out out]');
  process.exit(1);
}

// Visits per position is a provisional default, to be decided after Phase 0 measurements.
const visits = Number(arg('visits', '200'));
const outDir = resolve(arg('out', join(root, 'out'))!);
const exe = arg('katago', join(root, 'engine', 'katago', 'katago.exe'))!;
const model = arg('model', join(root, 'engine', 'b18c384nbt.bin.gz'))!;
const config = join(root, 'analysis.cfg');

const name = basename(sgfPath).replace(/\.sgf$/i, '');
mkdirSync(outDir, { recursive: true });
const game = parseSgf(readFileSync(sgfPath, 'utf8'));
const cachePath = join(outDir, `${name}.v${visits}.analysis.json`);

let turns: TurnResult[];
if (process.argv.includes('--reuse') && existsSync(cachePath)) {
  turns = JSON.parse(readFileSync(cachePath, 'utf8'));
  console.error(`reused ${cachePath}`);
} else {
  const t0 = Date.now();
  turns = await analyzeGame(gameQuery(game, visits) as any, {
    exe, model, config,
    onProgress: (d, t) => process.stderr.write(`\rKataGo ${d}/${t}`),
  });
  process.stderr.write(`\nanalyzed ${turns.length} positions in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
  writeFileSync(cachePath, JSON.stringify(turns));
}

const facts = extractFacts(game, turns);
const { boards } = replay(game);
const texts = facts.map(f => headline(f) + '\n' + explain(f, boards[f.moveNumber - 1], boards[f.moveNumber]));

writeFileSync(join(outDir, `${name}.facts.json`), JSON.stringify(facts, null, 2));
writeFileSync(join(outDir, `${name}.explained.sgf`), writeSgf(game, new Map(texts.map((t, i) => [i + 1, t]))));

// Markdown report: summary per color, then every move.
const grades: Grade[] = ['good', 'inaccuracy', 'mistake', 'blunder', 'losing'];
const summary = (['B', 'W'] as const).map(c => {
  const mine = facts.filter(f => f.color === c);
  const avg = mine.reduce((a, f) => a + Math.max(0, f.loss.points), 0) / Math.max(1, mine.length);
  const counts = grades.map(g => mine.filter(f => f.loss.grade === g).length).join(' / ');
  return `| ${c === 'B' ? '黑' : '白'} | ${mine.length} | ${avg.toFixed(2)} | ${counts} |`;
});
const md = [
  `# ${name}`,
  '',
  `${game.size} 路 · 贴目 ${game.komi} · 规则 ${game.rules} · 每局面 ${visits} visits`,
  '',
  '| | 手数 | 平均目损 | 好棋 / 小亏 / 疑问手 / 恶手 / 败着 |',
  '|---|---|---|---|',
  ...summary,
  '',
  ...texts.map(t => t.split('\n').map((l, i) => (i === 0 ? '### ' + l : l)).join('\n\n')),
  '',
].join('\n');
writeFileSync(join(outDir, `${name}.md`), md);
console.error(`wrote ${join(outDir, name)}.{facts.json,md,explained.sgf}`);
