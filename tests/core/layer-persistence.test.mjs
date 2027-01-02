import test from "node:test";
import assert from "node:assert/strict";
import { createLayerPersistence } from "../../www/src/core/layer-persistence.mjs";

function setup({ failing = false } = {}) {
  const data = new Map();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const project = { id: "a" };
  let items = [];
  const store = { name: "texts", get: () => items, set: saved => { if (failing) throw new Error("broken"); items = saved || []; } };
  const tick = createLayerPersistence({ storage, getProjectId: () => project.id, stores: [store] });
  return { data, project, store, tick, items: () => items, add: value => items.push(value) };
}

test("saves changes and restores them in a new session", () => {
  const first = setup();
  first.tick();
  first.add("Hola");
  first.tick();
  assert.equal(first.data.get("vc-layers:texts:a"), '["Hola"]');

  let restored = [];
  const tick = createLayerPersistence({
    storage: { getItem: key => first.data.get(key) ?? null, setItem: () => {} },
    getProjectId: () => "a",
    stores: [{ name: "texts", get: () => restored, set: saved => { restored = saved || []; } }],
  });
  tick();
  assert.deepEqual(restored, ["Hola"]);
});

test("each project keeps its own layers", () => {
  const app = setup();
  app.tick();
  app.add("Hola");
  app.tick();
  app.project.id = "b";
  app.tick();
  assert.deepEqual(app.items(), []);
  app.tick();
  app.project.id = "a";
  app.tick();
  assert.deepEqual(app.items(), ["Hola"]);
});

test("a failed load never overwrites what is stored", () => {
  const app = setup({ failing: true });
  app.data.set("vc-layers:texts:a", '["Hola"]');
  app.tick();
  app.tick();
  assert.equal(app.data.get("vc-layers:texts:a"), '["Hola"]');
});
