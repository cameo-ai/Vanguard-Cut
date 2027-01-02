import { restoreProjectMedia } from "../core/media-restore.mjs";

/* Keeps a copy of each imported video and audio, so a recovered project opens without linking files again. */
const DAYS_KEPT = 30;
const database = () => new Promise((resolve, reject) => {
  const request = indexedDB.open("vanguard-cut-media", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("files");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function transaction(mode, run) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const active = db.transaction("files", mode);
      const request = run(active.objectStore("files"));
      active.oncomplete = () => resolve(request?.result);
      active.onabort = () => reject(active.error);
    });
  } finally { db.close(); }
}
export const mediaStore = {
  get: id => transaction("readonly", files => files.get(id)),
  put: (id, record) => { touch([id]); return transaction("readwrite", files => files.put(record, id)); },
};
const toast = message => {
  const element = document.getElementById("toast");
  if (!element) return;
  element.textContent = message;
  element.classList.add("show");
  setTimeout(() => element.classList.remove("show"), 5000);
};
const used = () => { try { return JSON.parse(localStorage.getItem("vc-media-used")) || {}; } catch { return {}; } };
const touch = ids => {
  const dates = used();
  for (const id of ids) dates[id] = Date.now();
  try { localStorage.setItem("vc-media-used", JSON.stringify(dates)); } catch { /* Only affects the cleanup. */ }
};
// Copies that no project has used for a month are removed, so the disk does not fill up.
async function prune() {
  const dates = used(), limit = Date.now() - DAYS_KEPT * 86400000;
  for (const id of await transaction("readonly", files => files.getAllKeys())) {
    if (!dates[id]) touch([id]);
    else if (dates[id] < limit) await transaction("readwrite", files => files.delete(id));
  }
}

function showInPlayer(project, file) {
  if (!window.vanguardLoadVideo) return;
  const clip = project.sequences[0].tracks.find(track => track.type === "video")?.clips[0];
  const fps = project.settings.frameRate.numerator / project.settings.frameRate.denominator;
  // Showing the file again must not be taken as an edit: it would reset the cuts and the format.
  window.vanguardRestoringMedia = true;
  window.vanguardShapeChosen = true;
  window.vanguardLoadVideo(file, () => {
    if (clip) {
      document.getElementById("trimStart").value = Math.round(clip.sourceInFrame / fps * 10);
      document.getElementById("trimEnd").value = Math.round(clip.sourceOutFrame / fps * 10);
    }
    const link = document.getElementById("relinkMediaBtn");
    if (link) link.hidden = true;
    window.vanguardRestoringMedia = false;
  });
}

function connect() {
  const api = window.vanguardAutosave, registry = api?.mediaRegistry;
  if (!registry || registry.vanguardStored) return;
  registry.vanguardStored = true;
  navigator.storage?.persist?.().catch(() => {});
  const register = registry.register;
  registry.register = (mediaId, blob, metadata = {}) => {
    const result = register(mediaId, blob, metadata);
    touch([mediaId]);
    mediaStore.put(mediaId, { ...metadata, blob }).catch(error => {
      console.warn("No se pudo guardar la copia del archivo", error);
      toast("No hay espacio para guardar " + (metadata.name || "el archivo") + ". Tendrás que vincularlo al reabrir.");
    });
    return result;
  };

  const restore = async project => {
    if (!project) return;
    const isCurrent = () => api.getProjectSnapshot().id === project.id;
    const { restored, missing } = await restoreProjectMedia({ project, registry, register, store: mediaStore, isCurrent });
    touch((project.media || []).map(media => media.id));
    if (!restored.length || !isCurrent()) return;
    // The main player shows the first video of the project.
    const first = project.media.find(media => String(media.mimeType || "").startsWith("video/"));
    const main = restored.find(entry => entry.media.id === first?.id);
    if (main) showInPlayer(project, new File([main.record.blob], main.record.name || first.name, { type: main.record.type || first.mimeType }));
    document.dispatchEvent(new CustomEvent("vanguard:media-ready", { detail: { mediaIds: restored.map(entry => entry.media.id) } }));
    toast(missing.length ? "Faltan " + missing.length + " archivo(s): vuelve a vincularlos." : "Videos y audios recuperados.");
  };
  document.addEventListener("vanguard:project-loaded", event => restore(event.detail?.project).catch(error => console.warn(error)));
  prune().catch(error => console.warn(error));
}

document.addEventListener("vanguard:autosave-ready", connect);
connect();
