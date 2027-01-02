import test from 'node:test';
import assert from 'node:assert/strict';
import { fadeLevel } from '../../www/src/core/fade.mjs';

test('fades in at the start and out at the end', () => {
  const fx = { fadeIn: 2, fadeOut: 2, curve: 'linear' };
  assert.deepEqual([0, 1, 5, 9, 10].map(at => fadeLevel(fx, at, 10)), [0, 0.5, 1, 0.5, 0]);
});
