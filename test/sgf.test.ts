import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSgf, writeSgf } from '../src/core/sgf.ts';
import { formatSgfResult } from '../src/core/explain.ts';

test('main line follows the first child at every branch', () => {
  const g = parseSgf('(;SZ[19]KM[6.5]RU[Japanese];B[pd];W[dp](;B[pp];W[dd])(;B[dd]))');
  assert.equal(g.komi, 6.5);
  assert.equal(g.rules, 'japanese');
  assert.deepEqual(g.moves.map(m => m.color), ['B', 'W', 'B', 'W']);
  assert.deepEqual(g.moves[2].point, { x: 15, y: 15 });
});

test('values may span lines, and escaped brackets stay inside comments', () => {
  const g = parseSgf('(;SZ[9]AB[aa][bb]\r\n[cc]C[root]\n;W[ee]C[a \\] b\nsecond line];B[]\n)');
  assert.equal(g.setup.length, 3);
  assert.equal(g.moves[0].comment, 'a ] b\nsecond line');
  assert.equal(g.moves[1].point, null);           // empty value = pass
});

test('compressed point lists expand', () => {
  const g = parseSgf('(;SZ[9]AB[aa:bb])');
  assert.equal(g.setup.length, 4);
});

test('handicap without komi defaults to 0.5', () => {
  const g = parseSgf('(;SZ[19]HA[2]AB[pd][dp];W[dd])');
  assert.equal(g.komi, 0.5);
});

test('show the recorded result from the main line and preserve it in exports', () => {
  const g = parseSgf('(;SZ[19];B[dd](;W[pp]RE[W+Resign])(;W[pd]RE[B+T]))');
  assert.equal(formatSgfResult(g.rootProps.get('RE')?.[0]), '白胜（黑方认输）');
  assert.equal(parseSgf(writeSgf(g, new Map())).rootProps.get('RE')?.[0], 'W+Resign');
});

test('display scored, timed, drawn and unknown results as recorded', () => {
  for (const [value, expected] of [
    ['W+18.5', '白胜 18.5 目'], ['B+T', '黑胜（白方超时）'], ['W+F', '白胜（黑方弃权）'],
    ['B+', '黑胜'], ['0', '和棋'], ['Draw', '和棋'], ['Void', '对局无结果'],
    ['?', '赛果未知'], ['', '棋谱未记录赛果'],
  ]) assert.equal(formatSgfResult(value), expected);
});

test('write then read keeps moves and comments', () => {
  const g = parseSgf('(;SZ[19]KM[7.5];B[pd];W[dp];B[pp])');
  const out = writeSgf(g, new Map([[2, 'x ] y']]));
  const back = parseSgf(out);
  assert.deepEqual(back.moves.map(m => m.point), g.moves.map(m => m.point));
  assert.equal(back.moves[1].comment, 'x ] y');
});

test('reference variations keep the recorded game first, including at the final move', () => {
  const game = parseSgf('(;SZ[9];B[cc];W[gg];B[ee])');
  const variant = (after: number, label: string, line: string) => ({ after, label, moves: parseSgf(`(;SZ[9]${line})`).moves });
  const out = writeSgf(game, new Map([[1, '第 1 手']]), [
    variant(0, '参考图 A', ';B[dd];W[]'),
    variant(1, '参考图 B', ';W[gg];B[ff]'),
    variant(3, '终局参考图', ';W[dd]'),
    variant(0, '与实战相同', ';B[cc];W[gg]'),
  ]);
  assert.deepEqual(parseSgf(out).moves, [{ ...game.moves[0], comment: '第 1 手' }, ...game.moves.slice(1)]);
  assert.match(out, /\(;B\[dd\]C\[参考图 A\]\n;W\[\]\)/);
  assert.match(out, /;W\[gg\]\n\(\n;B\[ee\][\s\S]*\n\(;B\[ff\]C\[参考图 B\]\)/);
  assert.match(out, /;B\[ee\]\n\(;C\[实战结束\]\)\n\(;W\[dd\]C\[终局参考图\]\)/);
  assert.doesNotMatch(out, /与实战相同/);
});
