import test from 'node:test';
import assert from 'node:assert/strict';
import { mapCaptionsToClips } from '../../www/src/core/caption-mapping.mjs';

test('captions follow the cut: deleted speech disappears and the rest moves up', () => {
  const segments = [{ start: 0, end: 2, text: 'borrado' }, { start: 4, end: 6, text: 'queda' }];
  const clips = [{ sourceInFrame: 90, durationFrames: 120, timelineStartFrame: 0 }];
  assert.deepEqual(mapCaptionsToClips(segments, clips, 30), [{ start: 1, end: 3, text: 'queda' }]);
});

test('words become short phrases that keep their own timing', async () => {
  const { groupWords } = await import('../../www/src/core/caption-mapping.mjs');
  const words = [['hola', 0, 0.4], ['a', 0.4, 0.5], ['todos.', 0.5, 1], ['chao', 2, 2.5]].map(([text, start, end]) => ({ text, start, end }));
  const cues = groupWords(words);
  assert.deepEqual(cues.map(cue => cue.text), ['hola a todos.', 'chao']);
  assert.equal(cues[0].words[2].start, 0.5);
});
