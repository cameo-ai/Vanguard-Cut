import test from 'node:test';
import assert from 'node:assert/strict';
import { createAndroidMediaEngine } from '../../www/src/platform/android-media-engine.mjs';

function fakePlugin() {
  return {
    async getCapabilities() {
      return {
        platform: 'android',
        apiLevel: 36,
        videoDecoders: [{ name: 'test.decoder', mimeType: 'video/avc', hardwareAccelerated: true }],
        videoEncoders: [{ name: 'test.encoder', mimeType: 'video/avc', hardwareAccelerated: true }],
        audioDecoders: [{ name: 'test.audio.decoder', mimeType: 'audio/mp4a-latm', hardwareAccelerated: false, supportedSampleRates: [44100, 48000], maxInputChannelCount: 2 }],
        audioEncoders: [{ name: 'test.audio.encoder', mimeType: 'audio/mp4a-latm', hardwareAccelerated: false, supportedSampleRates: [48000], maxInputChannelCount: 2 }],
      };
    },
    async hashMedia({ uri }) { return { uri, sha256: 'a'.repeat(64), size: 1234 }; },
    async openAudioDecoder({ trackIndex = 1 }) {
      return { sessionId: 'session-1', trackIndex, mimeType: 'audio/mp4a-latm', sampleRate: 48000, channelCount: 2, durationUs: 2500000 };
    },
    async readAudioPcmChunk() {
      return { dataBase64: 'AAAAAA==', presentationTimeUs: 100000, sampleRate: 48000, channelCount: 2, pcmEncoding: 2, eos: false, pending: false };
    },
    async seekAudioDecoder({ sessionId, timeUs }) { return { sessionId, timeUs, flushed: true }; },
    async closeAudioDecoder({ sessionId }) { return { sessionId, closed: true }; },
    async startAudioPlayback({ sessionId }) { return { sessionId, state: 'preparing' }; },
    async setAudioPlaybackPaused({ sessionId, paused }) { return { sessionId, state: paused ? 'paused' : 'playing' }; },
    async getAudioPlaybackClock({ sessionId }) {
      return { sessionId, state: 'playing', positionUs: 250000, timestampNanoTime: 123456789, timestampValid: true, sampleRate: 48000, channelCount: 2 };
    },
    async pickMedia({ kind }) {
      return { cancelled: false, uri: 'content://media/external/video/42', name: 'sample.mp4', mimeType: kind === 'audio' ? 'audio/mp4' : 'video/mp4', size: 1234, persistedReadPermission: true };
    },
    async decodeVideoFrame({ uri, timeUs, maxWidth, maxHeight }) {
      return {
        uri, timeUs, width: Math.min(640, maxWidth), height: Math.min(360, maxHeight),
        mimeType: 'image/jpeg', dataBase64: 'aGVsbG8=',
      };
    },
    async inspectMedia({ uri }) {
      return {
        uri,
        trackCount: 2,
        durationUs: 2500000,
        tracks: [
          { index: 0, mimeType: 'video/avc', width: 1920, height: 1080, frameRate: 30 },
          { index: 1, mimeType: 'audio/mp4a-latm', sampleRate: 48000, channelCount: 2 },
        ],
      };
    },
  };
}

test('Android media engine exposes validated native codec capabilities', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  assert.equal(engine.isAvailable(), true);
  const capabilities = await engine.getCapabilities();
  assert.equal(capabilities.platform, 'android');
  assert.equal(capabilities.videoDecoders[0].mimeType, 'video/avc');
  assert.equal(capabilities.audioDecoders[0].mimeType, 'audio/mp4a-latm');
  assert.equal(capabilities.audioEncoders[0].mimeType, 'audio/mp4a-latm');
  assert.deepEqual(capabilities.audioDecoders[0].supportedSampleRates, [44100, 48000]);
  assert.equal(capabilities.audioDecoders[0].maxInputChannelCount, 2);
});

