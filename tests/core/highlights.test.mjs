import test from 'node:test';
import assert from 'node:assert/strict';
import { pickHighlights } from '../../www/src/core/highlights.mjs';

test('keeps the described moment within the time limit, in order', () => {
  const cues = [{ start: 0, end: 4, text: 'hola' }, { start: 4, end: 8, text: 'la playa es hermosa' }, { start: 8, end: 12, text: 'increíble!' }];
  const picked = pickHighlights(cues, { seconds: 8, describe: 'playa' });
  assert.deepEqual(picked.map(cue => cue.start), [4, 8]);
});
