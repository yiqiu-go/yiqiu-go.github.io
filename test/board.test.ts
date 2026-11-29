import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, fromGtp, toGtp } from '../src/core/board.ts';

const p = (x: number, y: number) => ({ x, y });

test('GTP coordinates skip I and count rows from the bottom', () => {
  assert.equal(toGtp(p(0, 18), 19), 'A1');
  assert.equal(toGtp(p(8, 0), 19), 'J19');
  assert.deepEqual(fromGtp('Q16', 19), p(15, 3));
  assert.equal(fromGtp('pass', 19), null);
});

test('capture a single stone in the corner', () => {
  const b = new Board(9);
  b.play(p(0, 0), 'W');
  b.play(p(1, 0), 'B');
  const caps = b.play(p(0, 1), 'B');
  assert.deepEqual(caps, [0]);
  assert.equal(b.cells[0], 0);
});

test('suicide is illegal', () => {
  const b = new Board(9);
  b.play(p(1, 0), 'B');
  b.play(p(0, 1), 'B');
  assert.equal(b.play(p(0, 0), 'W'), null);
  assert.equal(b.cells[0], 0);
});

test('simple ko forbids immediate recapture, then clears after another move', () => {
  // row0: . B W .
  // row1: B W . W   <- black takes at (2,1), capturing the white stone at (1,1)
  // row2: . B W .
  const b = new Board(9);
  for (const [x, y] of [[1, 0], [0, 1], [1, 2]]) b.setup(p(x, y), 'B');
  for (const [x, y] of [[2, 0], [3, 1], [2, 2], [1, 1]]) b.setup(p(x, y), 'W');
  assert.equal(b.play(p(2, 1), 'B')?.length, 1);
  assert.equal(b.play(p(1, 1), 'W'), null);         // immediate retake is forbidden
  b.play(p(8, 8), 'W');
  b.play(p(8, 7), 'B');
  assert.notEqual(b.play(p(1, 1), 'W'), null);      // legal after an exchange elsewhere
});

test('snapback is not ko: the throw-in is captured, then the capturers are taken', () => {
  // row0: . . B W
  // row1: B B B W
  // row2: W W W W
  const b = new Board(9);
  for (const [x, y] of [[2, 0], [0, 1], [1, 1], [2, 1]]) b.setup(p(x, y), 'B');
  for (const [x, y] of [[3, 0], [3, 1], [0, 2], [1, 2], [2, 2], [3, 2]]) b.setup(p(x, y), 'W');
  assert.deepEqual(b.play(p(1, 0), 'W'), []);       // throw-in
  assert.equal(b.play(p(0, 0), 'B')?.length, 1);    // black captures it ...
  assert.equal(b.ko, -1);                           // ... with a connected group, so no ko
  assert.equal(b.play(p(1, 0), 'W')?.length, 5);    // white takes five stones back
});
