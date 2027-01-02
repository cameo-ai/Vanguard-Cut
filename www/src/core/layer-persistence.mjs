// Keeps the overlay layers (texts, stickers, images) of each project between sessions.
// A store is { name, get(): plain data, set(savedDataOrNull): may return a promise }.
export function createLayerPersistence({ storage, getProjectId, stores, onError = () => {} }) {
  const states = new Map();

  function load(store, projectId) {
    const state = { projectId, ready: false, saved: "" };
    states.set(store, state);
    const done = () => {
      if (states.get(store) !== state) return;
      state.saved = JSON.stringify(store.get());
      state.ready = true;
    };
    // A failed load never becomes ready, so it cannot overwrite what is stored.
    const fail = error => onError(error, store.name);
    try {
      const result = store.set(JSON.parse(storage.getItem(keyOf(store, projectId)) || "null"));
      if (typeof result?.then === "function") result.then(done, fail);
      else done();
    } catch (error) { fail(error); }
  }

  function tick() {
    const projectId = getProjectId();
    if (!projectId) return;
    for (const store of stores) {
      const state = states.get(store);
      if (state?.projectId !== projectId) { load(store, projectId); continue; }
      if (!state.ready) continue;
      try {
        const data = JSON.stringify(store.get());
        if (data === state.saved) continue;
        storage.setItem(keyOf(store, projectId), data);
        state.saved = data;
      } catch (error) { onError(error, store.name); }
    }
  }
  // Reads the stored layers again, for when a file has just replaced them.
  tick.reload = () => { states.clear(); tick(); };
  return tick;
}

const keyOf = (store, projectId) => `vc-layers:${store.name}:${projectId}`;
