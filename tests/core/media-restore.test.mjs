import test from "node:test";
import assert from "node:assert/strict";
import { restoreProjectMedia } from "../../www/src/core/media-restore.mjs";

const media = (id, sha256) => ({ id, source: { kind: "external-file", sha256 } });
function setup(records) {
  const entries = new Map();
  return {
    entries,
    registry: { resolve: id => entries.get(id) || null },
    register: (id, blob) => entries.set(id, { blob }),
    store: { get: async id => records[id] },
  };
}

test("restores every stored file and reports the missing ones", async () => {
  const app = setup({ a: { blob: {}, sha256: "1" }, b: { blob: {}, sha256: "2" } });
  const result = await restoreProjectMedia({ ...app, project: { media: [media("a", "1"), media("b", "2"), media("c", "3")] } });
  assert.deepEqual(result.restored.map(entry => entry.media.id), ["a", "b"]);
  assert.deepEqual(result.missing.map(item => item.id), ["c"]);
});

test("does not use a stored file with another fingerprint", async () => {
  const app = setup({ a: { blob: {}, sha256: "other" } });
  const result = await restoreProjectMedia({ ...app, project: { media: [media("a", "1")] } });
  assert.equal(app.entries.size, 0);
  assert.equal(result.missing.length, 1);
});

test("stops when another project was opened meanwhile", async () => {
  const app = setup({ a: { blob: {}, sha256: "1" } });
  await restoreProjectMedia({ ...app, project: { media: [media("a", "1")] }, isCurrent: () => false });
  assert.equal(app.entries.size, 0);
});
