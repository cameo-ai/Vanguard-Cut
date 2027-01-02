import { createLayerPersistence } from "../core/layer-persistence.mjs";

export const saveLayers = createLayerPersistence({
  storage: localStorage,
  getProjectId: () => globalThis.vanguardAutosave?.getProjectSnapshot?.().id,
  stores: (globalThis.vanguardLayerStores ||= []),
  onError: (error, name) => console.warn("No se pudo guardar o recuperar: " + name, error),
});
export const reloadLayers = () => saveLayers.reload();
setInterval(saveLayers, 500);
// One last save when the window closes.
addEventListener("pagehide", saveLayers);
