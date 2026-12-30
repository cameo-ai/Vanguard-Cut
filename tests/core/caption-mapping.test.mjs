import test from 'node:test';
import assert from 'node:assert/strict';
import { mapCaptionsToClips } from '../../www/src/core/caption-mapping.mjs';

test('captions follow the cut: deleted speech disappears and the rest moves up', () => {
  const segments = [{ start: 0, end: 2, text: 'borrado' }, { start: 4, end: 6, text: 'queda' }];
  const clips = [{ sourceInFrame: 90, durationFrames: 120, timelineStartFrame: 0 }];
  assert.deepEqual(mapCaptionsToClips(segments, clips, 30), [{ start: 1, end: 3, text: 'queda' }]);
});