test('Android media engine inspects content and file URIs into track metadata', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  const result = await engine.inspectMedia('content://media/external/video/42');
  assert.equal(result.trackCount, 2);
  assert.equal(result.tracks[0].width, 1920);
  assert.equal(result.tracks[1].sampleRate, 48000);
  assert.equal(result.durationUs, 2500000);
});

test('Android media engine rejects non-local and malformed media URIs before native calls', async () => {
  let calls = 0;
  const plugin = fakePlugin();
  plugin.inspectMedia = async () => { calls++; return {}; };
  const engine = createAndroidMediaEngine({ plugin });
  await assert.rejects(engine.inspectMedia('https://example.com/video.mp4'), /content:\/\/ or file:\/\//);
  await assert.rejects(engine.inspectMedia('content:'), /content:\/\/ or file:\/\//);
  assert.equal(calls, 0);
});

test('Android media engine reports unavailable platforms without a registered native plugin', async () => {
  const engine = createAndroidMediaEngine({ plugin: null });
  assert.equal(engine.isAvailable(), false);
  await assert.rejects(engine.getCapabilities(), /unavailable on this platform/);
});

test('Android media engine rejects invalid native capability and metadata payloads', async () => {
  const invalidCapabilities = createAndroidMediaEngine({
    plugin: { getCapabilities: async () => ({ platform: 'android' }), inspectMedia: async () => ({}), decodeVideoFrame: async () => ({}), pickMedia: async () => ({}), hashMedia: async () => ({}) },
  });
  await assert.rejects(invalidCapabilities.getCapabilities(), /invalid capability report/);

  const invalidMetadata = createAndroidMediaEngine({
    plugin: {
      getCapabilities: async () => ({ platform: 'android', videoDecoders: [], videoEncoders: [], audioDecoders: [], audioEncoders: [] }),
      inspectMedia: async uri => ({ uri, trackCount: 1, durationUs: -1, tracks: [] }),
      decodeVideoFrame: async () => ({}),
      pickMedia: async () => ({}),
      hashMedia: async () => ({}),
    },
  });
  await assert.rejects(invalidMetadata.inspectMedia('file:///storage/video.mp4'), /invalid media metadata/);
});

test('Android media engine decodes bounded native JPEG preview frames', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  const frame = await engine.decodeVideoFrame('content://media/external/video/42', {
    timeUs: 1500000, maxWidth: 640, maxHeight: 360, quality: 80,
  });
  assert.equal(frame.width, 640);
  assert.equal(frame.height, 360);
  assert.equal(frame.mimeType, 'image/jpeg');
  assert.equal(frame.dataUrl, 'data:image/jpeg;base64,aGVsbG8=');
});

test('Android media engine validates frame time, dimensions and quality before native calls', async () => {
  let calls = 0;
  const plugin = fakePlugin();
  plugin.decodeVideoFrame = async () => { calls++; return {}; };
  const engine = createAndroidMediaEngine({ plugin });
  await assert.rejects(engine.decodeVideoFrame('content://media/video/1', { timeUs: -1 }), /timeUs/);
  await assert.rejects(engine.decodeVideoFrame('content://media/video/1', { maxWidth: 8192 }), /dimensions/);
  await assert.rejects(engine.decodeVideoFrame('content://media/video/1', { quality: 100 }), /quality/);
  await assert.rejects(engine.decodeVideoFrame('https://example.com/video.mp4'), /content:\/\/ or file:\/\//);
  assert.equal(calls, 0);
});

test('Android media engine rejects malformed decoded frame payloads', async () => {
  const engine = createAndroidMediaEngine({
    plugin: {
      ...fakePlugin(),
      decodeVideoFrame: async ({ uri, timeUs }) => ({
        uri, timeUs, width: 5000, height: 300, mimeType: 'image/jpeg', dataBase64: 'aGVsbG8=',
      }),
    },
  });
  await assert.rejects(engine.decodeVideoFrame('file:///storage/video.mp4'), /invalid decoded-frame data/);
});

test('Android media engine opens a native picker and returns a persistent content URI', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  const selected = await engine.pickMedia({ kind: 'video' });
  assert.equal(selected.cancelled, false);
  assert.equal(selected.uri, 'content://media/external/video/42');
  assert.equal(selected.name, 'sample.mp4');
  assert.equal(selected.persistedReadPermission, true);
});

test('Android media engine validates picker kind and native selection metadata', async () => {
  let calls = 0;
  const plugin = fakePlugin();
  plugin.pickMedia = async () => { calls++; return { cancelled: true }; };
  const engine = createAndroidMediaEngine({ plugin });
  await assert.rejects(engine.pickMedia({ kind: 'image' }), /video or audio/);
  assert.equal(calls, 0);
  assert.deepEqual(await engine.pickMedia({ kind: 'audio' }), { cancelled: true });
  plugin.pickMedia = async () => ({
    cancelled: false, uri: 'file:///not-persisted.mp4', name: 'bad.mp4',
    mimeType: 'video/mp4', persistedReadPermission: false,
  });
  await assert.rejects(engine.pickMedia(), /invalid selected-media metadata/);
});

test('Android media engine hashes selected content URIs with bounded native streaming', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  const result = await engine.hashMedia('content://media/external/video/42');
  assert.equal(result.sha256, 'a'.repeat(64));
  assert.equal(result.size, 1234);
});

