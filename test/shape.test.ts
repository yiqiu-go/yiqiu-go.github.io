import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, fromGtp } from '../src/core/board.ts';
import { shapeVerb } from '../src/core/shape.ts';

/** A 19×19 board from GTP coordinates. */
function board(black: string[], white: string[]): Board {
  const b = new Board(19);
  for (const s of black) b.setup(fromGtp(s, 19)!, 'B');
  for (const s of white) b.setup(fromGtp(s, 19)!, 'W');
  return b;
}
const verb = (b: Board, mv: string, c: 'B' | 'W' = 'B') => shapeVerb(b, fromGtp(mv, 19), c);

test('connect two own chains', () => {
  assert.equal(verb(board(['D4', 'F4'], []), 'E4'), '粘');
});

test('wedge between two opponent stones', () => {
  assert.equal(verb(board([], ['D4', 'F4']), 'E4'), '挖');
});

test('cut two diagonally connected opponent stones', () => {
  assert.equal(verb(board(['E5'], ['D5', 'E4']), 'D4'), '断');
});

test('hane around the head of an opponent stone', () => {
  // black D4, white D5 on top of it; black E5 is diagonal to D4 and touches D5
  assert.equal(verb(board(['D4'], ['D5']), 'E5'), '扳');
});

test('attach underneath and plain contact', () => {
  assert.equal(verb(board([], ['K4']), 'K3'), '托');      // K3 is on a lower line than K4
  assert.equal(verb(board([], ['K10']), 'K11'), '碰');
});

test('block an opponent line pointing at the point', () => {
  assert.equal(verb(board(['E5'], ['F4', 'G4']), 'E4'), '挡');
});

test('head-on bump', () => {
  assert.equal(verb(board(['D4'], ['F4']), 'E4'), '顶');
});

test('crawl under the opponent, press it from above', () => {
  assert.equal(verb(board(['K3'], ['K4']), 'L3'), '爬');
  assert.equal(verb(board(['K5'], ['K4']), 'L5'), '压');
});

test('one-point jump, knight move, diagonal', () => {
  assert.equal(verb(board(['D4'], []), 'D6'), '跳');
  assert.equal(verb(board(['D4'], []), 'E6'), '飞');
  assert.equal(verb(board(['D4'], []), 'E5'), '尖');
});

test('extension along the side', () => {
  assert.equal(verb(board(['C10'], []), 'C13'), '拆二');
});

test('cap a stone from the centre side', () => {
  assert.equal(verb(board([], ['C10']), 'E10'), '镇');
});

test('captures and atari take precedence', () => {
  assert.equal(shapeVerb(board([], []), fromGtp('K10', 19), 'B', 2), '提');
  assert.equal(shapeVerb(board([], []), fromGtp('K10', 19), 'B', 0, 1), '打');
});

test('shoulder hit: diagonally above an opponent stone on a lower line', () => {
  assert.equal(verb(board(['R7'], []), 'Q8', 'W'), '肩冲');   // R7 is on the 3rd line, Q8 on the 4th
});
