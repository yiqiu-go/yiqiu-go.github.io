// What the commentary model reads: the board, then the facts as compact JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { userText } from '../src/core/model-input.ts';

test('user text is the board, then the facts as compact JSON', () => {
  const input = { move: { n: 3, color: '黑', name: '黑3挂角' }, eval: { loss: 1.5 } } as any;
  assert.equal(userText({ board: 'B', input }),
    '盘面（落子前）：\nB\n\n事实：\n{"move":{"n":3,"color":"黑","name":"黑3挂角"},"eval":{"loss":1.5}}');
});
