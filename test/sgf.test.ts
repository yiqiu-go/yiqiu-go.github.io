import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSgf, writeSgf } from '../src/core/sgf.ts';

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

test('write then read keeps moves and comments', () => {
  const g = parseSgf('(;SZ[19]KM[7.5];B[pd];W[dp];B[pp])');
  const out = writeSgf(g, new Map([[2, 'x ] y']]));
  const back = parseSgf(out);
  assert.deepEqual(back.moves.map(m => m.point), g.moves.map(m => m.point));
  assert.equal(back.moves[1].comment, 'x ] y');
});