test('Android media engine validates hash URI and native digest metadata', async () => {
  let calls = 0;
  const plugin = fakePlugin();
  plugin.hashMedia = async ({ uri }) => { calls++; return { uri, sha256: 'bad', size: -1 }; };
  const engine = createAndroidMediaEngine({ plugin });
  await assert.rejects(engine.hashMedia('https://example.com/video.mp4'), /content:\/\/ or file:\/\//);
  assert.equal(calls, 0);
  await assert.rejects(engine.hashMedia('content://media/video/1'), /invalid SHA-256 metadata/);
  assert.equal(calls, 1);
});

test('Android media engine rejects incomplete audio codec capability reports', async () => {
  const engine = createAndroidMediaEngine({
    plugin: {
      ...fakePlugin(),
      getCapabilities: async () => ({
        platform: 'android', videoDecoders: [], videoEncoders: [], audioDecoders: [],
      }),
    },
  });
  await assert.rejects(engine.getCapabilities(), /invalid capability report/);
});

test('Android media engine rejects codec descriptors assigned to the wrong media category', async () => {
  const engine = createAndroidMediaEngine({
    plugin: {
      ...fakePlugin(),
      getCapabilities: async () => ({
        platform: 'android', apiLevel: 36,
        videoDecoders: [{ name: 'bad.audio.decoder', mimeType: 'audio/mp4a-latm' }],
        videoEncoders: [], audioDecoders: [], audioEncoders: [],
      }),
    },
  });
  await assert.rejects(engine.getCapabilities(), /invalid videoDecoders codec descriptor/);
});

test('Android media engine rejects malformed codec names and API levels', async () => {
  const malformedCodec = createAndroidMediaEngine({
    plugin: {
      ...fakePlugin(),
      getCapabilities: async () => ({
        platform: 'android', apiLevel: 36,
        videoDecoders: [{ name: '', mimeType: 'video/avc' }],
        videoEncoders: [], audioDecoders: [], audioEncoders: [],
      }),
    },
  });
  await assert.rejects(malformedCodec.getCapabilities(), /invalid videoDecoders codec descriptor/);

  const malformedApi = createAndroidMediaEngine({
    plugin: {
      ...fakePlugin(),
      getCapabilities: async () => ({
        platform: 'android', apiLevel: 0,
        videoDecoders: [], videoEncoders: [], audioDecoders: [], audioEncoders: [],
      }),
    },
  });
  await assert.rejects(malformedApi.getCapabilities(), /invalid capability report/);
});

test('Android media engine rejects malformed audio sample-rate and channel capabilities', async () => {
  const invalidRates = createAndroidMediaEngine({
    plugin: {
      ...fakePlugin(),
      getCapabilities: async () => ({
        ...await fakePlugin().getCapabilities(),
        audioDecoders: [{ name: 'bad.decoder', mimeType: 'audio/aac', supportedSampleRates: [48000, 0] }],
      }),
    },
  });
  await assert.rejects(invalidRates.getCapabilities(), /sample-rate capabilities/);

  const invalidChannels = createAndroidMediaEngine({
    plugin: {
      ...fakePlugin(),
      getCapabilities: async () => ({
        ...await fakePlugin().getCapabilities(),
        audioDecoders: [{ name: 'bad.decoder', mimeType: 'audio/aac', maxInputChannelCount: 0 }],
      }),
    },
  });
  await assert.rejects(invalidChannels.getCapabilities(), /channel capabilities/);
});


test('Android media engine opens, pulls bounded PCM blocks, seeks and closes audio decoder sessions', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  const session = await engine.openAudioDecoder('content://media/external/audio/42', { trackIndex: 1 });
  assert.equal(session.sessionId, 'session-1');
  assert.equal(session.sampleRate, 48000);
  const block = await engine.readAudioPcmChunk(session.sessionId, { maxBytes: 4096 });
  assert.equal(block.presentationTimeUs, 100000);
  assert.equal(block.channelCount, 2);
  assert.equal(block.eos, false);
  assert.deepEqual(await engine.seekAudioDecoder(session.sessionId, 500000), { sessionId: 'session-1', timeUs: 500000, flushed: true });
  assert.deepEqual(await engine.closeAudioDecoder(session.sessionId), { sessionId: 'session-1', closed: true });
});

