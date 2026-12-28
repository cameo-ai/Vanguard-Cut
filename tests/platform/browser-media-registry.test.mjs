import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserMediaRegistry } from "../../www/src/platform/browser-media-registry.mjs";

function fakeUrlApi() {
  let next = 0;
  const created = [];
  const revoked = [];
  return {
    created, revoked,
    createObjectURL(blob) { const url = "blob:test/" + (++next); created.push({ url, blob }); return url; },
    revokeObjectURL(url) { revoked.push(url); },
  };
}
const blob = (size = 4, type = "video/mp4") => ({ size, type });

test("registers and resolves a media source without persisting its runtime URL", () => {
  const URLApi = fakeUrlApi();
  const registry = createBrowserMediaRegistry({ URLApi });
  const source = blob();
  assert.deepEqual(registry.register("media-1", source, { name: "clip.mp4" }), {
    mediaId: "media-1", url: "blob:test/1", size: 4, type: "video/mp4",
  });
  assert.deepEqual(registry.resolve("media-1"), {
    blob: source, url: "blob:test/1", metadata: { name: "clip.mp4" },
  });
  assert.equal(registry.stats().bytes, 4);
  assert.equal(registry.resolve("missing"), null);
  registry.dispose();
  assert.deepEqual(URLApi.revoked, ["blob:test/1"]);
});

test("leases prevent replacement and removal until released", () => {
  const URLApi = fakeUrlApi();
  const registry = createBrowserMediaRegistry({ URLApi });
  registry.register("m", blob());
  const lease = registry.acquire("m");
  assert.throws(() => registry.register("m", blob(8)), /in use/);
  assert.throws(() => registry.remove("m"), /in use/);
  lease.release();
  lease.release();
  registry.register("m", blob(8));
  assert.deepEqual(URLApi.revoked, ["blob:test/1"]);
  assert.equal(registry.remove("m"), true);
  assert.deepEqual(URLApi.revoked, ["blob:test/1", "blob:test/2"]);
});

test("clear refuses active leases unless forced and dispose is idempotent", () => {
  const URLApi = fakeUrlApi();
  const registry = createBrowserMediaRegistry({ URLApi });
  registry.register("m", blob());
  registry.acquire("m");
  assert.throws(() => registry.clear(), /in use/);
  registry.clear({ force: true });
  registry.dispose();
  registry.dispose();
  assert.equal(registry.stats, undefined);
  assert.deepEqual(URLApi.revoked, ["blob:test/1"]);
});

test("validates ids, sources and URL capabilities", () => {
  assert.throws(() => createBrowserMediaRegistry({ URLApi: {} }), /URL API/);
  const registry = createBrowserMediaRegistry({ URLApi: fakeUrlApi() });
  assert.throws(() => registry.register("", blob()), /media id/);
  assert.throws(() => registry.register("m", {}), /File or Blob/);
  registry.dispose();
  assert.throws(() => registry.register("m", blob()), /disposed/);
});
