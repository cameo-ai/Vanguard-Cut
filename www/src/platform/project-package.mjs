import { buildPackage, readPackage } from "../core/project-package.mjs";
import { mediaStore } from "./media-autosave.mjs";
import { saveLayers, reloadLayers } from "./layer-autosave.mjs";

/* "Guardar proyecto" writes one file with the project, its texts, stickers, subtitles, images, videos and audios. */
const toast = message => {
  const element = document.getElementById("toast");
  if (!element) return;
  element.textContent = message;
  element.classList.add("show");
  setTimeout(() => element.classList.remove("show"), 6000);
};
const store = name => (window.vanguardLayerStores || []).find(item => item.name === name);
const clipIds = project => project.sequences.flatMap(sequence => sequence.tracks.flatMap(track => track.clips.map(clip => clip.id)));

async function save(project) {
  toast("Preparando el archivo del proyecto…");
  const registry = window.vanguardAutosave.mediaRegistry;
  const files = [], missing = [];
  for (const media of project.media || []) {
    const blob = registry.resolve(media.id)?.blob || (await mediaStore.get(media.id).catch(() => undefined))?.blob;
    if (blob) files.push({ store: "media", id: media.id, name: media.name, type: media.mimeType, size: media.size, lastModified: media.lastModified, sha256: media.source?.sha256, blob });
    else missing.push(media.name);
  }
  const layers = {};
  for (const { name, get } of window.vanguardLayerStores || []) layers[name] = get();
  for (const { key, name } of layers.images?.library || []) {
    const blob = await store("images").file(key);
    if (blob) files.push({ store: "image", id: key, name, blob });
    else missing.push(name);
  }
  const transition = document.getElementById("transitionSelect");
  const data = {
    project,
    layers,
    captions: window.vanguardCaptions?.get(),
    fades: window.vanguardFades?.get(clipIds(project)),
    cutTransitions: window.vanguardCutTransitions?.get(clipIds(project)),
    chroma: window.vanguardChroma?.get(clipIds(project)),
    beats: window.vanguardBeats?.get((project.media || []).map(media => media.id)),
    transition: transition?.value ? transition.selectedOptions[0].textContent : "",
  };
  const url = URL.createObjectURL(buildPackage(data, files));
  const link = Object.assign(document.createElement("a"), { href: url, download: (project.name || "Proyecto").replace(/[\\/:*?"<>|]+/g, "_") + ".vcut" });
  link.click();
  // The download reads from this address while it is being written, which can take long with big videos.
  setTimeout(() => URL.revokeObjectURL(url), 600000);
  toast(missing.length ? "No se pudieron incluir: " + missing.join(", ") + ". Vincúlalos y guarda otra vez." : "Elige dónde guardar el archivo y espera a que termine.");
  return { canceled: false, path: null };
}

/** Returns false when the file is a plain .vcut, which the editor opens as before. */
async function open(file, openProject) {
  if (typeof file?.slice !== "function") return false;
  const found = await readPackage(file);
  if (!found) return false;
  toast("Abriendo el proyecto…");
  const { data, files } = found;
  for (const { store: kind, id, blob, ...info } of files) {
    if (kind === "media") await mediaStore.put(id, { name: info.name, type: info.type, size: blob.size, lastModified: info.lastModified, sha256: info.sha256, blob });
    else await store("images").putFile(id, blob);
  }
  saveLayers(); // Keep what is on screen before switching.
  await openProject({ text: async () => JSON.stringify(data.project) });
  const id = data.project.id;
  for (const [name, value] of Object.entries(data.layers || {})) localStorage.setItem(`vc-layers:${name}:${id}`, JSON.stringify(value));
  if (data.captions) localStorage.setItem("vc-captions:" + id, JSON.stringify(data.captions));
  reloadLayers();
  window.vanguardCaptions?.reload();
  window.vanguardFades?.set(data.fades || {});
  window.vanguardCutTransitions?.set(data.cutTransitions || {});
  window.vanguardChroma?.set(data.chroma || {});
  window.vanguardBeats?.set(data.beats || {});
  const transition = document.getElementById("transitionSelect");
  const option = [...(transition?.options || [])].find(item => item.textContent === data.transition);
  if (transition) { transition.value = option?.value || ""; transition.dispatchEvent(new Event("change")); }
  return true;
}

// Android keeps saving its own way.
if (!globalThis.Capacitor?.isNativePlatform?.()) window.vanguardPackage = { save, open };
