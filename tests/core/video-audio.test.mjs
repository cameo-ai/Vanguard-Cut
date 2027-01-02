import test from 'node:test';
import assert from 'node:assert/strict';
import { withVideoAudio } from '../../www/src/core/video-audio.mjs';

const project = {
  media: [{ id: 'v', name: 'a.mp4' }, { id: 'copy', name: 'a.mp4' }, { id: 'm', name: 'music.mp3' }],
  sequences: [{ id: 's', tracks: [{ id: 't', type: 'video', clips: [{ id: 'c', durationFrames: 60 }] }] }],
};
const plan = audio => ({ sequenceId: 's', frameRate: { numerator: 30, denominator: 1 },
  videoLayers: [{ clipId: 'c', trackId: 't', mediaId: 'v', offsetFrames: 30 }], audioLayers: audio });

test('a video clip keeps its own sound next to imported music', () => {
  const result = withVideoAudio(plan([{ clipId: 'x', mediaId: 'm' }]), project);
  assert.deepEqual(result.audioLayers.map(layer => layer.mediaId), ['m', 'v']);
  assert.equal(result.audioLayers[1].remainingDurationSeconds, 1);
});

test('the same file is not played twice', () => {
  assert.equal(withVideoAudio(plan([{ clipId: 'x', mediaId: 'copy' }]), project).audioLayers.length, 1);
});
