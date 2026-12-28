/** Calculate a media file's SHA-256 identity using the platform Web Crypto API. */
export async function calculateMediaSha256(file, { subtle = globalThis.crypto?.subtle } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new TypeError('A readable media file is required.');
  }
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error('SHA-256 is unavailable in this runtime.');
  }
  const digest = await subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function isValidSha256(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}
