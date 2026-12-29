import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeAudioTest } from '../../www/src/platform/native-audio-test.mjs';

function fakeEngine(states) {
  const calls = [];
  return {
    calls,
    async pickMedia() { return { cancelled: false, uri: 'content://audio/1' }; },
    async openAudioDecoder() { return { sessionId: 's1' }; },
    async startAudioPlayback(id, options) { calls.push(['start', id, options.useNativeMixer]); },
    async getAudioPlaybackClock() { return { state: states.shift(), positionUs: 1500000 }; },
    async closeAudioDecoder(id) { calls.push(['close', id]); },
  };
}

test('plays through the requested path and closes the session when it completes', async () => {
  const engine = fakeEngine(['playing', 'completed']);
  const messages = [];
  await createNativeAudioTest({ engine, report: text => messages.push(text), wait: async () => {} }).play(true);
  assert.deepEqual(engine.calls, [['start', 's1', true], ['close', 's1']]);
  assert.equal(messages.at(-1), 'Mezclador: completed 1.5 s');
});

test('reports a start failure and still closes the session', async () => {
  const engine = fakeEngine([]);
  engine.startAudioPlayback = async () => { throw new Error('sin foco'); };
  const messages = [];
  await createNativeAudioTest({ engine, report: text => messages.push(text) }).play(false);
  assert.deepEqual(engine.calls, [['close', 's1']]);
  assert.equal(messages.at(-1), 'Directo: sin foco');
});
