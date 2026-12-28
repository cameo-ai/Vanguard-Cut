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
    plugin: { getCapabilities: async () => ({ platform: 'android' }), inspectMedia: async () => ({}) },
  });
  await assert.rejects(invalidCapabilities.getCapabilities(), /invalid capability report/);

  const invalidMetadata = createAndroidMediaEngine({
    plugin: {
      getCapabilities: async () => ({ platform: 'android', videoDecoders: [], videoEncoders: [] }),
      inspectMedia: async uri => ({ uri, trackCount: 1, durationUs: -1, tracks: [] }),
    },
  });
  await assert.rejects(invalidMetadata.inspectMedia('file:///storage/video.mp4'), /invalid media metadata/);
});
