import { createLayerPersistence } from "../core/layer-persistence.mjs";

const tick = createLayerPersistence({
  storage: localStorage,
  getProjectId: () => globalThis.vanguardAutosave?.getProjectSnapshot?.().id,
  stores: (globalThis.vanguardLayerStores ||= []),
  onError: (error, name) => console.warn("No se pudo guardar o recuperar: " + name, error),
});
setInterval(tick, 500);
// One last save when the window closes.
addEventListener("pagehide", tick);
