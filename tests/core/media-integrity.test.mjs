import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMediaSha256, isValidSha256 } from '../../www/src/core/media-integrity.mjs';

test('calculates a stable SHA-256 digest for media bytes', async () => {
  const file = { async arrayBuffer() { return new TextEncoder().encode('hello').buffer; } };
  assert.equal(
    await calculateMediaSha256(file),
    '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  );
});

test('hashes large files incrementally across chunk boundaries', async () => {
  const bytes = new TextEncoder().encode('hello');
  const file = {
    size: bytes.length,
    slice(start, end) {
      const part = bytes.slice(start, end);
      return { async arrayBuffer() { return part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength); } };
    },
    async arrayBuffer() { return bytes.buffer; },
  };
  assert.equal(
    await calculateMediaSha256(file, { chunkSize: 2 }),
    '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  );
});

test('matches the standard multi-block SHA-256 test vector', async () => {
  const source = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';
  const bytes = new TextEncoder().encode(source);
  const file = {
    size: bytes.length,
    slice(start, end) {
      const part = bytes.slice(start, end);
      return { async arrayBuffer() { return part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength); } };
    },
    async arrayBuffer() { return bytes.buffer; },
  };
  assert.equal(
    await calculateMediaSha256(file, { chunkSize: 11 }),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  );
});

test('uses the standard empty-content SHA-256 digest', async () => {
  const file = { size: 0, slice() { throw new Error('No chunk should be read for an empty file.'); }, async arrayBuffer() { return new ArrayBuffer(0); } };
  assert.equal(
    await calculateMediaSha256(file),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
});

test('rejects unreadable files and malformed digests', async () => {
  await assert.rejects(calculateMediaSha256(null), /readable media file/);
  assert.equal(isValidSha256('a'.repeat(64)), true);
  assert.equal(isValidSha256('not-a-hash'), false);
});