test('Android audio decoder bridge rejects invalid URIs, ranges and malformed PCM blocks', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  await assert.rejects(engine.openAudioDecoder('https://example.com/audio.mp3'), /content:\/\/ or file:\/\//);
  await assert.rejects(engine.openAudioDecoder('content://media/audio/1', { trackIndex: -1 }), /trackIndex/);
  await assert.rejects(engine.readAudioPcmChunk('session-1', { maxBytes: 512 }), /maxBytes/);
  const malformed = createAndroidMediaEngine({
    plugin: { ...fakePlugin(), readAudioPcmChunk: async () => ({ dataBase64: 'AAAA', eos: false, pending: false }) },
  });
  await assert.rejects(malformed.readAudioPcmChunk('session-1'), /invalid PCM decoder block/);
});

test('Android media engine starts native AudioTrack playback and exposes its playback clock', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  const started = await engine.startAudioPlayback('session-1');
  assert.equal(started.state, 'preparing');
  assert.deepEqual(await engine.setAudioPlaybackPaused('session-1', true), {
    sessionId: 'session-1', state: 'paused',
  });
  const clock = await engine.getAudioPlaybackClock('session-1');
  assert.equal(clock.positionUs, 250000);
  assert.equal(clock.timestampValid, true);
});

test('Android media engine validates native AudioTrack playback controls and clock data', async () => {
  const engine = createAndroidMediaEngine({ plugin: fakePlugin() });
  await assert.rejects(engine.setAudioPlaybackPaused('session-1', 'yes'), /boolean/);
  const invalidClock = createAndroidMediaEngine({
    plugin: { ...fakePlugin(), getAudioPlaybackClock: async ({ sessionId }) => ({
      sessionId, state: 'playing', positionUs: -1, timestampValid: true, timestampNanoTime: -1,
    }) },
  });
  await assert.rejects(invalidClock.getAudioPlaybackClock('session-1'), /invalid native audio playback clock/);
});

