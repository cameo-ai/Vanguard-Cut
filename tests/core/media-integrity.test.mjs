import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { calculateMediaSha256, isValidSha256 } from '../../www/src/core/media-integrity.mjs';

test('calculates a stable SHA-256 digest for media bytes', async () => {
  const file = { async arrayBuffer() { return new TextEncoder().encode('hello').buffer; } };
  assert.equal(
    await calculateMediaSha256(file, { subtle: webcrypto.subtle }),
    '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  );
});

test('rejects unreadable files and malformed digests', async () => {
  await assert.rejects(calculateMediaSha256(null, { subtle: webcrypto.subtle }), /readable media file/);
  assert.equal(isValidSha256('a'.repeat(64)), true);
  assert.equal(isValidSha256('not-a-hash'), false);
});
