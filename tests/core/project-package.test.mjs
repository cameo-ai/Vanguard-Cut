import test from "node:test";
import assert from "node:assert/strict";
import { buildPackage, readPackage } from "../../www/src/core/project-package.mjs";

test("a package keeps the data and every file byte for byte", async () => {
  const blob = buildPackage({ project: { name: "Canción" } }, [
    { store: "media", id: "a", blob: new Blob(["video-ñ"], { type: "video/webm" }) },
    { store: "image", id: "b", blob: new Blob([new Uint8Array([0, 255, 7])], { type: "image/png" }) },
  ]);
  const { data, files } = await readPackage(blob);
  assert.equal(data.project.name, "Canción");
  assert.equal(await files[0].blob.text(), "video-ñ");
  assert.equal(files[1].blob.type, "image/png");
  assert.deepEqual([...new Uint8Array(await files[1].blob.arrayBuffer())], [0, 255, 7]);
});

test("a plain project file is left to the editor", async () => {
  assert.equal(await readPackage(new Blob(['{"format":"vanguard-cut"}'])), null);
});

test("a cut file is rejected", async () => {
  const blob = buildPackage({ project: {} }, [{ id: "a", blob: new Blob(["12345"]) }]);
  await assert.rejects(readPackage(blob.slice(0, blob.size - 2)), /incompleto/);
});
